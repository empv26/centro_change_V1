"""One-command synthetic V1 rehearsal. No host ports, external providers or shared volumes."""
import argparse
import json
from pathlib import Path
import re
import secrets
import subprocess
import sys
import time

import test_audit09_isolated_clone as clone

HERE = Path(__file__).resolve().parent
BENCH = '/home/frappe/frappe-bench'
INIT = """import frappe,json
frappe.init('centrochange.local', sites_path='sites')
frappe.connect()
frappe.set_user('Administrator')
assert frappe.conf.cc_synthetic_dev==1 and frappe.conf.cc_uat_demo==1
assert not frappe.db.count('Email Account') and not frappe.db.count('Email Queue')
frappe.conf.mute_emails=1
frappe.conf.cc_v1_disposable_http=1
"""


def validate(profile):
    """Only anonymous calendar slots and a whole test rate are accepted."""
    if not isinstance(profile,dict) or set(profile) != {'percentage','shifts'}:
        raise ValueError('Expected percentage and shifts')
    rate, shifts = profile['percentage'],profile['shifts']
    if type(rate) is not int or not 1<=rate<=100 or not isinstance(shifts,dict):
        raise ValueError('Invalid demo inputs')
    for index, venues in shifts.items():
        if index not in map(str,range(23)) or not isinstance(venues,dict):
            raise ValueError('Only synthetic staff indices 0..22')
        primary = str(int(index)%2)
        if primary not in venues or (index not in ('0','1') and set(venues)!={primary}) or set(venues)-{'0','1'}:
            raise ValueError('Unexpected demo center')
        # If omitted, the second office defaults to Saturday morning.
        occupied = [(5,'09:00','13:00')] if index in ('0','1') and len(venues)==1 else []
        for center, intervals in venues.items():
            if not isinstance(intervals,list) or not 1<=len(intervals)<=100:
                raise ValueError('Missing demo shift')
            for interval in intervals:
                if not isinstance(interval,list) or len(interval)!=3:
                    raise ValueError('Specify weekday, start, end')
                day, start, end = interval
                if (type(day) is not int or not 0<=day<=5 or
                        not all(isinstance(t,str) and re.fullmatch(r'[0-2][0-9]:[0-5][0-9]',t) for t in (start,end))
                        or not '08:00'<=start<end<='21:00'):
                    raise ValueError('Outside demo opening hours')
                if any(day==n and start<b and end>a for n,a,b in occupied):
                    raise ValueError('Overlapping shifts')
                occupied.append(interval)
            if center==primary:
                # The two operational fixtures and the shared-billing case also use these windows.
                required={'0':[(0,'10:00','13:00'),(2,'14:00','16:00')],
                          '1':[(0,'10:00','13:00')], '22':[(2,'14:00','15:00')]}
                for n,a,b in required.get(index,[]):
                    if not any(day==n and start<=a and end>=b for day,start,end in intervals):
                        raise ValueError('Missing interval for a supporting scenario')
            if center==primary and not any(day==(int(index)*20//22)%5 and
                    (int(end[:2])-int(start[:2]))*60+int(end[3:])-int(start[3:])>=45
                    for day,start,end in intervals):
                raise ValueError('No interval for the monthly appointment')
    return profile


def docker(*args, data=None, timeout=600):
    result=subprocess.run(['docker',*args],input=data,capture_output=True,timeout=timeout)
    if result.returncode:
        # Keep credentials, raw tracebacks, records and financial values out of the report.
        frames=re.findall(rb'File "[^"]+", line (\d+), in ([\w<>]+)',result.stderr)
        raise RuntimeError(f'{args[0]} failed ({result.returncode}), frames {frames[-5:]}')
    return result.stdout


def execute(backend, script):
    return docker('exec','-i','-w',BENCH,backend,'env/bin/python','-',data=(INIT+script).encode())


def check(backend, script, expression):
    source=(HERE/script).read_text() if script else ''
    result=execute(backend,source+'\nprint(json.dumps('+expression+'))\n')
    return json.loads(result.splitlines()[-1])


def web(prefix, image):
    if docker('network','inspect',prefix+'-net','-f','{{.Internal}}').strip()!=b'true':
        raise RuntimeError('Internal network required')
    backend=prefix+'-backend'
    docker('exec','-d','-w',BENCH+'/sites',backend,BENCH+'/env/bin/gunicorn',
           '-b','0.0.0.0:8000','-w','2','--threads','4','-t','120','frappe.app:application')
    docker('run','-d','--name',prefix+'-frontend','--network',prefix+'-net',
           '-e','BACKEND='+backend+':8000','-e','FRAPPE_SITE_NAME_HEADER=centrochange.local',
           '-v',prefix+'-sites:'+BENCH+'/sites',image,'/usr/local/bin/entrypoint.sh','nginx-entrypoint.sh')
    for _ in range(60):
        probe=subprocess.run(['docker','exec',backend,'curl','-fsS','--max-time','3','-H',
                              'Host: centrochange.local','http://127.0.0.1:8000/login'],capture_output=True)
        if probe.returncode==0:
            return
        time.sleep(1)
    raise RuntimeError('Gunicorn startup failed')


def browser(prefix):
    package=HERE.parent/'frontend/premium/node_modules'
    image=(HERE/'browser/Dockerfile').read_text().splitlines()[0].split()[1]
    fixture=check(prefix+'-backend','v1_role_acceptance.py','disposable_login_fixture()')
    def run(script):
        return docker('run','--rm','--ulimit','core=0','--network','container:'+prefix+'-frontend',
            '--shm-size=512m','-v',str(package)+':/qa/node_modules:ro',
            '-v',str(HERE/script)+':/qa/month.cjs:ro','-w','/qa',
            '-e','CC_SYNTHETIC_CLONE_BROWSER=1','-i',image,'node','month.cjs',data=json.dumps(fixture).encode())
    lines=run('v1_month_browser.cjs')
    from collections import Counter
    totals=Counter()
    for line in lines.decode().splitlines():
        if line.startswith('Guest '):
            totals['guest']+=1
        else:
            totals.update(json.loads(line.split(' ',2)[2]))
    if any(totals[k]!=v for k,v in dict(views=102,redirects=80,guest=26,downloads=32,tabs=68).items()):
        raise RuntimeError('Incomplete browser matrix')
    print('Chromium',dict(totals),flush=True)
    intake=run('v1_patient_browser.cjs')
    if intake.count(b'profile verified')!=2 or intake.count(b'creation hidden')!=4:
        raise RuntimeError('Incomplete patient task')
    print('Patient task PASS',flush=True)


def rehearse(image,profile):
    if not __debug__:
        raise RuntimeError('Assertions must be enabled')
    validate(profile)
    prefix='ccv1demo-'+secrets.token_hex(6)
    clone.CLONE_IMAGE=docker('image','inspect',image,'-f','{{.Id}}').decode().strip()
    for key in ('NET_NAME','SITES_VOLUME','DB_CONTAINER','REDIS_CONTAINER','BACKEND_CONTAINER','FRONTEND_CONTAINER'):
        setattr(clone,key,getattr(clone,key).replace('cc183-clone',prefix))
    backend=clone.BACKEND_CONTAINER
    print('Disposable V1',prefix,clone.CLONE_IMAGE,flush=True)
    try:
        clone.setup_clone(skip_uat_seed=True,packaged_app=True,offline=True)
        for suite in ('local','template'):
            assert check(backend,'v1_'+suite+'_acceptance.py','run()["rollback"]')
            print(suite,'PASS',flush=True)
        execute(backend,"""from centrochange_core.finance import ts_acceptance
frappe.conf.allow_tests=1
frappe.conf.cc_fiscal_simulation_test=1
result=ts_acceptance.run()
assert result['status']=='PASS' and result['cleanup']=='rollback'
""")
        assert check(backend,'v1_month_acceptance.py','run(60, local=True)["rollback"]')
        print('operational month PASS',flush=True)
        print('month', check(backend,'v1_month_acceptance.py','prepare_demo(**'+repr(profile)+')'),flush=True)
        for script,fn in [('scope','run'),('role','run'),('role','run_transitions'),('role','invoice_registers')]:
            print(script,fn,check(backend,'v1_'+script+'_acceptance.py',fn+'()'),flush=True)
        print('regressions',check(backend,'v1_role_acceptance.py','run_regressions()'),flush=True)
        ready = (HERE/'v1_role_acceptance.py').read_text() + '\n' + (HERE/'v1_ready_acceptance.py').read_text()
        for scenario in ('mail_workday','finance_day','payer_after_free'):
            print(scenario, execute(backend, ready + f'\nprint({scenario}(_fixture))').decode().strip().splitlines()[-1], flush=True)
        web(prefix,clone.CLONE_IMAGE)
        print('parallel logins', execute(backend, ready + '\nprint(parallel_logins(disposable_login_fixture))').decode().strip().splitlines()[-1], flush=True)
        for fn in ('run_http','run_live_permissions','run_post_guards','run_management_http'):
            print(fn,check(backend,'v1_role_acceptance.py',fn+'()'),flush=True)
        browser(prefix)
        from v1_restore import restore_demo
        restore_demo(prefix,clone.CLONE_IMAGE)
    finally:
        clone.cleanup()


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--image',required=True,help='Local full single-stack image built from this checkout')
    parser.add_argument('--profile-stdin',action='store_true',help='Read anonymous JSON instead of demo defaults')
    args=parser.parse_args()
    profile=json.load(sys.stdin) if args.profile_stdin else dict(percentage=50,shifts={})
    rehearse(args.image,profile)
