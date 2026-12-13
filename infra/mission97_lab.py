#!/usr/bin/env python3
"""Run optional security regressions on their own synthetic V1 Compose project."""
import argparse, json, os, subprocess
from pathlib import Path

PROJECT='centrochange-m97-lab'
SITE='centrochange.local'
PORT=8094
ROOT=Path(__file__).resolve().parent.parent
PRIVATE=Path.home()/'.local/state/centrochange-m97-lab'

def source_db_credentials():
    """Only inspect the explicitly synthetic source of the optional regression clones."""
    isolation()
    raw = subprocess.check_output([
        'docker', 'exec', PROJECT + '-backend-1', 'cat', 'sites/' + SITE + '/site_config.json'
    ], stderr=subprocess.PIPE)
    config = json.loads(raw)
    if config.get('cc_synthetic_dev') != 1:
        raise RuntimeError('Optional regression tests require a dedicated synthetic source Site')
    return {
        'name': config['db_name'],
        'user': config.get('db_user') or config['db_name'],
        'pass': config['db_password'],
    }

def execute(code):
    isolation()
    PRIVATE.mkdir(parents=True, mode=0o700, exist_ok=True)
    prefix=f"import frappe,json\nfrappe.init(site={SITE!r},sites_path='/home/frappe/frappe-bench/sites');frappe.connect();frappe.set_user('Administrator')\n"
    result=subprocess.run(['docker','exec','-i','-e','FRAPPE_STREAM_LOGGING=1','-w','/home/frappe/frappe-bench',PROJECT+'-backend-1','env/bin/python'],input=prefix+code,capture_output=True,text=True)
    if result.returncode:
        (PRIVATE/'execute-private.log').write_text(result.stdout+result.stderr)
        raise RuntimeError('Isolated execution failed; diagnostic in private lab directory')
    return result.stdout

def isolation():
    items=json.loads(subprocess.check_output(['docker','ps','-aq','--filter','label=com.docker.compose.project='+PROJECT],text=True).strip() and subprocess.check_output(['docker','inspect']+subprocess.check_output(['docker','ps','-aq','--filter','label=com.docker.compose.project='+PROJECT],text=True).split(),text=True) or '[]')
    assert items, 'Create the dedicated synthetic project with the canonical V1 Compose files first'
    for item in items:
        assert item['Config']['Labels']['com.docker.compose.project']==PROJECT
        for mount in item['Mounts']:
            assert mount['Type']=='volume', 'Source or host bind forbidden'
            if not mount['Name'].startswith(PROJECT+'-'):
                assert mount['Destination']=='/home/frappe/frappe-bench/logs', 'Unexpected anonymous mount'
                users=subprocess.check_output(['docker','ps','-aq','--no-trunc','--filter','volume='+mount['Name']],text=True).split()
                assert users==[item['Id']], 'Anonymous logs volume must be exclusive to isolated container'
        assert all(key.startswith(PROJECT) for key in item['NetworkSettings']['Networks'])
        for ports in item['NetworkSettings']['Ports'].values():
            if ports:assert all(p['HostIp']=='127.0.0.1' and p['HostPort']==str(PORT) for p in ports)
    return {'project':PROJECT,'site':SITE,'port':PORT,'isolated_mounts_network_ports':True,'shared_uat_mutated':False}

def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument('action', choices=['isolation', 'verify-synthetic', 'read-hooks'])
    action = parser.parse_args().action
    if action == 'verify-synthetic':
        source_db_credentials()
        print('Synthetic laboratory verified')
    elif action == 'read-hooks':
        print(execute("print(json.dumps(frappe.get_hooks('before_request')));frappe.db.rollback();frappe.destroy()"))
    else:
        print(json.dumps(isolation()))

if __name__ == '__main__':
    main()
