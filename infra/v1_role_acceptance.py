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


@synthetic_test
def run_transitions():
    """Additional monthly scenarios, always rolled back before HTTP and restore."""
    from datetime import timedelta
    from decimal import Decimal
    from unittest.mock import patch
    from centrochange_core.finance import incoming
    from centrochange_core.finance.incoming_acceptance import xml
    from centrochange_core.operations import lifecycle as visits, packages
    from centrochange_core.scheduling import availability, booking
    from centrochange_core.uat.demo import HistoricalClock

    samples, users = _fixture()
    reason = 'V1 prova mensile sintetica'
    types = ['Patient Appointment','CC Patient Package','CC Package Ledger','Purchase Invoice',
             'Payment Entry','GL Entry','Practitioner Availability','CC Audit Event','Email Queue']
    before = [frappe.db.count(dt) for dt in types]
    clock = frappe.flags.get('cc_test_clock')
    try:
        for i,(doc,_) in enumerate(samples):
            frappe.set_user('Administrator')
            center,hp = doc.cc_center,doc.practitioner
            template = frappe.get_doc(dict(doctype='CC Package Template',title=f'V1 SYNTH {i}',
                service_item=doc.cc_service_item,units=2,enabled=1)).insert()
            frappe.set_user(users['m'])
            grant = (template.name,doc.patient,[center],f'pkg-{i}',reason)
            package = packages.issue(*grant)['name']
            assert packages.issue(*grant)['name']==package
            # Native appointment status depends on today's date. Exercise moves on a future Monday.
            today = frappe.utils.getdate()
            monday = str(today+timedelta(days=21-today.weekday()))
            absence = (hp,center,monday,monday,'10:00','13:00',reason)
            away = availability.create_absence(*absence)['name']
            assert availability.create_absence(*absence)['name']==away
            args = (doc.patient,hp,center,doc.appointment_type,monday,'10:00')
            with patch('centrochange_core.scheduling.booking.datetime',HistoricalClock):
                try:
                    booking.book(*args,f'blocked-{i}',reason)
                except frappe.ValidationError as exc:
                    assert 'non è disponibile' in str(exc)
                else:
                    raise AssertionError('Absence ignored')
                availability.cancel_absence(away,reason)
                assert availability.cancel_absence(away,reason)['replay']
                frappe.set_user(users['s'])
                slot = booking.book(*args,f'pkg-book-{i}',reason,patient_package=package)['name']
                assert packages.balance(package,center)['reserved']==1
                frappe.flags.cc_test_clock = visits.start_utc(frappe.get_doc('Patient Appointment',slot))-timedelta(days=4)
                move = (slot,monday,'11:00',reason)
                assert not booking.reschedule(*move)['replay'] and booking.reschedule(*move)['replay']
                frappe.flags.cc_test_clock = visits.start_utc(frappe.get_doc('Patient Appointment',slot))-timedelta(hours=48)
                assert not visits.cancel(slot,reason)['late'] and visits.cancel(slot,reason)['replay']
                assert packages.balance(package,center)['available']==2
                replacement = booking.book(*args,f'pkg-new-{i}',reason,patient_package=package)['name']
                frappe.flags.cc_test_clock = visits.start_utc(frappe.get_doc('Patient Appointment',replacement))+timedelta(hours=1)
                visits.close(replacement,0,reason)
                assert visits.close(replacement,0,reason)['replay']
                visits.reopen(replacement,reason)
                assert visits.reopen(replacement,reason)['replay']
                visits.close(replacement,0,reason)
                assert packages.balance(package,center)==dict(remaining=1,reserved=0,available=1)
                frappe.flags.cc_test_clock = clock

            # Compare a real submitted synthetic payable against the published monthly statement.
            frappe.set_user('Administrator')
            statement = frappe.get_doc(compensation.STATEMENT,dict(practitioner=hp,center=center))
            assert statement.published_at and statement.supplier
            issuer = f'SYNTHETIC-DEMO-{i}'
            frappe.db.set_value('Supplier',statement.supplier,'tax_id',issuer)
            item = doc.cc_service_item
            frappe.db.set_value('Item',item,'is_purchase_item',1)
            expense = frappe.db.get_value('Account',dict(account_name='V1 SYNTH Collaborazioni'),'name')
            assert expense
            payload = xml(issuer,f'V1-PRO-{i}').replace('2026-10-05',PERIOD[1])
            frappe.set_user(users['m'])
            source = incoming.intake(center,payload,reason)['name']
            incoming.bind_supplier(source,statement.supplier,reason)
            invoice = incoming.draft(source,[item],expense,PERIOD[1],PERIOD[1],f'payable-{i}',reason)['name']
            args = (statement.name,invoice,reason)
            assert compensation.match_invoice(*args)['difference']==Decimal(100)-Decimal(str(statement.total))
            try:
                incoming.submit(invoice,reason)
            except (frappe.ValidationError,frappe.PermissionError):
                assert frappe.db.get_value('Purchase Invoice',invoice,'docstatus')==0
            else:
                raise AssertionError('Unconfirmed difference accepted')
            assert compensation.match_invoice(*args,1)['accepted']
            assert compensation.match_invoice(*args,1)['replay']
            incoming.submit(invoice,reason)
            paid = (invoice,40,PERIOD[1],f'partial-{i}',reason)
            entry = incoming.pay(*paid)['payment']
            assert incoming.pay(*paid)['payment']==entry
            assert frappe.db.get_value('Purchase Invoice',invoice,'outstanding_amount')==60
            for name in (entry,invoice):
                lines = frappe.get_all('GL Entry',filters={'voucher_no':name,'is_cancelled':0},fields=['debit','credit'])
                assert lines and sum(line.debit-line.credit for line in lines)==0
            frappe.set_user(users['ab'[i]])
            personal = compensation.summary(center)
            linked = next(s for s in personal['statements'] if s['name']==statement.name)
            assert linked['billed']==100 and linked['paid']==40 and len(linked['payments'])==1
            assert not personal['can_write'] and linked['file_available']
    finally:
        frappe.set_user('Administrator')
        frappe.flags.cc_test_clock = clock
        frappe.db.rollback()
    assert [frappe.db.count(dt) for dt in types]==before
    return dict(centers=2,grants=2,rebookings=2,reclosures=2,comparisons=2,partial_payments=2,rollback=True)


def run_live_permissions(*, management_only=False):
    """Only on the throwaway monthly Site. Check writes and revoke grants mid-session."""
    import base64
    import json
    from contextlib import ExitStack
    import requests
    from bs4 import BeautifulSoup

    logins = disposable_login_fixture()['users']
    samples, users = _fixture()
    frappe.db.rollback()
    reason = 'V1 verifica autorizzazioni sintetica'
    counts = Counter()
    origin = 'http://127.0.0.1:8000'
    clients = {}

    def call(key, method, data, allowed=True, write=False, kind='json'):
        path = '/api/method/centrochange_core.'+method
        if kind=='file':
            assert method.startswith('/private/files/')
            path = method
        response = clients[key].request('POST' if write else 'GET', origin+path, timeout=60,
            allow_redirects=False, **({'data':data} if write else {'params':data}))
        label = (key,method if kind!='file' else 'private attachment',response.status_code)
        if not allowed:
            assert response.status_code in (401,403), label
            assert not response.headers.get('X-Accel-Redirect'), label
            assert MARKER.encode() not in response.content and b'%PDF' not in response.content, label
            assert 'CSRFTokenError' not in response.text, label
            counts['write_denied' if write else 'read_denied'] += 1
            return
        assert response.status_code==200, label
        counts['write_ok' if write else 'read_ok'] += 1
        if kind=='pdf':
            assert response.content.startswith(b'%PDF')
            return response.content
        if kind=='file':
            assert response.headers.get('X-Accel-Redirect') or response.content.startswith(b'%PDF'), label
        elif kind=='csv':
            assert 'csv' in response.headers['Content-Type'] and response.content.strip(), label
            assert MARKER.encode() not in response.content
            return response.text
        else:
            assert response.content, label
            return response.json()['message']

    def operational(key,doc,active):
        center, patient = doc.cc_center,doc.patient
        window = dict(center=center,start=PERIOD[0],end=PERIOD[1])
        search = call(key,'operations.workspace.patient_search',dict(center=center))
        assert (patient in {p['name'] for p in search['patients']})==active
        rows = call(key,'operations.reporting.sessions',window)
        assert [x['name'] for x in rows['appointments']]==([doc.name] if active else [])
        assert rows['total']==int(active)
        assert call(key,'operations.reporting.summary',window)['total_appointments']==int(active)
        table = call(key,'operations.reporting.export_csv',window,kind='csv')
        assert len(table.splitlines())==int(active)+1 and (doc.patient_name in table)==active
        call(key,'operations.reporting.print_session',dict(appointment=doc.name),active)
        call(key,'operations.workspace.patient_history',dict(patient=patient,center=center),active)
        day = dict(center=center,date=str(doc.appointment_date))
        batch = call(key,'operations.lifecycle.get_day_closure_sessions',day)
        assert [row['name'] for row in batch['sessions']] == ([doc.name] if active else [])
        if not active:
            assert not batch['arrear_dates']
        replay = dict(appointment=doc.name, performed=doc.cc_performed, paid=doc.cc_paid)
        if active:
            replay['mode_of_payment'] = batch['sessions'][0]['mode_of_payment']
        result = call(key,'operations.lifecycle.close_day',
                      dict(day,sessions=json.dumps([replay]),reason=reason),active,True)
        if active:
            assert result['updated']==[dict(name=doc.name,replay=True)]
        if not active:
            call(key,'operations.notes.add_note',dict(patient=patient,center=center,content=MARKER,private=1),False,True)

    def financial(key,doc,bill,other,link,active):
        center=doc.cc_center
        window=dict(center=center,start=PERIOD[0],end=PERIOD[1])
        target=dict(doctype='Sales Invoice',name=bill.name)
        call(key,'finance.documents.detail',dict(target,center=center),active)
        files=call(key,'finance.attachments.list_for_document',target,active)
        if active:
            assert link in [f['file_url'] for f in files]
        call(key,link,{},active,kind='file')
        jobs=[('reporting.export_csv',window),('reporting.professional_export',dict(window,practitioner=doc.practitioner)),
              ('patient_reporting.patient_export',dict(window,patient=doc.patient))]
        jobs.extend(('exports.accounting',dict(window,register=k)) for k in ('sales','purchases','receivables','payments'))
        jobs.extend(('native_reports.export_csv',dict(window,report=k)) for k in ('general_ledger','trial_balance'))
        if key=='f':
            jobs.append(('exports.management',window))
        for method,args in jobs:
            content=call(key,'finance.'+method,args,active,kind='csv')
            if active:
                assert other.name not in content and other.cc_center not in content
            if active and args.get('register')=='sales':
                assert bill.name in content and other.name not in content
        call(key,'finance.bridge.capture',dict(appointment=doc.name,reason=reason),active and key=='f',True)

    def reject_truncated_pdf(bill, payload):
        from pathlib import Path
        filename = 'v1-broken-' + frappe.generate_hash(length=12) + '.pdf'
        folder = Path(frappe.get_site_path('private', 'files'))
        assert folder.is_dir() and not list(folder.glob(filename[:-4] + '*'))
        response = clients['m'].post(origin + '/api/method/centrochange_core.finance.attachments.attach',
            data=dict(doctype='Sales Invoice', name=bill.name, file_name=filename,
                      content_base64=base64.b64encode(payload[:18]).decode(), reason=reason),
            timeout=60, allow_redirects=False)
        assert response.status_code in (400, 417), response.status_code
        assert 'PDF non leggibile' in response.text
        frappe.db.rollback()
        assert not frappe.db.exists('File', {'file_name': filename})
        assert not list(folder.glob(filename[:-4] + '*'))
        counts['rejected_pdf'] += 1

    def management():
        """Use allowed requests unchanged with the six non-manager identities and Guest."""
        import secrets

        def restricted(method, args, *, replay=False, first_access=False):
            for key in users:
                if key != 'm':
                    call(key, method, args, False, True)
            saved = call('m', method, args, write=True)
            if first_access:
                assert saved['first_access_url'].startswith('/cc-first-access#')
            if replay:
                repeated = call('m', method, args, write=True)
                assert repeated['replay'] and repeated['name'] == saved['name'], method
                assert 'first_access_url' not in repeated
            return saved

        def version(doctype, name):
            frappe.db.rollback()
            return str(frappe.db.get_value(doctype, name, 'modified'))

        for i, (doc, _) in enumerate(samples):
            center = doc.cc_center
            tag = 'SYNTHETIC-' + secrets.token_hex(7)
            scope = dict(center=center, reason=reason)
            assert restricted('security.center_state.set_operational', dict(scope,active=1))['replay']
            assert restricted('finance.bridge.map_center',scope)['cost_center']
            profile = restricted('operations.profiles.practitioner_create',dict(scope,
                first_name='Prova', last_name=tag, email=tag.lower()+'@example.invalid',
                request_key=tag+'-profile', account_mode='new'), replay=True, first_access=True)
            hp = profile['name']
            restricted('operations.profiles.practitioner_regenerate_access', dict(scope,name=hp,
                expected_version=version('Healthcare Practitioner',hp), request_key=tag+'-rotate'),
                replay=True, first_access=True)
            patient = restricted('operations.workspace.create_patient', dict(scope,first_name=tag,
                last_name='Prova',sex='Female',uid=tag,practitioner=hp,request_key=tag+'-patient'),
                replay=True)['name']
            restricted('operations.profiles.patient_fiscal_payer_save',dict(scope,name=patient,
                expected_version=version('Patient',patient), payer_mode='self', request_key=tag+'-payer'),
                replay=True)
            current = call('m','operations.profiles.patient_detail',dict(center=center,name=patient))
            assert current['billing']['demo'] and current['billing']['address']
            restricted('operations.profiles.patient_billing_complete',dict(center=center,name=patient,
                expected_customer=current['fiscal_customer'], version=current['billing']['version'],
                request_key=tag+'-billing-data'),replay=True)
            filled = call('m','operations.profiles.patient_detail',dict(center=center,name=patient))['billing']
            assert not filled['address'] and not filled['code']
            restricted('operations.profiles.patient_save',dict(scope,name=patient,first_name=tag,
                last_name='Verifica',email='',expected_version=version('Patient',patient),
                request_key=tag+'-edit'),replay=True)
            # An unrelated practitioner cannot use the record or add a note.
            for key in 'abctf':
                call(key,'operations.profiles.patient_detail',dict(center=center,name=patient),False)
                call(key,'operations.notes.add_note',dict(center=center,patient=patient,content=tag),False,True)
            frappe.db.rollback()
            assert frappe.db.count('Patient',{'uid':tag})==1
            assert frappe.db.get_value('Patient',patient,'last_name')=='Verifica'
            assert frappe.db.count('CC Audit Event',{'event_type':'PATIENT_INTAKE_CREATED',
                                                    'reference_name':patient})==1
            assert not frappe.db.exists('CC Organizational Note',{'content':tag})
            assert not frappe.db.count('Email Queue')
            # Director accounts already exist. Only check denials here. Their
            # positive creation was exercised by the initial isolated setup.
            for key in users:
                if key!='m':
                    call(key,'operations.directors.provision',dict(scope,route=('Marco','Francesca')[i],
                        email=tag.lower()+'-dir@example.invalid',request_key=tag+'-dir'),False,True)
        return dict(counts)

    with ExitStack() as stack:
        for key in users:
            client=clients[key]=stack.enter_context(requests.Session())
            client.trust_env=False
            client.headers.update({'Host':frappe.local.site,'X-Frappe-Site-Name':frappe.local.site})
            if key=='guest':
                continue
            res=client.post(origin+'/api/method/login',data=logins[key],timeout=30,allow_redirects=False)
            assert res.status_code==200 and res.json()['message']=='Logged In'
            html=client.get(origin+'/premium',timeout=30,allow_redirects=False)
            token=BeautifulSoup(html.text,'html.parser').select_one('meta[name=csrf-token]')
            assert token and token['content']
            client.headers['X-Frappe-CSRF-Token']=token['content']
        if management_only:
            return management()
        for i,(doc,bill) in enumerate(samples):
            owner='ab'[i]
            alternate = frappe.db.get_value('Sales Invoice',{'cc_center':doc.cc_center,
                                            'customer':['!=',bill.customer]},'customer')
            assert alternate
            mapping = dict(patient=doc.patient,center=doc.cc_center,reason=reason)
            for key in ('m','s','f'):
                original = call(key,'finance.bridge.map_patient',mapping,write=True)
                assert original == dict(customer=bill.customer,replay=True)
                changed = dict(mapping,customer=alternate)
                call(key,'finance.bridge.map_patient',changed,False,True)
                call(key,'finance.bridge._seed_patient',changed,False,True)
            frappe.db.rollback()
            assert frappe.db.get_value('Patient',doc.patient,'customer') == bill.customer
            summary=dict(center=doc.cc_center,start=PERIOD[0],end=PERIOD[1],practitioner=doc.practitioner)
            for key in users:
                report=call(key,'finance.report_dashboard.professional_export',summary,key=='m',kind='csv')
                if key=='m':
                    assert doc.patient_name in report
                if key not in ('m','s',owner):
                    day=dict(center=doc.cc_center,date=str(doc.appointment_date),
                             sessions=json.dumps([dict(appointment=doc.name,performed=1,paid=0)]))
                    call(key,'operations.lifecycle.close_day',day,False,True)
            identity=dict(patient=doc.patient,center=doc.cc_center)
            assignment=dict(identity,practitioner=doc.practitioner,active=1,reason=reason)
            for key in users:
                call(key,'security.lifecycle.set_assignment',assignment,key in ('m','s'),True)
                call(key,'security.lifecycle.set_membership',dict(user=users['t'],center=doc.cc_center,
                     active=1,reason=reason),key=='m',True)
                call(key,'operations.notes.add_note',dict(identity,content=MARKER,private=1),key==owner,True)
                call(key,'operations.notes.add_note',dict(identity,content='V1 prova organizzativa',private=0),
                     key in ('m','s',owner),True)
                capture=call(key,'finance.bridge.capture',dict(appointment=doc.name,reason=reason),key in ('m','s','f'),True)
                if capture:
                    assert capture['replay']
            operational(owner,doc,True)
            try:
                call('m','security.lifecycle.set_assignment',dict(assignment,active=0),write=True)
                operational(owner,doc,False)
            finally:
                call('m','security.lifecycle.set_assignment',assignment,write=True)
            operational(owner,doc,True)
            name=f'v1-demo-{i}.pdf'
            payload=call('m','finance.documents.pdf',dict(center=doc.cc_center,doctype='Sales Invoice',
                         name=bill.name),kind='pdf')
            reject_truncated_pdf(bill, payload)
            saved=call('m','finance.attachments.attach',dict(doctype='Sales Invoice',name=bill.name,file_name=name,
                       content_base64=base64.b64encode(payload).decode(),reason=reason),write=True)
            assert saved['private']
            for key in ('f','t'):
                scope=dict(center=doc.cc_center,user=users[key],reason=reason)
                args=(key,doc,bill,samples[1-i][1],saved['file_url'])
                financial(*args,True)
                try:
                    call('m','security.lifecycle.set_membership',dict(scope,active=0),write=True)
                    financial(*args,False)
                    call(key,'finance.reporting.bootstrap',dict(center=samples[1-i][0].cc_center))
                finally:
                    call('m','security.lifecycle.set_membership',dict(scope,active=1),write=True)
                financial(*args,True)
    frappe.db.rollback()
    _fixture()
    return dict(counts)


def run_post_guards():
    """Cover every explicit, non-public POST in this package on the disposable Site."""
    import ast
    from pathlib import Path
    import requests
    import centrochange_core

    base = Path(centrochange_core.__file__).parent
    commands = set()
    for path in base.rglob('*.py'):
        for fn in ast.parse(path.read_text(encoding='utf-8')).body:
            if not isinstance(fn, ast.FunctionDef):
                continue
            for decorator in fn.decorator_list:
                if not isinstance(decorator, ast.Call) or ast.unparse(decorator.func) != 'frappe.whitelist':
                    continue
                args = {kw.arg: ast.literal_eval(kw.value) for kw in decorator.keywords}
                if args.get('methods') == ['POST'] and not args.get('allow_guest'):
                    commands.add('.'.join((*path.relative_to(base).with_suffix('').parts, fn.name)))
    assert len(commands) >= 98 and 'security.lifecycle.set_membership' in commands
    credentials = disposable_login_fixture()['users']
    samples, _ = _fixture()
    frappe.db.rollback()
    origin = 'http://127.0.0.1:8000/api/method/'
    def rejected(response, method):
        assert response.status_code in (400,403) and response.json().get('exc_type') == 'CSRFTokenError', (
            'CSRF', method, response.status_code)

    def login(client, role):
        client.trust_env = False
        client.headers.update({'Host': frappe.local.site, 'X-Frappe-Site-Name': frappe.local.site})
        result = client.post(origin+'login', data=credentials[role], timeout=30, allow_redirects=False)
        assert result.status_code == 200 and result.json()['message'] == 'Logged In'

    # Each attempt is the first request after a fresh login. Use a valid note
    # payload, then verify both the protected write and its audit did not occur.
    note = 'V1 first post ' + frappe.generate_hash(length=16)
    event = {'event_type': 'ORGANIZATIONAL_NOTE_CREATED'}
    previous = frappe.db.count('CC Audit Event',event)
    for role in credentials:
        for i, (doc, _) in enumerate(samples):
            with requests.Session() as client:
                login(client, role)
                response = client.post(origin+'centrochange_core.operations.notes.add_note',
                    data=dict(patient=doc.patient, center=doc.cc_center, content=note, private=0),
                    headers={'X-Frappe-CSRF-Token':'v1-invalid'} if i else {},
                    timeout=30, allow_redirects=False)
                rejected(response, 'notes.add_note')
    frappe.db.rollback()
    assert not frappe.db.exists('CC Organizational Note', {'content': note})
    assert frappe.db.count('CC Audit Event',event) == previous
    with requests.Session() as guest, requests.Session() as signed:
        for client in (guest, signed):
            client.trust_env = False
            client.headers.update({'Host': frappe.local.site, 'X-Frappe-Site-Name': frappe.local.site})
        login(signed, 'm')
        for method in sorted(commands):
            url = origin+'centrochange_core.'+method
            rejected(signed.post(url, timeout=30, allow_redirects=False), method)
        page = signed.get('http://127.0.0.1:8000/premium', timeout=30, allow_redirects=False)
        assert page.status_code == 200 and 'csrf-token' in page.text
        for method in sorted(commands):
            url = origin+'centrochange_core.'+method
            response = guest.post(url, timeout=30, allow_redirects=False)
            assert response.status_code in (401,403) and 'CSRFTokenError' not in response.text, (
                'Guest', method, response.status_code)
            denied = signed.post(url, headers={'X-Frappe-CSRF-Token':'v1-invalid'}, timeout=30,
                                 allow_redirects=False)
            rejected(denied, method)
    return dict(guest=len(commands), csrf=len(commands), before_page=len(commands),
                first_action=len(credentials)*len(samples))


def run_management_http():
    return run_live_permissions(management_only=True)


@synthetic_test
def run_regressions():
    """Run the composed checks with the monthly accounts, without fixed UAT logins."""
    from centrochange_core.operations import confirmation_acceptance, integration_acceptance
    from centrochange_core.security import audit_view_acceptance

    _, users = _fixture()
    tag = users['m'].removesuffix('-m@example.invalid')
    frappe.conf.allow_tests = 1
    frappe.conf.cc_fiscal_simulation_test = 1
    counts = {}
    for module, args in ((integration_acceptance, ()), (audit_view_acceptance, ()),
                         (confirmation_acceptance, (tag,))):
        result = module.run(*args)
        assert result['status'] == 'PASS' and not frappe.db.count('Email Queue')
        counts[module.__name__] = len(result['checks'])
    return counts


@synthetic_test
def invoice_registers():
    """A November invoice stays in November after payment. Dates and sums span both offices."""
    from io import BytesIO
    from openpyxl import load_workbook
    from centrochange_core.finance import incoming
    sample, users = _fixture()
    center = sample[1][0].cc_center
    filters = dict(company_view=1, from_date=PERIOD[0], to_date=PERIOD[1])
    try:
        for actor in ('m', 's', 'f', 't'):
            frappe.set_user(users[actor])
            page = reporting.records(center, 'Sales Invoice', limit=3, **filters)
            assert len(page['rows']) == 3 and page['has_more']
            info = page['summary']
            assert info['count'] == info['matches'] == info['printable'] == 23
            assert info['total'] == 1012 and info['due'] == 544 and info['settled'] == 468
            for state, count, due in [('open', 8, 352), ('partial', 8, 192), ('paid', 7, 0), ('due', 16, 544)]:
                partial = reporting.records(center, 'Sales Invoice', settlement=state, **filters)
                assert len(partial['rows']) == count and partial['summary']['due'] == due
            for first, last in [('2026-10-01','2026-10-31'), ('2026-12-01','2026-12-31')]:
                assert not reporting.records(center,'Sales Invoice',from_date=first,to_date=last,company_view=1)['rows']
            for appointment, bill in sample:
                filtered = reporting.records(center,'Sales Invoice',search=bill.name, **filters)
                assert filtered['rows'][0].cc_center == appointment.cc_center
                if actor!='t':
                    patient = frappe.db.get_value('Patient',appointment.patient,'patient_name')
                    matching = reporting.records(center,'Sales Invoice',search=patient,**filters)
                    assert bill.name in [r.name for r in matching['rows']]
                detail = documents.detail(appointment.cc_center, 'Sales Invoice', bill.name, include_history=1)
                assert len(detail['sessions']) == 1
                assert sum(r['amount'] for r in detail['payments']) == 44-bill.outstanding_amount
            suppliers = incoming.workspace(center, settlement='partial', **filters)
            assert suppliers['summary']['count'] == 1 and suppliers['summary']['due'] == 60
            assert suppliers['rows'][0].native.grand_total == 100
            assert not incoming.workspace(center, undated=1, **filters)['rows']
        frappe.set_user(users['m'])
        for sales in (True,False):
            if sales:
                reporting.records(center,'Sales Invoice',settlement='partial',download='xlsx',**filters)
            else:
                incoming.workspace(center,download='xlsx',**filters)
            book = load_workbook(BytesIO(frappe.response.filecontent), read_only=True)
            lines = list(book.active.values)[1:]
            assert len(lines) == (8 if sales else 1)
            assert sum(r[4] for r in lines) == (192 if sales else 60)
            book.close()
        reporting.records(center, 'Sales Invoice', settlement='paid', download='pdf', **filters)
        assert frappe.response.filecontent.startswith(b'%PDF')
        denied = 0
        for actor in ('a', 'guest'):
            frappe.set_user(users[actor])
            for call in (lambda: reporting.records(center,'Sales Invoice',**filters),
                         lambda: reporting.records(center,'Sales Invoice',download='pdf',**filters),
                         lambda: reporting.records(center,'Sales Invoice',download='xlsx',**filters),
                         lambda: incoming.workspace(center,download='xlsx',**filters),
                         lambda: documents.detail(center,'Sales Invoice',sample[1][1].name,include_history=1)):
                try:
                    call()
                except frappe.PermissionError:
                    denied += 1
                else:
                    raise AssertionError('Restricted document visible')
        return dict(roles=4,denied=denied,invoices=23,excel=2,pdf=1)
    finally:
        frappe.set_user('Administrator')
        frappe.db.rollback()
