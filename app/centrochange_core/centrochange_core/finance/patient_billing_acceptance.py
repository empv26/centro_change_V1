"""Integration acceptance for native patient receivables, restricted to the disposable clone."""
from datetime import timedelta
import frappe
from centrochange_core.finance import bridge, dev_profile, operational_receipts, patient_billing as billing, receivables
from centrochange_core.operations import lifecycle
from centrochange_core.scheduling.availability import set_schedule
from centrochange_core.scheduling.booking import book
from centrochange_core.service_settings import save_center, settings


def _guard():
    if (frappe.session.user != 'Administrator' or frappe.local.site != frappe.conf.get('cc_presentation_site')
            or any(str(frappe.conf.get(k)) != '1' for k in ('cc_synthetic_dev','cc_director_clone_ci','cc_director_clone_test','mute_emails'))):
        raise RuntimeError('Only the disposable synthetic presentation clone may execute finance acceptance.')


def _forbidden(fn):
    try:
        fn()
    except (frappe.ValidationError,frappe.PermissionError):
        return
    raise AssertionError('Expected rejected invalid action')


def _prepare():
    _guard()
    center = frappe.db.get_value('CC Public Booking Route','Marco','center')
    practitioner = frappe.db.get_value('Healthcare Practitioner',{'user_id':'giulia.moretti@presentation.example.invalid'},'name')
    family = frappe.db.sql('''select customer from `tabPatient` where coalesce(customer,'')<>'' group by customer
                                having count(*)>1 order by customer limit 1''')[0][0]
    people = frappe.get_all('Patient',filters={'customer':family},pluck='name',order_by='name')
    assert len(people) >= 2 and practitioner and center
    dev_profile.setup(family)
    mode = frappe.db.get_single_value('CC Finance Settings','receipt_mode')
    services={int(s['price']):s['name'] for s in settings()['services'] if s['price'] and not s['first_meeting']}
    assert 39 in services and 44 in services
    from centrochange_core.scheduling.availability import set_schedule
    shifts = [{'day':'Monday','from_time':'08:00','to_time':'19:00'}]
    set_schedule(practitioner, center, shifts, 'Test Finance')
    date = frappe.utils.getdate() + timedelta(days=100)
    date += timedelta(days=(-date.weekday())%7)
    return center,practitioner,people,services,mode,date


def _session(patient,practitioner,center,service,date,tag,paid_method=None,closing_user=None):
    frappe.flags.cc_test_clock = None
    name = book(patient,practitioner,center,service,date,'10:00','finance215-book-'+tag,'Test nativo Finance')['name']
    doc = frappe.get_doc('Patient Appointment',name)
    from unittest.mock import patch
    caller=frappe.session.user
    try:
        if closing_user:
            frappe.set_user(closing_user)
        with patch.object(lifecycle, 'now_utc', return_value=lifecycle.start_utc(doc)+timedelta(minutes=55)):
            lifecycle.close(name,int(bool(paid_method)),'Chiusura sintetica Finance',paid_method)
            if paid_method:
                assert lifecycle.close(name,1,'Replica chiusura sintetica',paid_method)['replay']
    finally:
        if closing_user:
            frappe.set_user(caller)
    return name


def _payment(invoice):
    return frappe.db.get_value('Sales Invoice',invoice,['grand_total','outstanding_amount'],as_dict=True)


def _native_totals(document):
    rows = frappe.db.sql('''select sum(debit) as debit, sum(credit) as credit from `tabGL Entry`
        where voucher_no=%s and is_cancelled=0''',document,as_dict=True)
    assert rows and rows[0].debit > 0 and rows[0].debit == rows[0].credit
    assert frappe.db.exists('Payment Ledger Entry',{'voucher_no':document})
    return rows[0].debit


def run():
    _guard()
    previous = frappe.flags.get('cc_test_clock')
    frappe.db.savepoint('cc215_ar_acceptance')
    try:
        center,professional,people,services,mode,start = _prepare()
        primary,second = people[:2]
        reason='Collaudo nativo sintetico Finance'
        other=save_center('Sede sintetica Finance 215','Indirizzo test',
            [{'weekday':0,'start':'08:00','end':'19:00'}],True,[professional],list(services.values()))['name']
        bridge.map_center(other,reason)
        set_schedule(professional,other,[{'day':'Monday','from_time':'08:00','to_time':'19:00'}],reason)
        def create(n,fee,person=primary,venue=center):
            return _session(person,professional,venue,services[fee],start+timedelta(weeks=n),'ar-'+str(n))
        def action(kind,ids,key,amounts=None):
            return billing.process(primary,center,kind,ids,key,reason,mode_of_payment=mode,allocations=amounts)
        def allocation(name,amount):
            return [{'appointment':name,'amount':amount}]
        from centrochange_core.finance import invoice_settings, documents
        payment_cfg=billing.payment_configuration()
        cash=next(r.name for r in payment_cfg['accounts'] if r.account_type=='Cash')
        configured=billing.configure_payment_mode('Metodo sintetico Finance',cash,reason,'ar-mode')
        assert configured['account']==cash and billing.configure_payment_mode('Metodo sintetico Finance',cash,reason,'ar-mode')['replay']
        from centrochange_core.finance.catalog import public_methods
        company = frappe.db.get_value('Branch', center, 'cc_company')
        label_args = dict(name='Metodo sintetico Finance', account=cash, reason=reason, request_key='ar-label',
                          expected_account=cash, display_label='Buono convenzione', expected_label='')
        assert not billing.configure_payment_mode(**label_args)['replay']
        assert billing.configure_payment_mode(**label_args)['replay']
        assert any(row['name'] == label_args['name'] and row['label'] == 'Buono convenzione'
                   for row in public_methods(company))
        cfg=invoice_settings.read()
        assert cfg['mode'] == mode and mode in cfg['modes']
        assert [m for m in cfg['modes'] if cfg['payment_labels'][m] == 'Contanti'] == [mode]
        saved = invoice_settings.save(cfg['template'],cfg['mode'],'Solo test bollo','Solo test esenzione',cfg['modified'],reason)
        assert saved['mode'] == mode == frappe.db.get_single_value('CC Finance Settings', 'receipt_mode')
        # Active branch schedules and accounting contexts are compatible across both venues.
        billed=[create(i,price,venue=center if i<2 else other) for i,price in enumerate((44,44,39,39))]
        before=[x for x in billing.position(primary,center)['sessions'] if x['appointment'] in billed]
        assert len(before)==4 and sum(x['remaining'] for x in before)==166
        simultaneous=action('payment_and_invoice',billed,'ar-166')
        invoice=simultaneous['invoice']
        assert len(simultaneous['payments'])==2 and _payment(invoice)=={'grand_total':166,'outstanding_amount':0}
        assert sum(_native_totals(p) for p in simultaneous['payments'])==166
        assert _native_totals(invoice)==166
        assert action('payment_and_invoice',billed,'ar-166')['replay']
        _forbidden(lambda:action('invoice',billed,'ar-duplicate'))
        _forbidden(lambda:action('payment',billed,'ar-double-payment'))
        sources=frappe.get_doc('Sales Invoice',invoice).items
        assert len(sources)==4 and {frappe.db.get_value('CC Economic Source Link',r.cc_economic_source,'center') for r in sources}=={center,other}
        assert sorted([r.rate for r in sources])==[39,39,44,44]
        assert frappe.db.get_value('Sales Invoice',invoice,'cc_test_stamp_note')=='Solo test bollo'
        header=frappe.db.get_value('Sales Invoice',invoice,'cc_center')
        # Native query, document, projected print and GL must all enforce every line venue.
        from centrochange_core.security.lifecycle import set_membership
        viewer=frappe.get_doc({'doctype':'User','email':'limited.finance215@example.invalid','first_name':'Collaudo',
            'send_welcome_email':0,'roles':[{'role':'CC Accountant'}]}).insert(ignore_permissions=True).name
        set_membership(viewer,header,1,reason)
        frappe.set_user(viewer)
        _forbidden(lambda:frappe.get_doc('Sales Invoice',invoice).check_permission('read'))
        _forbidden(lambda:documents.pdf(header,'Sales Invoice',invoice))
        _forbidden(billing.payment_configuration)
        _forbidden(lambda:billing.configure_payment_mode('Metodo sintetico Finance',cash,reason,'ar-denied'))
        assert invoice not in frappe.get_list('Sales Invoice',pluck='name',limit_page_length=0)
        assert not frappe.get_list('GL Entry',filters={'voucher_no':invoice},pluck='name')
        from centrochange_core.finance import reporting, patient_reporting
        report_day = frappe.utils.today()
        report = reporting.summary(header,report_day,report_day)
        assert not any(row.name == invoice for row in report['sales_invoices'])
        assert not set(simultaneous['payments']).intersection(row.name for row in report['payments'])
        reporting.export_csv(header,report_day,report_day)
        assert invoice not in frappe.response.filecontent
        patient_report = patient_reporting.patient_view(header,report_day,report_day,patient=primary)
        assert not any(row['name'] == invoice for group in ('invoices','open_invoices') for row in patient_report[group])
        frappe.set_user('Administrator')
        from centrochange_core.finance.economics_acceptance import check_multisite
        check_multisite(invoice, reason)
        # Advance -> invoice -> balance. ERPNext reuses the same PE, even after replay.
        single=create(4,44)
        advance=action('payment',[single],'ar-before',allocation(single,15))
        pay=advance['payments'][0]
        assert frappe.db.get_value('Payment Entry',pay,'unallocated_amount')==15
        later=action('invoice',[single],'ar-after')['invoice']
        assert _payment(later).outstanding_amount==29 and frappe.db.get_value('Payment Entry',pay,'unallocated_amount')==0
        assert frappe.db.exists('Payment Entry Reference',{'parent':pay,'reference_name':later,'allocated_amount':15})
        balance=action('payment',[single],'ar-balance')
        assert len(balance['payments'])==1 and _payment(later).outstanding_amount==0
        operational_receipts.reverse(primary,center,balance['receipts'][0],reason,'ar-reverse')
        assert _payment(later).outstanding_amount==29
        # The old recording entry point and paid professional closure must also post cash once.
        from centrochange_core.security.lifecycle import set_assignment
        set_assignment(primary,center,professional,1,reason)
        paid_session=_session(primary,professional,center,services[44],start+timedelta(weeks=27),'ar-close',
                              mode,frappe.db.get_value('Healthcare Practitioner',professional,'user_id'))
        closed=billing.position(primary,center)
        paid_receipt=next(r for r in closed['receipts'] if any(a['appointment']==paid_session for a in r['allocations']))
        assert not paid_receipt['posting_pending'] and _native_totals(paid_receipt['payment'])==44
        paid_invoice=action('invoice',[paid_session],'ar-close-invoice')['invoice']
        assert _payment(paid_invoice).outstanding_amount==0
        assert frappe.db.count('Payment Entry',{'cc_operational_receipt':paid_receipt['name']})==1
        direct=create(28,39)
        args=(primary,center,frappe.utils.today(),mode,reason,'ar-old-endpoint',allocation(direct,11))
        cash_receipt=operational_receipts.record(*args)
        assert _native_totals(cash_receipt['payment'])==11 and operational_receipts.record(*args)['payment']==cash_receipt['payment']
        # Existing operational entries with a missing account stay visible and can be posted after configuration.
        pending_mode='Metodo sintetico senza conto'
        frappe.get_doc({'doctype':'Mode of Payment','mode_of_payment':pending_mode,'type':'Cash','enabled':1}).insert()
        old=create(5,39)
        receipt=operational_receipts.record(primary,center,frappe.utils.today(),pending_mode,reason,'ar-legacy',allocation(old,9))['name']
        another=create(29,39)
        second_receipt=operational_receipts.record(primary,center,frappe.utils.today(),pending_mode,reason,
                                                   'ar-manual-post',allocation(another,7))['name']
        assert not frappe.db.exists('Payment Entry',{'cc_operational_receipt':receipt})
        view=billing.position(primary,center)
        assert view['pending_posting_total']>=16 and all(
            next(r for r in view['receipts'] if r['name']==n)['posting_pending'] for n in (receipt,second_receipt))
        _forbidden(lambda:billing.post_receipt(primary,center,second_receipt,reason))
        billing.configure_payment_mode(pending_mode,cash,reason,'ar-add-account')
        recovered=billing.post_receipt(primary,center,second_receipt,reason)['payment']
        assert _native_totals(recovered)==7 and billing.post_receipt(primary,center,second_receipt,reason)['replay']
        historic=action('invoice',[old],'ar-legacy-invoice')['invoice']
        assert _payment(historic).outstanding_amount==30
        assert frappe.db.count('Payment Entry',{'cc_operational_receipt':receipt,'docstatus':1})==1
        # Two patients share a fiscal holder; a credit returns native revenue without changing the snapshots.
        mixed=[create(6,39),create(7,44,second)]
        merged=action('invoice',mixed,'ar-family')['invoice']
        assert _payment(merged).outstanding_amount==83
        credit=receivables.credit(merged,frappe.utils.today(),'ar-credit',reason)['name']
        receivables.submit(credit,reason)
        assert _native_totals(credit)==83
        assert sorted(frappe.db.get_value('Patient Appointment',n,'cc_price_snapshot') for n in mixed)==[39,44]
        assert all(billing.session_balances(person,center) for person in (primary,second))
        draft_source=create(8,44)
        original=action('invoice',[draft_source],'ar-cancel')['invoice']
        receivables.cancel(original,reason)
        amended=receivables.amend(original,frappe.utils.today(),frappe.utils.today(),'ar-amend',reason)['name']
        receivables.submit(amended,reason)
        assert frappe.db.get_value('Sales Invoice',amended,'amended_from')==original
        _forbidden(lambda:action('invoice',[draft_source],'ar-attempt-again'))
        return {'result':'PASS','cumulative':166,'native_cash':166,'session_count':4,'approved_credit':83,
                'scenarios':['advance','invoice first','combined','partial','historical receipt','two venues',
                             'shared customer','replay','overpayment','duplicate invoice','cancel/amend','credit',
                             'reversal','GL and Payment Ledger balances','per-line ACL','immutable print settings','paid professional closure posts once',
                             'existing receipt API posts once','missing account remediation']}
    finally:
        frappe.set_user('Administrator')
        frappe.flags.cc_test_clock=previous
        frappe.db.rollback(save_point='cc215_ar_acceptance')


def concurrent_http():
    """Two genuine authenticated HTTP requests rendezvous before submitting to two Frappe workers."""
    import secrets
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier
    import requests
    from frappe.utils.password import update_password
    _guard()
    center,professional,people,services,mode,date = _prepare()
    from centrochange_core.finance import invoice_settings
    cfg=invoice_settings.read()
    invoice_settings.save(cfg['template'],cfg['mode'],'Solo test bollo','Solo test esenzione',cfg['modified'],'Prova stampa sintetica')
    patient = people[0]
    day=date+timedelta(weeks=11)
    while frappe.db.exists('Patient Appointment',{'practitioner':professional,'appointment_date':day}):
        day+=timedelta(weeks=1)
    run_id=secrets.token_hex(6)
    appointment = _session(patient,professional,center,services[44],day,'ar-http-'+run_id)
    invoice = billing.process(patient,center,'invoice',[appointment],'ar-http-invoice-'+run_id,'Documento sintetico')['invoice']
    # The login belongs exclusively to this disposable clone and is never returned, stored in Git or logged.
    user='marco.direzione@presentation.example.invalid'
    assert frappe.db.get_value('User',user,'enabled') and 'CC Manager' in frappe.get_roles(user)
    password=secrets.token_urlsafe(34)
    update_password(user,password)
    frappe.db.commit()
    clients=[]
    for _ in range(2):
        client=requests.Session()
        client.trust_env=False
        client.headers.update({'Host':frappe.local.site,'Accept':'application/json'})
        login=client.post('http://127.0.0.1:8000/api/method/login',data={'usr':user,'pwd':password},timeout=30)
        assert login.status_code==200 and client.cookies.get('sid')
        from html.parser import HTMLParser
        class Token(HTMLParser):
            csrf=None
            def handle_starttag(self,tag,attributes):
                attrs=dict(attributes)
                if tag=='meta' and attrs.get('name')=='csrf-token':
                    self.csrf=attrs.get('content')
        token=Token()
        token.feed(client.get('http://127.0.0.1:8000/premium',timeout=30).text)
        assert token.csrf
        client.headers['X-Frappe-CSRF-Token']=token.csrf
        clients.append(client)
    payload={'patient':patient,'center':center,'action':'payment','appointments':[appointment],
             'mode_of_payment':mode,'reason':'Incasso simultaneo sintetico','request_key':'ar-http-same-'+run_id}
    barrier=Barrier(2)
    url='http://127.0.0.1:8000/api/method/centrochange_core.finance.patient_billing.process'
    def post(client):
        barrier.wait(15)
        response=client.post(url,json=payload,timeout=60)
        if response.status_code!=200:
            details=response.json()
            trace=details.get('exc') or ''
            if isinstance(trace,str):
                import json
                try: trace=json.loads(trace)
                except ValueError: pass
            import re
            lines=re.findall(r'File "([^"]+)", line (\d+), in (\w+)',str(trace))
            raise AssertionError(f'Finance HTTP {response.status_code}, {details.get("exc_type")}, frames {lines[-6:]}')
        return response.json()['message']
    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            responses=list(pool.map(post,clients))
        assert {r['replay'] for r in responses}=={False,True}
        assert responses[0]['payments']==responses[1]['payments'] and len(responses[0]['payments'])==1
        duplicate=clients[0].post(url,json={**payload,'request_key':'ar-second-payment'},timeout=30)
        assert duplicate.status_code in (400,409,417,422)
        payment=responses[0]['payments'][0]
        frappe.db.rollback()
        assert _native_totals(payment)==44 and _payment(invoice).outstanding_amount==0
        assert frappe.db.count('Payment Entry Reference',{'reference_name':invoice,'docstatus':1})==1
        query={'center':center,'doctype':'Sales Invoice','name':invoice}
        document_url='http://127.0.0.1:8000/api/method/centrochange_core.finance.documents.'
        preview=clients[0].get(document_url+'preview',params=query,timeout=30)
        assert preview.status_code==200, str(preview.status_code)+' '+str(preview.json().get('exc_type'))
        markup=preview.json()['message']['html']
        assert 'Solo test bollo' in markup and 'Solo test esenzione' in markup
        from bs4 import BeautifulSoup
        snapshot = frappe.get_doc('Sales Invoice', invoice)
        issuer, recipient = BeautifulSoup(markup, 'html.parser').select_one('table').select('td')
        assert snapshot.customer_fiscal_code and snapshot.company_tax_id and snapshot.company_fiscal_code
        assert 'Codice fiscale ' + snapshot.customer_fiscal_code in recipient.get_text(' ', strip=True)
        assert ('Partita IVA' in recipient.get_text()) == bool(snapshot.tax_id)
        issuer_text = issuer.get_text(' ', strip=True)
        for label, value in (('Partita IVA', snapshot.company_tax_id), ('Codice fiscale', snapshot.company_fiscal_code),
                             ('Regime fiscale', snapshot.company_fiscal_regime)):
            assert value and label + ' ' + value in issuer_text
        for cell, address in ((issuer, snapshot.company_address_display), (recipient, snapshot.address_display)):
            lines = BeautifulSoup(address, 'html.parser').stripped_strings
            expected_address = ', '.join('Italia' if line == 'Italy' else line for line in lines)
            assert expected_address and expected_address in cell.get_text(' ', strip=True)
        pdf=clients[0].get(document_url+'pdf',params=query,timeout=60)
        if pdf.status_code!=200:
            try: failure=pdf.json()
            except ValueError: failure={}
            import re
            trace=str(failure.get('exc') or '')
            print('PDF diagnostic', failure.get('exc_type'), re.findall(r'File "([^"]+)", line (\d+), in (\w+)',trace)[-6:],
                  [term for term in ('ConnectionRefusedError','HostNotFoundError','ProtocolUnknownError','ContentNotFoundError','wkhtmltopdf','PermissionError','chromium','playwright','Chrome','Timeout') if term.lower() in trace.lower()])
            raise AssertionError('Native PDF returned '+str(pdf.status_code))
        assert pdf.content.startswith(b'%PDF') and len(pdf.content)>1500

        return {'result':'PASS','two_concurrent_authenticated_sessions':2,'created_payments':1,'cash_total':44,
                'different_key_duplicate_rejected':True,'replayed':1,'native_http_pdf':True,'native_preview_snapshot':True}
    finally:
        for client in clients:
            client.get('http://127.0.0.1:8000/api/method/logout',timeout=20)
            client.close()
