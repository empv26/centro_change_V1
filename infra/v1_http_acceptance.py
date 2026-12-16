"""Loopback HTTP read checks on disposable presentation or migration fixtures.

Run in a disposable backend after the EUR 166 browser invoice or on the
restored monthly fixture. Creates users. Destroy the entire clone afterwards.
"""
import secrets

import frappe
import requests
from frappe.utils.password import update_password
from centrochange_core.security.lifecycle import set_membership


def run():
    site = frappe.local.site
    migration = (site=='migration.local' and frappe.conf.get('cc_v1_disposable_http')==1
                 and frappe.db.count('Patient Appointment')==25
                 and frappe.db.exists('Patient',{'uid':'V1-SYNTH-0'}))
    presentation = (site=='centrochange.local' and frappe.conf.get('cc_presentation_site')==site
                    and frappe.conf.get('cc_director_clone_ci')==1 and frappe.conf.get('cc_director_clone_test')==1)
    if (not (migration or presentation) or frappe.session.user!='Administrator'
            or not all(str(frappe.conf.get(k))=='1' for k in ('cc_synthetic_dev','mute_emails'))
            or frappe.db.count('Email Account') or frappe.conf.get('cc_email_booking_confirmation_enabled')):
        raise RuntimeError('Disposable isolated clone required')
    invoice = frappe.get_doc('Sales Invoice',{'docstatus':1,'grand_total':44 if migration else 166})
    center = invoice.cc_center
    other = frappe.db.get_value('Branch',{'name':['!=',center],'cc_operational':1},'name')
    assert other and center and invoice.cc_fiscal_profile=='SYNTHETIC_UNVERIFIED'
    key = frappe.generate_hash(length=10)
    users = {}
    for role,profile in [('manager','CC Manager'),('accountant','CC Accountant'),
                         ('other','CC Accountant'),('professional','CC Professional'),
                         ('secretary','CC Secretariat'),('finance','CC Finance'),('other_pro','CC Professional')]:
        user = f'v1-{key}-{role}@example.invalid'
        frappe.get_doc(dict(doctype='User',email=user,first_name='Test '+role,
            enabled=1,send_welcome_email=0,roles=[dict(role=profile)])).insert(ignore_permissions=True)
        set_membership(user,other if role in ('other','other_pro') else center,1,'Verifica HTTP V1 sintetica')
        password = secrets.token_urlsafe(32)
        update_password(user,password)
        users[role] = dict(usr=user,pwd=password)
    frappe.db.commit()
    origin = 'http://127.0.0.1:8000'
    base = '/api/method/centrochange_core.'
    document = dict(center=center,name=invoice.name,doctype=invoice.doctype)
    xml = frappe.db.get_value('File',{'attached_to_name':invoice.name,'attached_to_doctype':invoice.doctype,
        'is_private':1,'file_name':['like','%.xml']},'file_url')
    assert xml and xml.startswith('/private/files/')
    paths = {
        'models':(base+'operations.mail_templates.catalog',{}),
        'preflight':(base+'finance.documents.readiness',dict(center=center,name=invoice.name)),
        'pdf':(base+'finance.documents.pdf',document),
        'preview':(base+'finance.documents.preview',document),
        'files':(base+'finance.attachments.list_for_document',dict(doctype=invoice.doctype,name=invoice.name)),
        'xml':(xml,{}),
    }
    for register in ('sales','purchases','receivables','payments','general_ledger','trial_balance'):
        native = register in ('general_ledger','trial_balance')
        method = 'native_reports.export_csv' if native else 'exports.accounting'
        paths[register] = (base+'finance.'+method,{'center':center,'start':str(invoice.posting_date),
            'end':str(invoice.posting_date),'report' if native else 'register':register})
    checked=0
    for role in (*users,'guest'):
        with requests.Session() as session:
            session.trust_env=False
            session.headers.update({'Host':site,'X-Frappe-Site-Name':site})
            if role!='guest':
                login=session.post(origin+'/api/method/login',data=users[role],timeout=30,allow_redirects=False)
                assert login.status_code==200 and login.json()['message']=='Logged In', (role,login.status_code)
            for check,(path,params) in paths.items():
                response=session.get(origin+path,params=params,timeout=40,allow_redirects=False)
                allowed = role=='manager' or (role in ('accountant','secretary','finance') and check not in ('models','preflight'))
                status=response.status_code
                if allowed:
                    assert status==200, (role,check,status)
                    if check=='pdf':
                        assert response.content.startswith(b'%PDF')
                    elif check=='xml':
                        # Frappe delegates the private file body to the internal nginx location.
                        assert response.headers.get('X-Accel-Redirect') or b'FatturaElettronica' in response.content
                    elif check in ('models','preflight','preview','files'):
                        assert response.json()['message']
                    else:
                        assert 'csv' in response.headers['Content-Type'] and response.content, (role,check)
                        if check=='sales':
                            assert invoice.name in response.text
                else:
                    assert status in (401,403,404), (role,check,status)
                    assert not response.headers.get('X-Accel-Redirect')
                checked+=1
    return dict(cases=checked,roles=len(users)+1,session_scope='isolated')
