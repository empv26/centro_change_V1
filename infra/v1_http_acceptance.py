"""Loopback HTTP read checks after the synthetic presentation browser fixture.

Run inside the disposable backend only, after the browser posted its EUR 166
invoice. Creates throwaway users. The caller destroys the entire clone.
"""
import secrets

import frappe
import requests
from frappe.utils.password import update_password
from centrochange_core.security.lifecycle import set_membership


def run():
    if (frappe.local.site!='centrochange.local' or frappe.session.user!='Administrator'
            or frappe.conf.get('cc_presentation_site')!=frappe.local.site
            or not all(str(frappe.conf.get(k))=='1' for k in ('cc_director_clone_ci',
                'cc_director_clone_test','cc_synthetic_dev','mute_emails'))
            or frappe.db.count('Email Account') or frappe.conf.get('cc_email_booking_confirmation_enabled')):
        raise RuntimeError('Disposable presentation clone required')
    invoice = frappe.get_doc('Sales Invoice',{'docstatus':1,'grand_total':166})
    center = invoice.cc_center
    other = frappe.db.get_value('Branch',{'name':['!=',center],'cc_operational':1},'name')
    assert other and center and invoice.cc_fiscal_profile=='SYNTHETIC_UNVERIFIED'
    key = frappe.generate_hash(length=10)
    users = {}
    for role,profile in [('manager','CC Manager'),('accountant','CC Accountant'),
                         ('other','CC Accountant'),('professional','CC Professional')]:
        user = f'v1-{key}-{role}@example.invalid'
        frappe.get_doc(dict(doctype='User',email=user,first_name='Test '+role,
            enabled=1,send_welcome_email=0,roles=[dict(role=profile)])).insert(ignore_permissions=True)
        set_membership(user,other if role=='other' else center,1,'Verifica HTTP V1 sintetica')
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
            session.headers.update({'Host':'centrochange.local','X-Frappe-Site-Name':'centrochange.local'})
            if role!='guest':
                login=session.post(origin+'/api/method/login',data=users[role],timeout=30,allow_redirects=False)
                assert login.status_code==200 and login.json()['message']=='Logged In', (role,login.status_code)
            for check,(path,params) in paths.items():
                response=session.get(origin+path,params=params,timeout=40,allow_redirects=False)
                allowed = role=='manager' or (role=='accountant' and check not in ('models','preflight'))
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
    return dict(cases=checked,roles=5,session_scope='isolated')
