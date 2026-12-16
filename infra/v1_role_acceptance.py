"""Synthetic monthly Site only. Exercise native server permissions and rollback all changes."""
from collections import Counter

import frappe
from centrochange_core import service_settings
from centrochange_core.finance import (attachments, bridge, compensation, documents, economics, exports,
    guards, native_reports, operational_receipts, patient_reporting, payments, reporting)
from centrochange_core.operations import (booking_confirmation, mail_templates, notes, profiles,
    reporting as activity, workspace)
from centrochange_core.security import audit_view, lifecycle
from centrochange_core.security.dev_acceptance import synthetic_test

PERIOD = ('2026-11-01', '2026-11-30')
MARKER = 'V1 PRIVATE SYNTHETIC CONTENT'


def _fixture():
    guards.require_synthetic()
    if (frappe.session.user != 'Administrator' or frappe.conf.get('mute_emails') != 1
            or frappe.db.count('Email Account') or frappe.conf.get('cc_email_booking_confirmation_enabled')
            or frappe.db.count('Branch') != 2 or frappe.db.count('Patient Appointment') != 25
            or frappe.db.count('Sales Invoice') != 23 or frappe.db.count('Email Queue')):
        raise RuntimeError('Isolated synthetic monthly fixture required')
    sample = []
    for i in (0, 1):
        patient = frappe.db.get_value('Patient', {'uid': f'V1-SYNTH-{i}'}, 'name')
        assert patient
        doc = frappe.get_doc('Patient Appointment', {'patient': patient})
        customer = frappe.db.get_value('Patient',patient,'customer')
        bill = frappe.get_doc('Sales Invoice',{'customer':customer,'docstatus':1})
        assert bill.cc_center == doc.cc_center and bill.cc_fiscal_profile == 'SYNTHETIC_UNVERIFIED'
        sample.append((doc, bill))
    assert sample[0][0].cc_center != sample[1][0].cc_center
    tag = sample[0][0].cc_center.removesuffix(' A').lower()
    assert tag.startswith('cc-http-')
    users = {key:f'{tag}-{key}@example.invalid' for key in 'msftabc'}
    assert all(frappe.db.exists('User', {'name':u, 'enabled':1}) for u in users.values())
    users['guest'] = 'Guest'
    return sample, users


def _check(counts, label, permitted, call, *, private=False, csv=False):
    frappe.local.response.pop('filecontent',None)
    try:
        result = call()
    except frappe.PermissionError as exc:
        if permitted:
            raise AssertionError((label,'unexpected denial')) from exc
        assert not frappe.local.response.get('filecontent'), label
        counts['denied'] += 1
        return
    assert permitted, (label, 'unexpected permission')
    body = frappe.local.response.get('filecontent') if csv else result
    if csv:
        assert body and len(body.splitlines()) >= 1, label
    assert (MARKER in str(body)) == private, (label,'confidentiality')
    counts['allowed'] += 1
    return result


def _assignment_views(doc, visible):
    """The monthly professional has exactly one assigned appointment in this center."""
    window = (doc.cc_center, *PERIOD)
    found = workspace.patient_search(doc.cc_center)
    assert (doc.patient in {p['name'] for p in found['patients']}) == visible
    sessions = activity.sessions(*window)
    assert sessions['total'] == int(visible)
    assert [row.name for row in sessions['appointments']] == ([doc.name] if visible else [])
    frappe.local.response.pop('filecontent', None)
    activity.export_csv(*window)
    lines = frappe.local.response.pop('filecontent').splitlines()
    assert len(lines) == 1 + int(visible)
    assert (doc.patient_name in '\n'.join(lines[1:])) == visible


def _matrix(sample, users, counts):
    for i,(doc,bill) in enumerate(sample):
        center, patient, hp = doc.cc_center, doc.patient, doc.practitioner
        window = (center, *PERIOD)
        owner = 'ab'[i]
        frappe.set_user(users[owner])
        note = notes.add_note(patient, center, MARKER, 1)['name']
        for key, user in users.items():
            frappe.set_user(user)
            manager = key == 'm'
            own = key == owner
            clinical = key in ('m','s') or own
            operational = key in ('m','s','a','b') or (key=='c' and i==0)
            financial = key in ('m','s','f','t')
            writer = key in ('m','s','f')

            def check(name, allowed, fn, **flags):
                return _check(counts,(i,key,name),allowed,fn,**flags)

            for fn in (service_settings.settings, mail_templates.catalog):
                check(fn.__name__,manager,fn)
            check('template preview',manager,lambda:mail_templates.preview('reset',mail_templates.MODELS['reset'][1]))
            check('template history',manager,lambda:mail_templates.history('reset'))
            check('access',manager,lambda:workspace.management_context(center))
            check('audit',manager,lambda:audit_view.events(*PERIOD))
            check('confirmations',manager,lambda:booking_confirmation.records(center))
            check('TS history',manager,lambda:profiles.patient_ts_history(center,patient))
            check('fiscal',manager,lambda:documents.readiness(center,bill.name))
            check('operational',operational,lambda:workspace.bootstrap(center))
            search = check('search',operational,lambda:workspace.patient_search(center))
            if operational:
                assert (patient in {p['name'] for p in search['patients']}) == clinical
            check('patient',clinical,lambda:profiles.patient_detail(center,patient))
            result = check('history',clinical,lambda:workspace.patient_history(patient,center,1,1),private=own)
            if clinical:
                assert result['total_appointments']==1 and result['appointments'][0]['name']==doc.name
            check('appointment',clinical,lambda:workspace.appointment_events(doc.name))
            check('private note',own,lambda:frappe.get_doc('CC Private Note',note).check_permission('read'))
            check('print',clinical,lambda:activity.print_session(doc.name))
            check('agenda',operational,lambda:workspace.agenda(*window))
            check('activity',operational,lambda:activity.summary(*window))
            check('sessions',operational,lambda:activity.sessions(*window))
            check('activity csv',operational,lambda:activity.export_csv(*window),csv=True)
            check('dashboard',key in ('m','s'),lambda:activity.dashboard(*window))
            check('finance',financial,lambda:reporting.bootstrap(center))
            check('private write',own,lambda:notes.add_note(patient,center,MARKER,1,corrects=note))
            check('organizational write',clinical,lambda:notes.add_note(patient,center,'Prova sintetica'))
            for attempt in range(2):
                captured = check('economic source',writer,lambda:bridge.capture(doc.name,'Verifica fonte sintetica'))
                if writer:
                    if attempt:
                        assert captured['replay'] and previous == captured['name']
                    previous = captured['name']
                    source = frappe.get_doc('CC Economic Source Link',previous)
                    assert source.appointment == doc.name and source.patient == patient
                    assert source.customer == bill.customer
                    assert source.center == center and source.practitioner == hp and source.price == bill.grand_total
            check('posting',writer,lambda:guards.require_finance(center,True))
            check('invoice',financial,lambda:frappe.get_doc('Sales Invoice',bill.name).check_permission('read'))
            args = (center,'Sales Invoice',bill.name)
            check('detail',financial,lambda:documents.detail(*args))
            check('preview',financial,lambda:documents.preview(*args))
            check('files',financial,lambda:attachments.list_for_document(*args[1:]))
            check('receipts',financial,lambda:operational_receipts.history(patient,center))
            check('payments',financial,lambda:payments.records(*window))
            check('sales',financial,lambda:reporting.records(center,'Sales Invoice'))
            check('purchases',financial,lambda:reporting.records(center,'Purchase Invoice'))
            check('patient report',financial,lambda:patient_reporting.patient_view(*window,patient=patient))
            check('patient csv',financial,lambda:patient_reporting.patient_export(*window,patient=patient),csv=True)
            check('practitioner',financial,lambda:reporting.professional_view(*window,hp))
            check('practitioner csv',financial,lambda:reporting.professional_export(*window,hp),csv=True)
            check('summary',financial,lambda:reporting.summary(*window))
            check('summary csv',financial,lambda:reporting.export_csv(*window),csv=True)
            for register in ('sales','purchases','receivables','payments'):
                check(register+' csv',financial,lambda:exports.accounting(*window,register),csv=True)
            for report in ('general_ledger','trial_balance'):
                check(report,financial,lambda:native_reports.export_csv(center,report,*PERIOD),csv=True)
            check('management',writer,lambda:economics.dashboard(*window))
            check('management csv',writer,lambda:exports.management(*window),csv=True)
            check('compensation',writer or own,lambda:compensation.summary(center,hp,*PERIOD))
        frappe.set_user(users[owner])
        _assignment_views(doc, True)
        frappe.set_user(users['m'])
        lifecycle.set_assignment(patient,center,hp,0,'Verifica revoca sintetica')
        frappe.set_user(users[owner])
        _assignment_views(doc, False)
        _check(counts,'history after revocation',False,lambda:workspace.patient_history(patient,center))
        _check(counts,'note after revocation',False,lambda:frappe.get_doc('CC Private Note',note).check_permission('read'))
        frappe.set_user('Administrator')
        frappe.db.rollback()


@synthetic_test
def run():
    sample, users = _fixture()
    counts = Counter()
    before = frappe.db.count('CC Private Note')
    try:
        _matrix(sample,users,counts)
    finally:
        frappe.set_user('Administrator')
        frappe.db.rollback()
    assert frappe.db.count('CC Private Note') == before and not frappe.db.count('Email Queue')
    for doc,_ in sample:
        assert frappe.db.exists('CC Patient Assignment',dict(patient=doc.patient,practitioner=doc.practitioner,
                                                               center=doc.cc_center,active=1))
    return dict(counts,centers=2,profiles=len(users),rollback=True)


def disposable_login_fixture():
    """Private pipe to v1_month_browser only. Never log the return value or persist it."""
    import secrets
    from frappe.utils.password import update_password

    if frappe.local.site != 'centrochange.local' or frappe.conf.get('cc_v1_disposable_http') != 1:
        raise RuntimeError('Explicit disposable monthly Site required')
    sample, users = _fixture()
    accounts = {}
    for key,user in users.items():
        if key == 'guest':
            continue
        pwd = secrets.token_urlsafe(27)
        update_password(user,pwd)
        accounts[key] = dict(usr=user,pwd=pwd)
    frappe.db.commit()
    return dict(users=accounts,center=sample[0][0].cc_center,bill=sample[0][1].name,
                otherBill=sample[1][1].name)


def run_http():
    """Loopback reads on the same role matrix, with native session checks."""
    import requests

    logins = disposable_login_fixture()['users']
    sample, users = _fixture()
    counts = Counter()
    # Committed only on the disposable Site so the separate HTTP worker sees the markers.
    try:
        for i,(doc,_) in enumerate(sample):
            frappe.set_user(users['ab'[i]])
            marker = f'{MARKER}-{i}'
            if not frappe.db.exists('CC Private Note',dict(patient=doc.patient,content=marker)):
                notes.add_note(doc.patient,doc.cc_center,marker,1)
        frappe.db.commit()
    finally:
        frappe.set_user('Administrator')
        frappe.db.rollback()
    origin = 'http://127.0.0.1:8000/api/method/'
    for key in users:
        with requests.Session() as session:
            session.trust_env = False
            session.headers.update({'Host':frappe.local.site,'X-Frappe-Site-Name':frappe.local.site})
            if key != 'guest':
                response = session.post(origin+'login',data=logins[key],timeout=30,allow_redirects=False)
                assert response.status_code == 200 and response.json()['message']=='Logged In'
            for i,(doc,bill) in enumerate(sample):
                center = doc.cc_center
                window = dict(center=center,start=PERIOD[0],end=PERIOD[1])
                target = dict(center=center,name=bill.name,doctype=bill.doctype)
                own = key == 'ab'[i]
                clinical = key in ('m','s') or own
                finance = key in ('m','s','f','t')
                management = key in ('m','s','f')
                def read(method,params,allowed,kind='json'):
                    result = session.get(origin+'centrochange_core.'+method,params=params,
                                         timeout=45,allow_redirects=False)
                    label = (key,i,method,result.status_code)
                    if not allowed:
                        assert result.status_code in (401,403), label
                        assert not result.headers.get('X-Accel-Redirect'), label
                        assert MARKER.encode() not in result.content, label
                        counts['denied'] += 1
                        return
                    assert result.status_code == 200 and result.content, label
                    visible = own and method == 'operations.workspace.patient_history'
                    assert (MARKER.encode() in result.content) == visible, label
                    if visible:
                        assert f'{MARKER}-{i}'.encode() in result.content, label
                        assert f'{MARKER}-{1-i}'.encode() not in result.content, label
                    counts['allowed'] += 1
                    if kind=='csv':
                        assert 'csv' in result.headers['Content-Type'] and result.content.strip(), label
                        return result.text
                    if kind=='pdf':
                        assert result.content.startswith(b'%PDF'), label
                        return
                    return result.json()['message']

                read('operations.mail_templates.catalog',{},key=='m')
                read('finance.documents.readiness',dict(center=center,name=bill.name),key=='m')
                read('operations.profiles.patient_detail',dict(center=center,name=doc.patient),clinical)
                history = read('operations.workspace.patient_history',dict(center=center,patient=doc.patient),clinical)
                if clinical:
                    assert history['total_appointments']==1 and history['appointments'][0]['name']==doc.name
                read('operations.workspace.appointment_events',dict(appointment=doc.name),clinical)
                read('finance.documents.detail',target,finance)
                read('finance.documents.preview',target,finance)
                read('finance.documents.pdf',target,finance,'pdf')
                read('finance.attachments.list_for_document',dict(doctype=bill.doctype,name=bill.name),finance)
                read('finance.compensation.summary',dict(window,practitioner=doc.practitioner),management or own)
                read('finance.reporting.export_csv',window,finance,'csv')
                read('finance.reporting.professional_export',dict(window,practitioner=doc.practitioner),finance,'csv')
                read('finance.patient_reporting.patient_export',dict(window,patient=doc.patient),finance,'csv')
                read('finance.exports.management',window,management,'csv')
                for register in ('sales','purchases','receivables','payments'):
                    text = read('finance.exports.accounting',dict(window,register=register),finance,'csv')
                    if finance and register=='sales':
                        assert bill.name in text and sample[1-i][1].name not in text
                for report in ('general_ledger','trial_balance'):
                    read('finance.native_reports.export_csv',dict(window,report=report),finance,'csv')
    frappe.db.rollback()
    assert not frappe.db.count('Email Queue')
    return dict(counts,centers=2,profiles=len(users))
