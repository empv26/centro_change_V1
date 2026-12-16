"""Encrypted round trip from a disposable monthly Site to a separate disposable DB/network."""
from contextlib import ExitStack
from pathlib import Path
import json
import re
import secrets
import subprocess
import tempfile
import time

from v1_demo import BENCH, docker

SNAPSHOT = """
import frappe, hashlib, json
from centrochange_core.finance import exports, economics
frappe.init(SITE,sites_path='/home/frappe/frappe-bench/sites')
frappe.connect()
frappe.set_user('Administrator')
assert frappe.conf.cc_synthetic_dev==1 and frappe.conf.cc_uat_demo==1
assert not frappe.db.count('Email Account') and not frappe.db.count('Email Queue')
assert frappe.db.count('Branch')==2 and frappe.db.count('Sales Invoice')==23
def digest(value):
    return hashlib.sha256(json.dumps(value,default=str,sort_keys=True).encode()).hexdigest()
result={}
from unittest.mock import patch
from centrochange_core.scheduling import public_booking
from centrochange_core.uat.demo import HistoricalClock
frappe.set_user('Guest')
with patch.object(public_booking,'datetime',HistoricalClock), patch('centrochange_core.scheduling.booking.datetime',HistoricalClock):
    for route in ('Marco','Francesca'):
        for mode in ('sede','online'):
            slots = public_booking.available_slots(route,'2026-11-07',mode)['slots']
            assert sum(s['date']=='2026-11-07' for s in slots)==39
            result[route+mode] = digest(slots)
frappe.set_user('Administrator')
for table in ('Sales Invoice','Sales Invoice Item','Purchase Invoice','Payment Entry','GL Entry',
              'Patient','Patient Appointment','CC Private Note','CC Patient Assignment',
              'CC Compensation Rule','CC Compensation Statement','CC Center Membership',
              'Practitioner Schedule','Healthcare Schedule Time Slot','CC Booking Confirmation',
              'CC Incoming Invoice','CC Economic Source Link','Mode of Payment Account','CC Center Service'):
    rows=frappe.db.sql('select * from `tab'+table+'` order by name',as_dict=True)
    result[table]=[len(rows),digest(rows)]
files={}
for name in frappe.get_all('File',filters={'is_private':1,'is_folder':0},pluck='name'):
    doc=frappe.get_doc('File',name)
    if not doc.file_url or not doc.file_url.startswith('/private/files/'):
        continue
    body=doc.get_content()
    files[name]=hashlib.sha256(body.encode() if isinstance(body,str) else body).hexdigest()
assert len(files)>=23
result['files']=[len(files),digest(files)]
result['totals']=digest(economics.dashboard('*','2026-11-01','2026-11-30')['totals'])
exports.management('*','2026-11-01','2026-11-30')
result['export']=digest(sorted(frappe.response.filecontent.splitlines()))
result['events']={r.name:digest(r) for r in frappe.get_all('CC Audit Event',fields=['name','event_type',
     'actor','event_time','reference_doctype','reference_name','before_state','after_state','reason'])}
print(json.dumps(result))
"""

BACKUP = """set -eu
umask 077
dir=$(mktemp -d)
trap 'rm -r "$dir"' EXIT
bench --site centrochange.local backup --with-files --ignore-backup-conf --backup-path-db "$dir/db.sql.gz" \
 --backup-path-files "$dir/public.tar" --backup-path-private-files "$dir/private.tar" \
 --backup-path-conf "$dir/conf.json" >"$dir/backup.log" 2>&1
gzip -t "$dir/db.sql.gz"
tar -C "$dir" -cf - db.sql.gz public.tar private.tar conf.json
"""

RESTORE = """set -eu
umask 077
read -r password
mkdir -p logs sites
ln -sfn /home/frappe/frappe-bench/assets sites/assets
dir=$(mktemp -d)
trap 'rm -r "$dir"' EXIT
tar xf - -C "$dir"
bench set-config -g db_host "$DB"
bench set-config -g redis_cache redis://"$CACHE":6379
bench set-config -g redis_queue redis://"$CACHE":6379
bench set-config -g redis_socketio redis://"$CACHE":6379
bench new-site recovery.local --source-sql "$dir/db.sql.gz" --db-host "$DB" --mariadb-user-host-login-scope '%' \
 --db-root-password "$password" --admin-password "$(openssl rand -hex 32)" >"$dir/new-site.log" 2>&1
mkdir -p sites/recovery.local/logs
for type in private public; do
 tar xf "$dir/$type.tar" -C sites/recovery.local --strip-components=2
done
env/bin/python - "$dir/conf.json" <<'PYTHON'
import json,pathlib,sys
p=pathlib.Path('sites/recovery.local/site_config.json')
q=json.loads(pathlib.Path(sys.argv[1]).read_text())
v=json.loads(p.read_text())
assert q['db_name']!=v['db_name'] and q['cc_synthetic_dev']==1 and q['cc_uat_demo']==1
for key in ('cc_uat_demo','cc_synthetic_dev','cc_premium_primary','encryption_key','cc_public_first_meeting_types'):
    if key in q:v[key]=q[key]
v.update(mute_emails=1,pause_scheduler=1)
p.write_text(json.dumps(v))
PYTHON
"""


def crypt(data,home,key,action):
    with tempfile.TemporaryFile() as secret:
        secret.write(key+b'\n')
        secret.seek(0)
        cmd=['gpg','--batch','--no-symkey-cache','--pinentry-mode','loopback','--homedir',home,
             '--passphrase-fd',str(secret.fileno()),'--cipher-algo','AES256','--output','-',action]
        return subprocess.run(cmd,pass_fds=(secret.fileno(),),input=data,capture_output=True,check=True).stdout


def snapshot(container,site):
    src='SITE='+repr(site)+'\n'+SNAPSHOT
    output=docker('exec','-i','-w',BENCH+'/sites',container,BENCH+'/env/bin/python','-',data=src.encode())
    return json.loads(output.splitlines()[-1])


def restore_demo(source,image):
    if not re.fullmatch('ccv1[a-z]+-[a-z0-9]+',source) or not __debug__:
        raise RuntimeError('Only disposable monthly clones supported')
    assert docker('network','inspect',source+'-net','-f','{{.Internal}}').strip()==b'true'
    original=source+'-backend'
    assert docker('inspect',original,'-f','{{.Image}}').decode().strip()==image
    before=snapshot(original,'centrochange.local')
    key=secrets.token_urlsafe(48).encode()
    started=time.monotonic()
    with tempfile.TemporaryDirectory() as home, ExitStack() as cleanup:
        data=docker('exec','-w',BENCH,original,'bash','-ec',BACKUP)
        archive=Path(home)/'demo.gpg'
        archive.write_bytes(crypt(data,home,key,'--symmetric'))
        del data
        backed=time.monotonic()
        prefix='ccv1restore-'+secrets.token_hex(6)
        net,db,cache,target=[prefix+s for s in ('-net','-db','-redis','-backend')]
        docker('network','create','--internal',net)
        cleanup.callback(docker,'network','rm',net)
        password=secrets.token_hex(32)
        def start(name,args,input_data=None):
            cid=docker('run','-d','--name',name,'--network',net,*args,data=input_data).strip().decode()
            cleanup.callback(docker,'rm','-fv',cid)
        def same_image(suffix):
            return docker('inspect',source+suffix,'-f','{{.Image}}').strip().decode()
        start(db,['--env-file','/dev/stdin',same_image('-db'),'--character-set-server=utf8mb4',
              '--collation-server=utf8mb4_unicode_ci','--skip-character-set-client-handshake'],
              ('MARIADB_ROOT_PASSWORD='+password+'\n').encode())
        start(cache,[same_image('-redis')])
        start(target,[image,'sleep','1800'])
        docker('exec',db,'bash','-ec','for i in {1..90};do healthcheck.sh --connect --innodb_initialized && exit 0; sleep 1;done;exit 1')
        decrypted=crypt(archive.read_bytes(),home,key,'--decrypt')
        docker('exec','-i','-w',BENCH,'-e','DB='+db,'-e','CACHE='+cache,target,'bash','-ec',RESTORE,
               data=password.encode()+b'\n'+decrypted)
        del decrypted
        for step in range(3):
            if step:
                docker('exec','-w',BENCH,target,'bench','--site','recovery.local','migrate')
            after=snapshot(target,'recovery.local')
            assert all(after[k]==v for k,v in before.items() if k!='events'), [
                k for k,v in before.items() if k!='events' and after[k]!=v]
            assert all(after['events'].get(k)==v for k,v in before['events'].items())
            if step==0:
                assert after==before
                restored=time.monotonic()
            elif step==1:
                migrated=after
            else:
                assert migrated==after
        print('Restore PASS',dict(backup_seconds=round(backed-started),restore_seconds=round(restored-backed),
            files=after['files'][0],events=len(before['events']),after_migrate=len(after['events'])),flush=True)
        rehearse_import(target)


def rehearse_import(container):
    """Prepare a separate synthetic context only after every recovery comparison."""
    src = (Path(__file__).parent / 'prelive_rehearsal.py').read_text() + """
from centrochange_core.security.audit import internal_write
from centrochange_core.security.lifecycle import set_membership
from centrochange_core.scheduling.availability import set_schedule
from centrochange_core.finance import bridge
import json

frappe.init('recovery.local', sites_path='/home/frappe/frappe-bench/sites')
frappe.connect()
frappe.set_user('Administrator')
assert frappe.conf.cc_synthetic_dev == 1 and frappe.conf.cc_uat_demo == 1
assert frappe.conf.mute_emails == 1 and not frappe.db.count('Email Account')
assert frappe.db.count('Patient Appointment') == 25 and frappe.db.count('Branch') == 2
frappe.in_test = True
service = 'SYNTHETIC V1 MIG'
reason = 'Prova migrazione'
with internal_write('cc_center_state_write'):
    center = frappe.get_doc(dict(doctype='Branch', branch='SYNTHETIC MIG', cc_operational=1)).insert().name
base = frappe.get_doc('Patient Appointment', {'cc_price_snapshot':44})
prices = frappe.db.get_value('Branch', base.cc_center, 'cc_price_list')
frappe.db.set_value('Branch', center, 'cc_price_list', prices)
bridge.map_center(center, reason)
kind = frappe.get_doc(dict(doctype='Appointment Type', appointment_type=service, allow_booking_for='Practitioner',
    default_duration=45, cc_service_item=base.cc_service_item, cc_first_meeting=0)).insert().name
frappe.get_doc(dict(doctype='CC Center Service', center=center, appointment_type=kind, enabled=1)).insert()
user = frappe.db.get_value('Healthcare Practitioner', base.practitioner, 'user_id')
set_membership(user, center, 1, reason)
set_schedule(base.practitioner, center, [dict(day='Monday', from_time='09:00:00', to_time='16:00:00')], reason)
day = frappe.utils.getdate() + timedelta(days=14)
day += timedelta(days=(-day.weekday())%7)
# Only this temporary setup is committed. rehearse rolls back its own records.
frappe.db.commit()
print(json.dumps(rehearse(center, base.practitioner, kind, day)))
"""
    output = docker('exec','-i','-w',BENCH+'/sites',container,BENCH+'/env/bin/python','-',data=src.encode())
    result = json.loads(output.splitlines()[-1])
    assert result == dict(patients=3, appointments=2, replay=True, rejected=6, rollback=True)
    print('Import PASS', result, flush=True)
