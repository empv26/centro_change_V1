#!/usr/bin/env python3
"""Rehearse a six-component UAT checkpoint in disposable, disconnected containers."""
import argparse
from contextlib import contextmanager
import gzip
import hashlib
import json
from pathlib import Path
import re
import secrets
import shutil
import signal
import subprocess
import sys
import tempfile
import time

from premium_site_checkpoint import open_encrypted


MIB = 1024 * 1024
SITES = "/home/frappe/frappe-bench/sites"
LABEL = "org.centrochange.restore"
HERE = Path(__file__).resolve().parent


def command(args, *, data=None, timeout=120):
    result = subprocess.run(args, input=data, capture_output=True, timeout=timeout)
    if result.returncode:
        # CLI, SQL, and Site diagnostics can include private material.
        raise RuntimeError(f"{args[0]} {args[1]} failed (exit {result.returncode})")
    return result.stdout


@contextmanager
def disconnected(image, mounts, options, *, memory=1200, namespace=None):
    if not re.fullmatch(r"sha256:[0-9a-f]{64}", image):
        raise ValueError("An immutable, local Docker image ID is required")
    volumes = json.loads(command(["docker", "image", "inspect", image]))[0]["Config"].get("Volumes") or {}
    if set(volumes) - mounts.keys():
        raise ValueError("Every image volume must be covered by tmpfs")
    nonce = secrets.token_hex(16)
    name = "cc207-restore-" + nonce
    network = "none"
    if namespace:
        peer = json.loads(command(["docker", "inspect", namespace]))[0]
        if (peer["Id"] != namespace or peer["HostConfig"]["NetworkMode"] != "none"
                or not peer["Config"]["Labels"].get(LABEL)):
            raise ValueError("Peer must be a disconnected rehearsal container")
        network = f"container:{namespace}"
    args = ["docker", "create", "--name", name, "--pull=never", f"--network={network}", "--log-driver=none",
            "--cpus=1", f"--memory={memory}m", f"--memory-swap={memory}m", "--pids-limit=128",
            "--label", f"{LABEL}={nonce}"]
    for path, size in mounts.items():
        args.extend(["--tmpfs", f"{path}:rw,nosuid,nodev,size={size}m"])
    try:
        cid = command([*args, *options[0], image, *options[1]]).decode().strip()
        if not re.fullmatch(r"[a-f0-9]{64}", cid):
            raise RuntimeError("Docker returned an invalid container ID")
        inspection = json.loads(command(["docker", "inspect", cid]))[0]
        if (inspection["Image"] != image or inspection["HostConfig"]["NetworkMode"] != network
                or inspection["Config"]["Labels"].get(LABEL) != nonce
                or any(m["Type"] != "tmpfs" for m in inspection["Mounts"])):
            raise RuntimeError("Unexpected container ownership, storage, or network")
        command(["docker", "start", cid])
        yield cid
    finally:
        owned = command(["docker", "ps", "-aq", "--no-trunc", "--filter", f"label={LABEL}={nonce}"]).split()
        for item in owned:
            cid = item.decode()
            owner = json.loads(command(["docker", "inspect", cid]))[0]
            if owner["Name"] != "/" + name or owner["Config"]["Labels"].get(LABEL) != nonce:
                raise RuntimeError("Unexpected restore resource identity during cleanup")
            command(["docker", "rm", "-fv", cid])


@contextmanager
def restore_site(files, image, namespace):
    with disconnected(image, {SITES: 64, "/home/frappe/frappe-bench/logs": 8, "/tmp": 64},
                      (["--read-only", "--entrypoint", "sleep"], ["infinity"]), memory=512, namespace=namespace) as cid:
        for name in ("site-tree.tar", "site-manifest.json"):
            with files[name].open("rb") as stream:
                # The outer bundle and each inner path were verified before this copy.
                result = subprocess.run(["docker", "exec", "-i", "-u", "0", cid, "sh", "-c",
                                         'umask 077; cat > "$1"', "restore", f"/tmp/{name}"],
                                        stdin=stream, stdout=subprocess.DEVNULL,
                                        stderr=subprocess.DEVNULL, timeout=60)
                if result.returncode:
                    raise RuntimeError("Copy into isolated Site failed")
        script = ("import sys,json; scope={'__name__':'site_checkpoint'}; exec(sys.stdin.read(),scope); "
                  f"print(json.dumps(scope['extract_verified']('/tmp/site-tree.tar',"
                  f"scope['load_manifest']('/tmp/site-manifest.json'),'{SITES}')))")
        out = command(["docker", "exec", "-i", "-u", "0", cid, "python3", "-c", script],
                      data=(HERE / "premium_site_checkpoint.py").read_bytes())
        yield cid, json.loads(out)


def dump_evidence(sql):
    if b"-- Partial Backup of Frappe Site" in sql[:4096]:
        raise ValueError("Partial database checkpoint")
    tables = re.findall(rb"^CREATE TABLE `([^`\r\n]+)`", sql, re.M)
    inserts = [line for line in sql.split(b"\n") if line.startswith(b"INSERT INTO ")]
    if not tables or len(tables) != len(set(tables)) or not inserts:
        raise ValueError("Missing or ambiguous database evidence")
    # Byte-for-byte payload comparison covers NULLs, binary values, IDs and amounts.
    rows = sorted(hashlib.sha256(line).digest() for line in inserts)
    definitions = re.findall(rb"^CREATE TABLE `[^\n]+?\n.*?^\) [^\n]*;", sql, re.M | re.S)
    if len(definitions) != len(tables):
        raise ValueError("Incomplete table definition evidence")
    executable = hashlib.sha256()
    for line in sql.split(b"\n"):
        if line.strip() and not line.startswith(b"-- "):
            executable.update(line + b"\n")
    return set(tables), sorted(hashlib.sha256(d).digest() for d in definitions), rows, executable.digest()


@contextmanager
def restore_db(files, image):
    dump = next(path for name, path in files.items() if "database" in name)
    with gzip.open(dump, "rb") as stream:
        sql = stream.read(64 * MIB + 1)
    if len(sql) > 64 * MIB:
        raise ValueError("Expanded database exceeds rehearsal memory budget")
    original = dump_evidence(sql)
    opts = ["-e", "MARIADB_RANDOM_ROOT_PASSWORD=yes", "-e", "MARIADB_ROOT_HOST=localhost",
            "-e", "MARIADB_DATABASE=rehearsal", "-e", "MARIADB_USER=restore_user"]
    password = secrets.token_hex(24)
    db_args = ["--bind-address=127.0.0.1", "--event-scheduler=OFF", "--skip-log-bin", "--local-infile=0",
               "--innodb-buffer-pool-size=96M", "--innodb-log-file-size=48M",
               "--character-set-server=utf8mb4", "--collation-server=utf8mb4_unicode_ci"]
    # Docker reads the fresh rehearsal password from a private file, never argv.
    with tempfile.NamedTemporaryFile(dir="/dev/shm") as env:
        env.write(f"MARIADB_PASSWORD={password}\n".encode())
        env.flush()
        with _database(image, [*opts, "--env-file", env.name], db_args, original, sql, password) as result:
            yield result


@contextmanager
def _database(image, opts, db_args, original, sql, password):
    with disconnected(image, {"/var/lib/mysql": 768, "/run/mysqld": 8, "/tmp": 64},
                      (opts, db_args)) as cid:
        for _ in range(90):
            probe = subprocess.run(["docker", "exec", cid, "sh", "-ec",
                                    'test "$(cat /proc/1/comm)" = mariadbd && '
                                    'exec healthcheck.sh --connect --innodb_initialized'],
                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=5)
            if probe.returncode == 0:
                break
            time.sleep(1)
        else:
            raise RuntimeError("Isolated MariaDB readiness timed out")
        db_exec = ["docker", "exec", "-i", cid, "sh", "-ec",
                   'export MYSQL_PWD="$MARIADB_PASSWORD"; exec "$@"', "restore"]
        client = [*db_exec, "mariadb", "--protocol=socket", "--binary-mode", "--sandbox", "--batch",
                  "--skip-reconnect", "--local-infile=0", "-urestore_user", "rehearsal"]
        command(client, data=sql, timeout=300)
        exported = command([*db_exec, "mariadb-dump", "--protocol=socket", "-urestore_user",
                            "--single-transaction", "--quick", "--lock-tables=false", "rehearsal"], timeout=180)
        restored = dump_evidence(exported)
        for label, expected, actual in zip(("table names", "table definitions", "inserted data", "SQL statements"), original, restored):
            if actual != expected:
                raise RuntimeError(f"Restored {label} differ from checkpoint")
        yield cid, password, {"tables": len(original[0]), "insert_statements": len(original[2])}


def smoke_frappe(cid, password):
    # This file exists only in isolated tmpfs. Site parity was checked before the overlay.
    program = '''import json,sys,importlib,os
from pathlib import Path
import frappe
site = "centrochange.local"
sites = "/home/frappe/frappe-bench/sites"
config = Path(sites) / site / "site_config.json"
settings = json.loads(config.read_bytes())
settings.update(db_host="127.0.0.1", db_port=3306, db_socket=None, db_name="rehearsal",
                db_user="restore_user", db_password=sys.stdin.read(), pause_scheduler=1,
                mute_emails=1, disable_scheduler=1,
                redis_cache="redis://127.0.0.1:6379", redis_queue="redis://127.0.0.1:6379",
                redis_socketio="redis://127.0.0.1:6379")
config.write_text(json.dumps(settings))
os.chdir(sites)
frappe.init(site, sites_path=sites)
frappe.connect(set_admin_as_user=False)
frappe.db.sql("SET TRANSACTION READ ONLY")
apps = set(frappe.get_installed_apps())
required = {"frappe", "erpnext", "healthcare", "centrochange_core", "builder"}
if not required.issubset(apps):
    raise RuntimeError("Missing installed application")
for app in apps:
    importlib.import_module(app)
frappe.db.sql("SELECT name FROM `tabDocType` WHERE name='Patient Appointment' LIMIT 1")[0]
frappe.db.rollback()
print("FRAPPE_RESTORED_SITE_OK")
'''
    out = command(["docker", "exec", "-i", cid, "/home/frappe/frappe-bench/env/bin/python", "-c", program],
                  data=password.encode())
    if out.strip() != b"FRAPPE_RESTORED_SITE_OK":
        raise RuntimeError("Restored Frappe application smoke failed")


def rehearse(inventory, key, backend_image, database_image):
    report = json.loads(inventory.read_bytes())
    current_db = command(["docker", "inspect", "--format", "{{.Image}}", "cc156-clean-uat-db"]).decode().strip()
    if current_db != database_image:
        raise ValueError("Database image differs from the active UAT service")
    if report["image_id"] != backend_image:
        raise ValueError("Backend image differs from checkpoint")
    if command(["stat", "-f", "-c", "%T", "/dev/shm"]).strip() != b"tmpfs":
        raise RuntimeError("Checkpoint working space must be tmpfs")
    if (sum(x["size"] for x in report["components"]) > 32 * MIB
            or shutil.disk_usage("/dev/shm").free < 128 * MIB
            or int(re.search(r"^MemAvailable:\s+(\d+)", Path("/proc/meminfo").read_text(), re.M)[1]) < 3 * 1024**2):
        raise RuntimeError("Insufficient rehearsal capacity or unsupported checkpoint size")
    with open_encrypted(inventory.with_name("backup.tar.gpg"), key, inventory, temp_root="/dev/shm") as (files, verified):
        redis = command(["docker", "inspect", "--format", "{{.Image}}", "cc156-clean-uat-redis-c"]).decode().strip()
        with restore_db(files, database_image) as (namespace, password, database):
            with disconnected(redis, {"/data": 16, "/tmp": 8}, ([], ["redis-server", "--bind", "127.0.0.1",
                              "--save", "", "--appendonly", "no"]), memory=96, namespace=namespace):
                with restore_site(files, backend_image, namespace) as (cid, site):
                    smoke_frappe(cid, password)
    return {"status": "PASS_RESTORED_FRAPPE_READ_AND_PARITY", **verified, **site, **database}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--inventory", required=True, type=Path)
    parser.add_argument("--key", required=True, type=Path)
    parser.add_argument("--backend-image", required=True)
    parser.add_argument("--database-image", required=True)
    args = parser.parse_args()
    def interrupted(*unused):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, interrupted)
    try:
        print(json.dumps(rehearse(args.inventory, args.key, args.backend_image, args.database_image)))
    except (ValueError, KeyError, OSError, RuntimeError, subprocess.SubprocessError) as error:
        # Only the controlled messages are safe for the operator.
        print(str(error) if type(error) is RuntimeError else type(error).__name__, file=sys.stderr)
        sys.exit(1)
