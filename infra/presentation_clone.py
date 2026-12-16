"""GitHub Actions only: fresh isolated Frappe/MariaDB presentation-load acceptance."""
import json
from pathlib import Path
import os
import re
import subprocess
import shutil
import test_audit09_isolated_clone as clone

if os.environ.get("GITHUB_ACTIONS") != "true" or not os.environ.get("RUNNER_TEMP"):
    raise RuntimeError("Presentation clone is CI-only.")
if os.environ.get("CC_CLONE_IMAGE") != "cc205-ci:local":
    raise RuntimeError("Must test the exact candidate image.")

clone.NET_NAME = "cc205-ci-net"
clone.SITES_VOLUME = "cc205-ci-sites"
clone.DB_CONTAINER = "cc205-ci-db"
clone.REDIS_CONTAINER = "cc205-ci-redis"
clone.BACKEND_CONTAINER = "cc205-ci-backend"
clone.FRONTEND_CONTAINER = "cc205-ci-frontend"

def bench(*args):
    return clone.run_cmd(["docker", "exec", clone.BACKEND_CONTAINER,
        "bench", "--site", clone.CLONE_SITE, *args])


def image_id(tag):
    return clone.run_cmd(["docker", "image", "inspect", "--format", "{{.Id}}", tag]).strip()


def switch_backend(image):
    # This hosted CI fixture is disposable. Keep its named sites volume and DB.
    clone.run_cmd(["docker", "rm", "-fv", clone.FRONTEND_CONTAINER, clone.BACKEND_CONTAINER])
    clone.run_cmd(["docker", "run", "-d", "--name", clone.BACKEND_CONTAINER, "--network", clone.NET_NAME,
                   "-v", f"{clone.SITES_VOLUME}:/home/frappe/frappe-bench/sites",
                   image, "sleep", "7200"])
    clone.wait_for_backend_entrypoint()
    bench("clear-cache")


def seed_scheduler_log():
    method = "centrochange_core.finance.collections.catch_up"
    job = json.loads(bench("execute", "frappe.client.get_value", "--kwargs", json.dumps({
        "doctype": "Scheduled Job Type", "filters": {"method": method}, "fieldname": "name",
    })))
    entry = {"doctype": "Scheduled Job Log", "scheduled_job_type": job["name"],
             "status": "Complete", "details": "Synthetic migration history check"}
    saved = json.loads(bench("execute", "frappe.client.insert", "--kwargs", json.dumps({"doc": entry})))
    return {field: saved[field] for field in ("name", "scheduled_job_type", "status", "details")}


def check_scheduler_log(expected):
    row = json.loads(bench("execute", "frappe.client.get_value", "--kwargs", json.dumps({
        "doctype": "Scheduled Job Log", "filters": {"name": expected["name"]}, "fieldname": list(expected),
    })))
    if row != expected:
        raise RuntimeError("Historical scheduler log changed during the release rehearsal")


def container_python(script):
    return clone.run_cmd(["docker", "exec", "-i", "-w", "/home/frappe/frappe-bench",
                          clone.BACKEND_CONTAINER, "/home/frappe/frappe-bench/env/bin/python", "-"],
                         input_str=Path(__file__).with_name(script).read_text())


def browser_fixture(phase):
    # The prepare output carries generated synthetic credentials. Avoid run_cmd's error logging.
    source = Path(__file__).with_name("client_adjustments_browser_fixture.py").read_text()
    # Frappe's native logger and print templates resolve ../logs from the sites directory.
    result = subprocess.run(["docker", "exec", "-i", "-w", "/home/frappe/frappe-bench/sites",
                             clone.BACKEND_CONTAINER, "/home/frappe/frappe-bench/env/bin/python", "-"],
                            input=f"BROWSER_PHASE = {phase!r}\n" + source, text=True, capture_output=True)
    if result.returncode:
        # No exception message, SQL, file paths or captured fixture values in CI.
        # Only known Python class names plus source line numbers are diagnostic.
        frames = re.findall(r'File "(?:[^"\n]*/)?([a-zA-Z0-9_]+\.py|<stdin>)", line (\d+)', result.stderr)
        error = re.findall(r'^(?:[a-zA-Z_.]+\.)?([a-zA-Z]+(?:Error|Exception))(?::|$)', result.stderr, re.M)
        location = ', '.join(f'{name}:{line}' for name, line in frames[-5:])
        raise RuntimeError(f"Synthetic browser fixture {phase} failed ({error[-1] if error else 'unknown'} {location})")
    if phase == "prepare":
        rows = [line.removeprefix("CC_BROWSER_INPUT=") for line in result.stdout.splitlines()
                if line.startswith("CC_BROWSER_INPUT=")]
        if len(rows) != 1:
            raise RuntimeError("Missing or ambiguous private fixture")
        return json.dumps(json.loads(rows[0]))


def real_browser():
    browser = str(Path(__file__).with_name("client_adjustments_browser.cjs"))
    required = (os.environ.get("CC_REQUIRE_ADJUSTMENTS_BROWSER") == "1"
                or (os.environ.get("RUNNER_ENVIRONMENT") == "github-hosted"
                    and os.environ.get("GITHUB_REPOSITORY") == "empv26/centro_change_V1"))
    node = shutil.which("node")
    status = subprocess.run([node, browser, "--prerequisites"]).returncode if node else 77
    if status == 77 and not required:
        print("SKIP browser on private runner: missing Chromium or its Node dependencies")
        return False
    if status != 0:
        raise RuntimeError("Real browser prerequisites failed")
    subprocess.run([node, browser], input=browser_fixture("prepare"), text=True, check=True, timeout=600)
    browser_fixture("verify")
    print("PASS guest address persisted on Patient, single free 20-minute booking and confirmation")
    return True


def business_state(browser_ran):
    probe = """import hashlib,json,frappe
from pathlib import Path
frappe.init('centrochange.local', sites_path='/home/frappe/frappe-bench/sites')
frappe.connect(set_admin_as_user=False)
assert frappe.conf.get('cc_synthetic_dev') == 1
fingerprint = hashlib.sha256()
counts = {}
for doctype in ('Patient','Customer','Healthcare Practitioner','Patient Appointment','CC Operational Receipt',
                'CC Economic Source Link','CC Patient Package','CC Package Ledger','Sales Invoice','Sales Invoice Item',
                'Purchase Invoice','Purchase Invoice Item','Payment Entry','Payment Entry Reference','Payment Ledger Entry',
                'GL Entry','CC Incoming Invoice','CC Incoming Arrival','CC Compensation Statement',
                'CC Compensation Statement Line','CC Professional Comparison','CC Private Note','CC Booking Confirmation'):
    rows = frappe.db.sql(f'SELECT * FROM `tab{doctype}` ORDER BY name')
    counts[doctype] = len(rows)
    fingerprint.update(json.dumps(rows, default=str).encode())
path = Path(frappe.get_site_path('private','files','cc207-commit-proof.txt'))
from centrochange_core.operations.workspace import agenda
for route in ('Marco', 'Francesca'):
    practitioner = frappe.db.get_value('CC Public Booking Route', route, 'practitioner')
    director = frappe.db.get_value('Healthcare Practitioner', practitioner, 'user_id')
    assert director and director.endswith('@presentation.example.invalid')
    bookings = frappe.get_all('Patient Appointment',
        filters={'practitioner': practitioner, 'cc_public_payload_hash': ['is', 'set']},
        fields=['name', 'cc_center', 'appointment_date', 'appointment_type'], order_by='name')
    # Each director gets two bookings. Marco also takes the HTTP race and the browser booking.
    expected_bookings = 2 + (1 + int(browser_ran) if route == 'Marco' else 0)
    assert len(bookings) == expected_bookings, 'Unexpected public booking count'
    modes = frappe.conf.get('cc_public_first_meeting_types')
    assert {modes['sede'], modes['online']} == {b.appointment_type for b in bookings}, 'Public booking mode missing'
    frappe.set_user(director)
    assert 'CC Manager' in frappe.get_roles()
    for booking in bookings:
        daily = agenda(booking.cc_center, booking.appointment_date, booking.appointment_date, practitioner)
        assert booking.name in {row.name for row in daily['appointments']}, 'Director agenda lost booking'
    frappe.set_user('Administrator')
print(json.dumps([counts, fingerprint.hexdigest(), hashlib.sha256(path.read_bytes()).hexdigest()]))
"""
    return json.loads(clone.run_cmd(["docker", "exec", "-i", "-w", "/home/frappe/frappe-bench/sites",
                                     clone.BACKEND_CONTAINER,
                                     "/home/frappe/frappe-bench/env/bin/python", "-"], input_str=f"browser_ran = {browser_ran!r}\n" + probe))



try:
    previous_tag = os.environ.get("CC_PREVIOUS_IMAGE")
    previous = image_id(previous_tag) if previous_tag else None
    candidate = image_id(os.environ["CC_CLONE_IMAGE"])
    if previous == candidate:
        raise RuntimeError("The rehearsal needs two distinct application images")
    clone.CLONE_IMAGE = previous or candidate
    clone.setup_clone(skip_uat_seed=True, packaged_app=True)
    bench("set-config", "cc_presentation_seed", "1")
    bench("set-config", "cc_presentation_intake", "1")
    bench("set-config", "cc_presentation_site", clone.CLONE_SITE)
    bench("set-config", "mute_emails", "1")
    bench("set-config", "cc_presentation_backup_sha256", "a" * 64)
    print(bench("execute", "centrochange_core.uat.presentation_acceptance.prepare"))
    # setup_clone already owns both HTTP containers. On the first commit the
    # switch replaces them with clean containers from the same package.
    scheduler_log = seed_scheduler_log()
    switch_backend(candidate)
    bench("migrate")
    check_scheduler_log(scheduler_log)
    clone.start_http(candidate, [], [], required=True)
    print(bench("execute", "centrochange_core.uat.presentation_acceptance.run"))
    print(bench("execute", "centrochange_core.uat.presentation_seed.inspect"))
    # This CI clone has one additional patient created by presentation_acceptance.
    # Explicit flags prevent the destructive booking acceptance on shared sites.
    bench("set-config", "cc_director_clone_test", "1")
    bench("set-config", "cc_director_clone_ci", "1")
    print(container_python("director_clone_acceptance.py"))
    print(bench("execute", "centrochange_core.uat.service_settings_acceptance.run"))
    print(container_python("client_adjustments_agenda_acceptance.py"))
    print(container_python("client_adjustments_finance_acceptance.py"))
    bench("set-config", "-p", "allow_tests", "True")
    browser_ran = real_browser()
    for suite in ("patient_billing_acceptance.run", "compensation_acceptance.run",
                  "payable_acceptance.run", "economics_acceptance.run", "incoming_acceptance.finance_surface_guards",
                  "patient_billing_acceptance.concurrent_http"):
        print(bench("execute", "centrochange_core.finance." + suite))
    clone.run_cmd(["docker", "exec", clone.BACKEND_CONTAINER, "sh", "-ec",
                   "printf '%s' synthetic-post-release > sites/centrochange.local/private/files/cc207-commit-proof.txt"])
    print(container_python("agenda_booking_http_acceptance.py"))
    expected = business_state(browser_ran)
    if expected[0]["Patient"] < 19 or expected[0]["Patient Appointment"] < 35 or expected[0]["CC Operational Receipt"] < 10:
        raise RuntimeError("Missing post-migration synthetic business data")
    restored = previous or candidate
    switch_backend(restored)
    check_scheduler_log(scheduler_log)
    clone.start_http(restored, [], [], required=True)
    if business_state(browser_ran) != expected:
        raise RuntimeError("Post-migration business records or file changed after container replacement")
    if previous:
        print("PASS synthetic application rollback with post-migration data on the same DB and Site")
    else:
        print("PASS first installation and candidate restart with data retained on the same DB and Site")
finally:
    clone.cleanup()
