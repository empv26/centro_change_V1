"""CC-V1-READY tests for the disposable, internally networked monthly Site only."""
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import frappe
from centrochange_core.security.dev_acceptance import synthetic_test


def parallel_logins(fixture):
    """Use only the one-time synthetic identities created for the monthly browser."""
    import requests

    if (frappe.local.site != 'centrochange.local' or frappe.conf.get('cc_v1_disposable_http') != 1
            or frappe.conf.get('cc_synthetic_dev') != 1 or frappe.session.user != 'Administrator'):
        raise RuntimeError('Disposable monthly Site required')
    users = fixture()['users']
    sync = Barrier(2)

    def login(key):
        with requests.Session() as client:
            client.trust_env = False
            client.headers.update({'Host':'centrochange.local','X-Frappe-Site-Name':'centrochange.local'})
            url = 'http://127.0.0.1:8000/api/method/'
            sync.wait(timeout=15)
            response = client.post(url+'login', data=users[key], timeout=30)
            if response.status_code != 200:
                return response.status_code
            assert response.json()['message'] == 'Logged In'
            assert client.get(url+'frappe.auth.get_logged_user', timeout=30).json()['message'] == users[key]['usr']
            return 200

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = [list(pool.map(login, keys)) for keys in ('mm','mm','mm','ms','ms','ms')]
    assert results == [[200,200]] * 6, results
    return {'same_account_pairs':3, 'distinct_account_pairs':3}


def mail_workday(fixture):
    from datetime import timedelta
    from unittest.mock import patch
    from centrochange_core.operations import automation, lifecycle, mail_events, mail_templates, profiles
    from centrochange_core.scheduling import booking
    from centrochange_core.uat.demo import HistoricalClock

    samples, users = fixture()
    doc, invoice = samples[0]
    center = doc.cc_center
    why = 'Prova operativa senza invio'
    original = frappe.db.count('Communication')
    assert mail_events.enabled()
    previous = frappe.in_test
    clock = frappe.flags.get('cc_test_clock')
    denied = 0

    def reject(call):
        nonlocal denied
        try:
            call()
        except (frappe.PermissionError, frappe.ValidationError):
            denied += 1
        else:
            raise AssertionError('Expected rejection')

    try:
        frappe.in_test = True
        frappe.set_user(users['m'])
        with patch.dict(frappe.conf, mute_emails=0):
            assert all(not row['can_simulate'] and not row.get('trigger') for row in mail_templates.catalog())
            reject(lambda: mail_templates.simulate('reminder', ''))
        assert not mail_templates.simulate('reminder', '')['replay']
        assert mail_templates.simulate('reminder', '')['replay']
        assert len(mail_templates.history('reminder')) == 1
        current = mail_events.hours()
        assert mail_events.DEFAULT_HOURS == '24'
        assert mail_events.configure_reminder('72', current) == '72'
        assert mail_events.configure_reminder('72', current) == '72'
        reject(lambda: mail_events.configure_reminder('24','48'))
        reject(lambda: mail_events.configure_reminder('12','72'))
        assert mail_events.configure_reminder('24','72') == '24'
        for key in ('s','a','t','guest'):
            frappe.set_user(users[key])
            reject(lambda: mail_events.configure_reminder('0','24'))
            if key != 's':
                reject(lambda: mail_events.invoice(center,invoice.name))
        frappe.set_user(users['s'])
        reject(lambda: mail_events.invoice(samples[1][0].cc_center, invoice.name))
        with patch.dict(frappe.conf, mute_emails=0):
            reject(lambda: mail_events.invoice(center, invoice.name))
        assert not mail_events.invoice(center, invoice.name)['replay']
        assert mail_events.invoice(center, invoice.name)['replay']
        frappe.db.set_value('Patient', doc.patient, 'email', 'test@example.invalid')
        today = frappe.utils.getdate()
        day = today + timedelta(days=14-today.weekday())
        with patch.object(booking,'datetime',HistoricalClock):
            slot = booking.book(doc.patient,doc.practitioner,center,doc.appointment_type,
                                str(day),'10:00:00','ready-day-slot',why)['name']
            args = (slot, str(day),'11:00:00',why)
            assert not booking.reschedule(*args)['replay']
            assert booking.reschedule(*args)['replay']
        visit = frappe.get_doc('Patient Appointment',slot)
        start = lifecycle.start_utc(visit)
        assert not mail_events.reminders(start-timedelta(hours=24,seconds=1))
        assert not mail_events.reminders(start)
        frappe.flags.cc_test_clock = start-timedelta(hours=24)
        automation.catch_up()
        automation.catch_up()
        frappe.set_user(users['s'])
        assert not lifecycle.cancel(slot,why)['replay']
        assert lifecycle.cancel(slot,why)['replay']
        assert not mail_events.reminders(start-timedelta(hours=12))
        frappe.set_user(users['m'])
        args = (center, 'Prova', 'Accesso', 'ready-login@example.invalid', 'ready-account', why)
        account = profiles.practitioner_create(*args)
        assert profiles.practitioner_create(*args)['replay']
        person = frappe.get_doc('Healthcare Practitioner',account['name'])
        keys = (center,person.name,str(person.modified),'ready-reset',why)
        reset = profiles.practitioner_regenerate_access(*keys)
        assert profiles.practitioner_regenerate_access(*keys)['replay']
        assert reset['first_access_url'] != account['first_access_url']
        models = mail_templates.catalog()
        assert len([r for r in models if r.get('last_simulation')]) == 6
        for model in models:
            if model.get('trigger'):
                row = frappe.get_all('Communication', filters={'subject':'Simulazione · '+model['title']},
                                     fields=['content','recipients'], order_by='creation desc', limit=1)[0]
                assert row.recipients == 'test@example.invalid'
                assert 'key=' not in row.content and '[[' not in row.content
                if model['kind'] in ('change','cancel','reminder'):
                    assert day.strftime('%d/%m/%Y') in row.content and '11:00' in row.content
        assert frappe.db.count('Communication') == original + 7
        assert not frappe.db.count('Email Queue')
    finally:
        frappe.set_user('Administrator')
        frappe.in_test = previous
        frappe.flags.cc_test_clock = clock
        frappe.db.rollback()
    assert frappe.db.count('Communication') == original and mail_events.hours() == current
    return dict(events=6, default_preview=1, denials=denied, external=0, rollback=True)


@synthetic_test
def monthly_pdf(fixture):
    """Measure an ordinary month and the renderer ceiling, without issuing extra invoices."""
    from io import BytesIO
    from time import monotonic
    from pypdf import PdfReader
    from centrochange_core.finance import invoice_register, reporting

    samples, users = fixture()
    center = samples[0][0].cc_center
    result = {}
    try:
        frappe.set_user(users['s'])
        args = dict(company_view=1, from_date='2026-11-01', to_date='2026-11-30')
        rows = reporting.records(center,'Sales Invoice',limit=40,**args)['rows']
        assert len(rows) == 23
        for size in (23,150):
            start = monotonic()
            if size == 23:
                reporting.records(center,'Sales Invoice',download='pdf',**args)
            else:
                invoice_register._pdf((rows * 7)[:size])
            elapsed = monotonic() - start
            content = frappe.response.filecontent
            assert len(PdfReader(BytesIO(content)).pages) == size
            result[size] = dict(seconds=round(elapsed,2), bytes=len(content))
        try:
            invoice_register._pdf((rows * 7)[:151])
        except frappe.ValidationError:
            result['limit'] = True
        else:
            raise AssertionError('Limit ignored')
        return result
    finally:
        frappe.set_user('Administrator')
        frappe.db.rollback()


@synthetic_test
def finance_day(fixture):
    """From secretariat booking to payment, corrections and period reporting, rolled back."""
    from datetime import timedelta
    from unittest.mock import patch
    from centrochange_core.finance import patient_billing, receivables, reporting
    from centrochange_core.operations import lifecycle
    from centrochange_core.scheduling import booking
    from centrochange_core.uat.demo import HistoricalClock

    samples, users = fixture()
    doc = samples[0][0]
    center = doc.cc_center
    why = 'Prova amministrativa senza invio'
    clock = frappe.flags.get('cc_test_clock')
    mode = frappe.db.get_single_value('CC Finance Settings','receipt_mode')
    day = '2026-12-15'
    visits = []

    def act(action, rows, key, amount=None):
        data = dict(patient=doc.patient, center=center, action=action, appointments=rows,
                    request_key='ready-'+key, reason=why, posting_date=day)
        if action != 'invoice':
            data.update(mode_of_payment=mode)
        if amount is not None:
            data.update(allocations=[dict(appointment=rows[0], amount=amount)])
        result = patient_billing.process(**data)
        assert not result['replay'] and patient_billing.process(**data)['replay']
        return result

    def due(number):
        return frappe.db.get_value('Sales Invoice',number,'outstanding_amount')

    try:
        for i, date in enumerate(('2026-10-05','2026-10-12','2026-12-07','2026-12-14')):
            frappe.set_user(users['s'])
            with patch.object(booking,'datetime',HistoricalClock):
                name = booking.book(doc.patient, doc.practitioner, center, doc.appointment_type,
                                    date,'10:00:00','ready-day-'+str(i), why)['name']
            visits.append(name)
            frappe.set_user(users['m'])
            frappe.flags.cc_test_clock = lifecycle.start_utc(frappe.get_doc('Patient Appointment',name))+timedelta(hours=1)
            lifecycle.close_day(center,date,[dict(appointment=name,performed=1,paid=0)],why)
            frappe.flags.cc_test_clock = clock
        frappe.set_user(users['s'])
        advance = act('payment',visits[:1],'advance',15)['payments'][0]
        first = act('invoice',visits[:1],'first')['invoice']
        assert due(first) == 29
        assert frappe.db.exists('Payment Entry Reference',dict(parent=advance,reference_name=first,allocated_amount=15))
        act('payment',visits[:1],'balance')
        assert due(first) == 0
        combined = act('invoice',visits[1:3],'combined')['invoice']
        assert due(combined) == 88
        number = act('invoice',visits[3:],'correct')['invoice']
        frappe.set_user(users['m'])
        credit = receivables.credit(combined,day,'ready-credit',why)['name']
        receivables.submit(credit,why)
        assert frappe.db.get_value('Sales Invoice',credit,'grand_total') == -88
        receivables.cancel(number,why)
        amended = receivables.amend(number,day,day,'ready-amend',why)['name']
        receivables.submit(amended,why)
        assert frappe.db.get_value('Sales Invoice',amended,'amended_from') == number
        assert due(amended) == 44
        register = reporting.records(center,'Sales Invoice',company_view=1,from_date='2026-12-01',to_date=day)
        assert {r.name for r in register['rows']} == {first, combined, credit, number, amended}
        assert register['summary']['count'] == 3
        assert not frappe.db.count('Email Queue')
    finally:
        frappe.set_user('Administrator')
        frappe.flags.cc_test_clock = clock
        frappe.db.rollback()
    fixture()
    return dict(advance=15, balance=29, cumulative=88, credit=-88, corrected=44, rollback=True)


@synthetic_test
def payer_after_free(fixture):
    """Use only the disposable monthly fixture. Roll back even the negative controls."""
    from centrochange_core.operations import profiles
    samples, users = fixture()
    free = frappe.db.get_value('Patient Appointment', {'cc_price_snapshot':0},
                               ['name','patient','cc_center','appointment_type'], as_dict=True)
    other, bill = next(pair for pair in samples if pair[0].cc_center != free.cc_center)
    patient = free.patient
    original = frappe.db.get_value('Patient', patient, ['customer','modified'], as_dict=True)
    audit = {'event_type':'PATIENT_FISCAL_PAYER_CHANGED','reference_name':patient}
    before = frappe.db.count('CC Audit Event', audit)
    args = dict(center=free.cc_center, name=patient, payer_mode='new', payer_first_name='Prova',
                payer_last_name='Intestatario',
                expected_version=str(original.modified), request_key='payer-ready-18',
                reason='Richiesta dopo il colloquio gratuito')
    scoped = {**audit,'actor':users['m'],'reason':args['reason']}
    scoped_before = frappe.db.count('CC Audit Event',scoped)
    save = profiles.patient_fiscal_payer_save

    def reject(error, **changes):
        try:
            save(**{**args, **changes})
        except error:
            return
        raise AssertionError('Expected rejection before changing payer')

    try:
        frappe.set_user(users['s'])
        reject(frappe.PermissionError)
        frappe.set_user(users['m'])
        reject(frappe.ValidationError, reason='')
        reject(frappe.ValidationError, payer_tax_id='SYNTHETIC-DEMO-018')
        reject(frappe.ValidationError, expected_version='stale')
        # Simulate each disqualifier independently without touching the actual fixture.
        for dt, name, field, value in (
            ('Patient Appointment',free.name,'cc_price_snapshot',39),
            ('Patient Appointment',free.name,'appointment_type',other.appointment_type),
            ('Patient Appointment',other.name,'patient',patient),
            ('Sales Invoice',bill.name,'patient',patient),
            ('CC Settlement',frappe.db.get_value('CC Settlement',{'appointment':free.name}),'paid',1),
        ):
            assert name
            frappe.db.savepoint('payer_control')
            frappe.db.set_value(dt, name, field, value, update_modified=False)
            assert profiles._payer_history_locked(patient)
            reject(frappe.ValidationError)
            frappe.db.rollback(save_point='payer_control')
        assert not save(**args)['replay'] and save(**args)['replay']
        reject(frappe.ValidationError, reason='Motivo diverso')
        new = frappe.db.get_value('Patient',patient,['customer','cc_external_payer'],as_dict=True)
        assert new.customer and new.customer != original.customer and new.cc_external_payer
        assert frappe.db.count('CC Audit Event', audit) == before + 1
        assert frappe.db.count('CC Audit Event',scoped) == scoped_before+1
        assert frappe.db.get_value('Sales Invoice',bill.name,'customer') == bill.customer
    finally:
        frappe.db.rollback()
        frappe.set_user('Administrator')
    assert frappe.db.get_value('Patient',patient,'customer') == original.customer
    assert frappe.db.count('CC Audit Event', audit) == before
    return dict(after_first_free=True, denials=10, audit=1, replay=True, rollback=True)
