"""Disposable month on a fresh isolated Site. Never whitelisted or scheduled."""
import csv
from datetime import date, timedelta
from decimal import Decimal
from io import StringIO
from unittest.mock import patch

import frappe
from centrochange_core import service_settings
from centrochange_core.finance import (admin_queue, bridge, compensation, dev_profile, documents, economics, exports,
                                      incoming, native_reports, patient_billing, professional_economics)
from centrochange_core.finance.guards import require_synthetic
from centrochange_core.operations import booking_confirmation, directors, lifecycle, mail_templates
from centrochange_core.scheduling import availability, booking, public_booking
from centrochange_core.security import dev_acceptance, lifecycle as access
from centrochange_core.uat.demo import HistoricalClock

START, END = '2026-11-01', '2026-11-30'
REASON = 'Collaudo V1 mensile sintetico'
DAYS = ['Monday','Tuesday','Wednesday','Thursday','Friday']


def _open_centers():
    hours = [dict(weekday=i, start='08:00', end='21:00') for i in range(6)]
    for branch in service_settings.settings()['centers']:
        service_settings.save_center(branch['label'], 'Via di prova 1', hours, 1, branch['practitioners'],
                                     branch['services'], branch['name'], branch['modified'])
    saved = service_settings.settings()['centers']
    assert len(saved) == 2 and all(row['hours'] == hours for row in saved)


def _prepare(percentage=50, shifts=None):
    f = dev_acceptance.create_http(scheduling=True, finance_users=True, commit=False, public_route=False)
    first, second = f['centers']
    prices = f['catalog']['Price List'][0]
    frappe.db.set_value('Branch',second,'cc_price_list',prices)
    for center in f['centers']:
        bridge.map_center(center, REASON)
    for role in ('s','t','f'):
        access.set_membership(f['users'][role]['name'],second,1,REASON)

    def service(label, minutes, rate):
        item = frappe.get_doc(dict(doctype='Item',item_code=label,item_name=label,item_group='Services',
                                  stock_uom='Nos',is_stock_item=0,is_sales_item=1)).insert().name
        kind = frappe.get_doc(dict(doctype='Appointment Type',appointment_type=label,allow_booking_for='Practitioner',
                                   default_duration=minutes,cc_service_item=item,cc_first_meeting=int(rate==0))).insert().name
        frappe.get_doc(dict(doctype='Item Price',item_code=item,price_list=prices,price_list_rate=rate,
                             currency='EUR',valid_from='2020-01-01')).insert()
        for center in (f['centers'] if rate else [first]):
            frappe.get_doc(dict(doctype='CC Center Service',center=center,appointment_type=kind,enabled=1)).insert()
        return item, kind

    item, kind = service('V1 SYNTH 45',45,44)
    frappe.conf.cc_public_first_meeting_types = {m:service('V1 SYNTH '+m,20,0)[1] for m in ('sede','online')}
    reduced_item, reduced_kind = service('V1 SYNTH 39',45,39)
    if shifts is not None:
        _, private = service('V1 SYNTH PRIVATE TEST',50,55)
        for office in f['centers']:
            assert service_settings.service_available(private,office)
            assert not service_settings.service_available(private,office,public=True)
    _open_centers()
    director_hours = [dict(day=d,from_time='08:00:00',to_time='21:00:00') for d in DAYS+['Saturday']]
    shift = [dict(day=d,from_time='09:00:00',to_time='17:00:00') for d in DAYS]
    for i, route in enumerate(('Marco','Francesca')):
        result = directors.provision(first,route,f'dir{i}@example.invalid',f'director-test-{i}',REASON)
        availability.set_schedule(result['name'],first,director_hours,REASON)
    people = []
    for i in range(23):
        center = f['centers'][i % 2]
        if i < 3:
            user = f['users']['abc'[i]]['name']
        else:
            user = frappe.get_doc(dict(doctype='User',email=f'pro{i}@example.invalid',first_name=f'SYNTH {i}',
                send_welcome_email=0,roles=[dict(role='CC Professional')])).insert().name
        if i >= 3 or center == second:
            access.set_membership(user,center,1,REASON)
        hp = f['practitioners'][i] if i < 2 else frappe.get_doc(dict(doctype='Healthcare Practitioner',
            first_name=f'PRO SYNTH {i}',status='Active',user_id=user)).insert().name
        if shifts is None:
            availability.set_schedule(hp,center,shift,REASON)
        patient = frappe.get_doc(dict(doctype='Patient',first_name=f'PAT SYNTH {i}',sex='Female',
                                      uid=f'V1-SYNTH-{i}',invite_user=0)).insert().name
        access.set_assignment(patient,center,hp,1,REASON)
        dev_profile.setup(bridge._seed_patient(patient,center,REASON)['customer'])
        bridge.map_practitioner(hp,center,REASON)
        # Two synthetic practitioners operate at both centers.
        for office in (f['centers'] if i in (0,1) else [center]):
            if office != center:
                access.set_membership(user,office,1,REASON)
            if shifts is not None:
                rows = shifts.get(str(i),{}).get(str(f['centers'].index(office)))
                if rows:
                    slots = [dict(day=(DAYS+['Saturday'])[day],from_time=start,to_time=end)
                             for day,start,end in rows]
                else:
                    # No double booking between venues in the provisional rota.
                    slots = shift if office==center else [dict(day='Saturday',from_time='09:00',to_time='13:00')]
                scheduled = availability.set_schedule(hp,office,slots,REASON)
                assert availability.set_schedule(hp,office,slots,REASON)==scheduled
                saved = frappe.get_doc('Practitioner Schedule',scheduled['name'])
                assert [(r.day,str(frappe.utils.get_time(r.from_time)),str(frappe.utils.get_time(r.to_time)))
                        for r in saved.time_slots] == [(r['day'],str(frappe.utils.get_time(r['from_time'])),
                        str(frappe.utils.get_time(r['to_time']))) for r in slots]
            for service_item in (item, reduced_item):
                args = (office,hp,service_item,'2026-01-01','Percentage',percentage,'EUR',
                        f'rule-synth-{i}-{office}-{service_item}',REASON)
                rule = professional_economics.configure_rule(*args,unpaid_policy='Include Unpaid')
                replay = professional_economics.configure_rule(*args,unpaid_policy='Include Unpaid')
                assert not rule['replay'] and replay['replay'] and replay['name']==rule['name']
                stored = frappe.get_doc('CC Compensation Rule',rule['name'])
                assert stored.value==percentage and not stored.use_threshold and stored.unpaid_policy=='Include Unpaid'
        people.append((center,hp,patient))
    assert frappe.db.count('CC Compensation Rule')==50
    for office in f['centers']:
        for name, price in ((kind,44), (reduced_kind,39)):
            reference = booking.snapshot(name,office)
            assert reference['duration']==45 and reference['cc_price_snapshot']==price
    return f, kind, people


def _public(f, local=False):
    for i, (route, mode) in enumerate([('Marco','sede'), ('Francesca','online')]):
        frappe.set_user(f['users']['m']['name'])
        template = next(m for m in mail_templates.catalog() if m['kind']==mode)
        mail_templates.save(mode,'Test V1 & verifica. '+template['body'],template['version'],REASON)
        frappe.set_user('Guest')
        with patch('centrochange_core.scheduling.booking.datetime',HistoricalClock), patch.object(
                public_booking,'datetime',HistoricalClock):
            assert frappe.db.get_value('CC Public Booking Route',route,'center') == f['centers'][0]
            other = 'online' if mode=='sede' else 'sede'
            weekend = public_booking.available_slots(route,'2026-11-07',mode)['slots']
            saturday = [s['time'] for s in weekend if s['date']=='2026-11-07']
            assert len(saturday)==39 and saturday[0]=='08:00:00' and saturday[-1]=='20:40:00'
            assert not any(s['date']=='2026-11-08' for s in weekend)
            slot = public_booking.available_slots(route,'2026-11-02',mode)['slots'][0]
            assert slot in public_booking.available_slots(route,'2026-11-02',other)['slots']
            args = (route,'Test',mode,f'guest{i}@example.invalid',slot['date'],slot['time'],f'guest-synth-{i}',mode)
            if local:
                result = public_booking.first_meeting(*args)
                assert result['confirmation']['state'] == 'Pending'
            elif i:
                with patch.object(booking_confirmation,'_simulate',side_effect=RuntimeError('test')):
                    result = public_booking.first_meeting(*args)
                assert result['confirmation']['state']=='Failed'
            else:
                result = public_booking.first_meeting(*args)
                assert result['confirmation']['state']=='Simulated Sent'
            assert public_booking.first_meeting(*args)['replay']
            for option in (mode,other):
                assert slot not in public_booking.available_slots(route,'2026-11-02',option)['slots']
        frappe.set_user(f['users']['m']['name'])
        out = frappe.get_doc('CC Booking Confirmation',{'appointment':result['name']})
        assert 'Test V1 &amp; verifica.' in out.message
        if local:
            assert not out.email_queue_id and not frappe.db.count('Email Queue')
        elif i:
            assert booking_confirmation.retry(out.name,REASON)['state']=='Simulated Sent'
            assert booking_confirmation.retry(out.name,REASON)['replay']
        assert frappe.db.count('Communication',{'reference_doctype':'Patient Appointment',
            'reference_name':result['name'],'communication_medium':'Email'})==int(not local)
        doc = frappe.get_doc('Patient Appointment',result['name'])
        assert doc.cc_price_snapshot==0 and doc.duration==20
        frappe.flags.cc_test_clock = lifecycle.start_utc(doc)+timedelta(hours=1)
        lifecycle.close_day(doc.cc_center,slot['date'],[dict(appointment=doc.name,performed=1,paid=0)],REASON)
        frappe.flags.cc_test_clock = None


def _supplier(center, item, manager, category=None):
    from centrochange_core.finance.incoming_acceptance import xml
    payload = xml().replace('2026-10-05',END)
    if frappe.conf.cc_synthetic_dev == 0:
        payload = xml('22222222222').replace('00000000000','11111111111').replace('2026-10-05',END)
    source = incoming.intake(center,payload,REASON)['name']
    assert incoming.intake(center,payload,REASON)['replay']
    admin_queue.refresh(center,REASON)
    key = frappe.db.get_value('CC Admin Exception',{'reference_name':source,'center':center},'name')
    assert key
    defer = admin_queue._at()+timedelta(hours=1)
    args = (key,1,REASON,manager,None,defer.replace(microsecond=0))
    assert admin_queue.manage(*args)['state']=='Deferred'
    assert admin_queue.manage(*args)['replay']
    with patch.object(admin_queue,'_at',return_value=defer+timedelta(hours=1)):
        admin_queue.refresh(center,REASON)
        assert frappe.db.get_value('CC Admin Exception',key,'state')=='Assigned'
    group = frappe.db.get_value('Supplier Group',{'is_group':0},'name')
    incoming.create_supplier(source,group,REASON)
    frappe.db.set_value('Item',item,'is_purchase_item',1)
    expense = category or frappe.db.get_value('Company',require_synthetic(),'default_expense_account')
    invoice = incoming.draft(source,[item],expense,END,END,'synth-month-expense',REASON)['name']
    incoming.submit(invoice,REASON)
    admin_queue.refresh(center,REASON)
    assert frappe.db.get_value('CC Admin Exception',key,'state')=='Closed'
    assert frappe.db.count('CC Audit Event',{'reference_name':key,'event_type':'ADMIN_EXCEPTION_MANAGED'})==1
    args = (invoice,40,END,'synth-month-pay',REASON)
    paid = incoming.pay(*args)
    assert incoming.pay(*args)['invoice']['replay'] and paid['invoice']['outstanding']==60
    return [invoice,paid['payment']]


def _demo_accounts(centers):
    from centrochange_core.finance.guards import require_receivables
    company = require_receivables()
    assert len({frappe.db.get_value('Branch',c,'cc_cost_center') for c in centers}) == 2
    account = frappe.db.get_value('Company',company,'default_expense_account')
    parent = frappe.db.get_value('Account',account,'parent_account')
    categories = []
    for label in ('Materiali', 'Collaborazioni'):
        args = (centers[0], 'V1 SYNTH '+label, parent, REASON)
        categories.append(incoming.create_expense_category(*args)['name'])
        assert incoming.create_expense_category(*args)['replay']
    assert len(set(categories))==2
    modes = [frappe.db.get_single_value('CC Finance Settings','receipt_mode')]
    bank = frappe.db.get_value('Account',dict(company=company,account_type='Bank',is_group=0,disabled=0),'name')
    if not bank:
        group = frappe.db.get_value('Account',dict(company=company,root_type='Asset',is_group=1),'name')
        bank = frappe.get_doc(dict(doctype='Account',company=company,account_name='V1 SYNTH Banca',
                               parent_account=group,account_type='Bank',is_group=0)).insert().name
    for name in ('POS','Bonifico'):
        args = ('V1 SYNTH '+name,bank,REASON,'v1-mode-'+name)
        modes.append(patient_billing.configure_payment_mode(*args,display_label=name)['name'])
        assert patient_billing.configure_payment_mode(*args,display_label=name)['replay']
    return modes,categories[0]


def _local_company(centers):
    """Isolate local operations from the demo company. Never change Site configuration on disk."""
    from centrochange_core.security.audit import internal_write
    from centrochange_core.finance import invoice_settings
    require_synthetic()
    company = frappe.get_doc(dict(doctype='Company', company_name='SYNTHETIC Centro V1', abbr='SCV',
        default_currency='EUR', country='Italy', chart_of_accounts='Standard')).insert()
    company.reload()
    name = company.name
    frappe.db.set_value('Company',name,dict(tax_id='11111111111',fiscal_code='11111111111',fiscal_regime='RF01'))
    frappe.db.set_single_value('Global Defaults','default_company',name)
    frappe.get_doc(dict(doctype='Address',address_title=name,address_type='Billing',address_line1='Via di prova 1',
        city='Roma',state='Roma',pincode='00100',country='Italy',is_your_company_address=1,
        links=[dict(link_doctype='Company',link_name=name)])).insert()
    parent = frappe.db.get_value('Cost Center',company.cost_center,'parent_cost_center')
    for i,center in enumerate(centers):
        cost = frappe.get_doc(dict(doctype='Cost Center',company=name,cost_center_name='Sede '+str(i+1),
                                   parent_cost_center=parent,is_group=0)).insert().name
        with internal_write('cc_finance_mapping_write'):
            frappe.db.set_value('Branch',center,dict(cc_company=name,cc_cost_center=cost))
    tax = frappe.db.get_value('Account',dict(company=name,account_type='Tax',is_group=0),'name')
    template = frappe.get_doc(dict(doctype='Sales Taxes and Charges Template',title='SYNTHETIC Centro',
        company=name,taxes=[dict(charge_type='On Net Total',account_head=tax,rate=0,
                                  description='Imposta simulata',tax_exemption_reason='N2-Non Soggette',tax_exemption_law='SYNTHETIC V1')])).insert()
    mode = frappe.get_doc(dict(doctype='Mode of Payment',mode_of_payment='V1 Locale Contanti',type='Cash',
        enabled=1,mode_of_payment_code='MP01-Contanti',accounts=[dict(company=name,
            default_account=company.default_cash_account)])).insert()
    settings = frappe.get_doc('CC Finance Settings')
    settings.update(dict(company=name,sales_tax_template=template.name,simulation_only=1,receipt_mode=mode.name,
                         fiscal_configuration_verified=1,bank_account=company.default_cash_account))
    settings.save()
    frappe.conf.update(cc_synthetic_dev=0,cc_uat_demo=0,cc_operational_company=name,cc_operational_payables=1,
                       cc_public_meet_links={'Francesca':'https://meet.google.com/xxx-xxxx-xxx'})
    current = invoice_settings.read()
    assert current['template'] == template.name and current['operational'] and current['verified']
    args = (template.name,mode.name,'Bollo & esempio', 'Indicazione di prova',current['modified'],REASON)
    assert invoice_settings.save(*args)['verified']
    assert invoice_settings.read()['stamp'] == 'Bollo & esempio'


def _new_patient(f, center, hp):
    from centrochange_core.operations import profiles, workspace
    frappe.set_user(f['users']['m']['name'])
    patient = workspace.create_patient(center,'SYNTHETIC Nuovo','Female','SYNTHETIC-NUOVO',hp,
                                        'new-local',REASON,last_name='Prova')['name']
    detail = profiles.patient_detail(center, patient)
    missing = detail['billing']
    assert missing['code'] and missing['address'] and not missing['demo']
    args = dict(center=center,name=patient,expected_customer=detail['fiscal_customer'],version=missing['version'],
                request_key='fill-local',code='SNTTST00A01H501X',street='Via di prova 1',city='Roma',cap='00100',province='RM')
    frappe.set_user(f['users']['a']['name'])
    try:
        profiles.patient_billing_complete(**args)
        raise AssertionError('Professional completed billing details')
    except frappe.PermissionError:
        pass
    frappe.set_user(f['users']['m']['name'])
    for change in (dict(cap='abcd'),dict(expected_customer='other'),dict(version='old')):
        try:
            profiles.patient_billing_complete(**{**args,**change})
            raise AssertionError('Invalid data accepted')
        except frappe.ValidationError:
            pass
    assert not frappe.db.get_value('Customer',detail['fiscal_customer'],'fiscal_code')
    assert not profiles.patient_billing_complete(**args)['replay']
    assert profiles.patient_billing_complete(**args)['replay']
    updated = profiles.patient_detail(center,patient)['billing']
    assert not updated['code'] and not updated['address']
    assert frappe.db.get_value('Customer',detail['fiscal_customer'],'fiscal_code') == args['code']
    return patient


def _check(percentage=50, shifts=None, *, local=False):
    if type(percentage) is not int or not 1 <= percentage <= 100:
        raise ValueError('Provide a whole test percentage from 1 to 100')
    entitlement = Decimal(44)*percentage/100
    f, kind, people = _prepare(percentage,shifts)
    if local:
        _local_company(f['centers'])
        center, hp, _ = people[0]
        people[0] = (center, hp, _new_patient(f,center,hp))
        frappe.set_user('Administrator')
    modes, category = _demo_accounts(f['centers']) if shifts is not None else ([],None)
    _public(f,local)
    days = [date(2026,11,n) for n in range(1,31) if date(2026,11,n).weekday()<5]
    vouchers = []
    for i,(center,hp,patient) in enumerate(people):
        day = days[i*(len(days)-1)//(len(people)-1)].isoformat()
        frappe.set_user(f['users']['s']['name'])
        with patch('centrochange_core.scheduling.booking.datetime',HistoricalClock):
            hour = '10:00:00'
            if shifts is not None:
                rows = shifts.get(str(i),{}).get(str(i%2))
                if rows:
                    hour = next(start+':00' for n,start,end in rows if n==date.fromisoformat(day).weekday()
                                and (int(end[:2])-int(start[:2]))*60+int(end[3:])-int(start[3:])>=45)
            args = (patient,hp,center,kind,day,hour,f'book-synth-{i}',REASON)
            appointment = booking.book(*args)['name']
            assert booking.book(*args)['name'] == appointment
        frappe.set_user(f['users']['m']['name'])
        doc = frappe.get_doc('Patient Appointment',appointment)
        frappe.flags.cc_test_clock = lifecycle.start_utc(doc)+timedelta(hours=1)
        lifecycle.close_day(center,day,[dict(appointment=appointment,performed=1,paid=0)],REASON)
        frappe.set_user(f['users']['s']['name'])
        amount = [0,20,44][i%3]
        args = dict(patient=patient, center=center, appointments=[appointment], posting_date=day,
                    action='payment_and_invoice' if amount else 'invoice', request_key=f'invoice-synth-{i}', reason=REASON)
        if amount:
            args.update(mode_of_payment=modes[(i//3)%3] if modes else frappe.db.get_single_value('CC Finance Settings','receipt_mode'),
                        allocations=[dict(appointment=appointment,amount=amount)])
        result = patient_billing.process(**args)
        assert not result['replay'] and patient_billing.process(**args)['replay']
        assert frappe.db.get_value('Sales Invoice',result['invoice'],'outstanding_amount') == 44-amount
        vouchers.extend([result['invoice'],*result['payments']])
        frappe.set_user(f['users']['m']['name'])
        args = (center,hp,[dict(appointment=appointment,amount=float(entitlement))],'Authorize',REASON,f'pay-synth-{i}')
        if local and i in (0,1):
            query = (center,'Sales Invoice',result['invoice'])
            html = documents.preview(*query)['html']
            assert 'Bollo &amp; esempio' in html
            assert 'data-cc-local' in html and 'Copia di consultazione' in html
            assert not any(term in html for term in ('IBAN','documento di test','ENPAP','Banca dimostrativa'))
            assert documents._date(day) in html and '44,00' in html and documents._money(44-amount) in html
            if i == 0:
                assert 'SNTTST00A01H501X' in html and 'Via di prova 1' in html
            else:
                documents.pdf(*query)
                assert frappe.response.filecontent.startswith(b'%PDF')
                for field in ('filecontent','display_content_as','filename','type'):
                    frappe.response.pop(field,None)
        checks = documents.readiness(center,result['invoice'])
        assert any('Preferenza TS da acquisire' in msg for msg in checks), checks
        if i==0:
            from centrochange_core.security.audit import internal_write
            with internal_write('cc_ts_preference_write'):
                frappe.db.set_value('Patient',patient,'cc_ts_preference','Opposed')
            changed = documents.readiness(center,result['invoice'])
            assert any('In anagrafica risulta opposizione TS.' in msg for msg in changed), changed
            assert not any('Preferenza TS da acquisire' in msg for msg in changed)
        with patch('frappe.utils.today',return_value=END):
            statement = compensation.decide(*args)['name']
            assert compensation.decide(*args)['replay']
            compensation.publish(statement,REASON)
    frappe.set_user('Administrator')
    if modes:
        assert set(frappe.get_all('Payment Entry',filters={'docstatus':1},pluck='mode_of_payment'))==set(modes)
    vouchers.extend(_supplier(f['centers'][0],f['catalog']['Item'][0],f['users']['m']['name'],category))
    totals = economics.dashboard('*',START,END)['totals']
    # Two unconfigured director terms must prevent a guessed margin.
    assert totals['missing']==2 and totals['margin'] is None, 'Monthly reconciliation mismatch'
    for i,route in enumerate(('Marco','Francesca')):
        director = frappe.db.get_value('CC Public Booking Route',route,'practitioner')
        professional_economics.configure_rule(f['centers'][0],director,None,START,'Fixed Amount',0,'EUR',
            f'director-rule-synth-{i}',REASON,unpaid_policy='Include Unpaid')
    totals = economics.dashboard('*',START,END)['totals']
    assert totals['revenue']==1012 and totals['collected']==468 and totals['receivables']==544, 'Monthly reconciliation mismatch'
    assert totals['theoretical']==totals['authorized']==len(people)*entitlement and totals['missing']==0, 'Monthly reconciliation mismatch'
    assert totals['purchase']==100 and totals['supplier_paid']==40 and totals['supplier_due']==60, 'Monthly reconciliation mismatch'
    margin = Decimal(912)-len(people)*entitlement
    assert totals['margin']==margin, 'Monthly reconciliation mismatch'
    exports.management('*',START,END)
    assert ('Margine gestionale;'+format(margin,'.2f').replace('.',',')) in frappe.response.filecontent
    for voucher in vouchers:
        rows = frappe.get_all('GL Entry',filters={'voucher_no':voucher,'is_cancelled':0},fields=['debit','credit'])
        assert rows and sum(r.debit-r.credit for r in rows) == 0
    frappe.set_user(f['users']['t']['name'])
    try:
        documents.readiness(center,result['invoice'])
    except frappe.PermissionError:
        pass
    else:
        raise AssertionError('Accountant accessed the TS preference')
    for i, center in enumerate(f['centers']):
        exports.accounting(center,START,END,'sales')
        rows = list(csv.reader(StringIO(frappe.response.filecontent), delimiter=';'))
        assert len(rows)==13-i
        for report in ('general_ledger','trial_balance'):
            native_reports.export_csv(center,report,START,END)
            assert frappe.response.filecontent.count('\n')>1
    summary = dict(days=len(days),public=2,invoices=len(people),vouchers=len(vouchers))
    if percentage == 50:
        summary['totals'] = totals
    if local:
        assert frappe.db.count('Sales Invoice',dict(cc_fiscal_profile='LOCAL_ONLY',company=frappe.conf.cc_operational_company))==23
        assert frappe.db.count('Purchase Invoice',dict(cc_fiscal_profile='LOCAL_ONLY',company=frappe.conf.cc_operational_company))==1
        assert not frappe.db.count('Email Queue')
        from centrochange_core.finance import invoice_settings
        from centrochange_core.finance.guards import require_receivables
        frappe.set_user(f['users']['m']['name'])
        current = invoice_settings.read()
        template = frappe.copy_doc(frappe.get_doc('Sales Taxes and Charges Template',current['template']))
        template.title = 'SYNTHETIC Alternativo'
        template.insert(ignore_permissions=True)
        changed = invoice_settings.save(template.name,current['mode'],'','',current['modified'],REASON)
        assert not changed['verified']
        assert patient_billing.payment_configuration()['company'] == frappe.conf.cc_operational_company
        try:
            require_receivables(center)
            raise AssertionError('Changed taxes allowed posting before review')
        except frappe.PermissionError:
            pass
        summary['profile']='LOCAL_ONLY'
        summary['totals']=totals
    return summary


@dev_acceptance.synthetic_test
def run(percentage=50, shifts=None, *, local=False):
    require_synthetic()
    if (frappe.session.user != 'Administrator' or frappe.conf.get('mute_emails') != 1
            or frappe.db.count('Email Account') or frappe.conf.get('cc_email_booking_confirmation_enabled')
            or frappe.db.count('Company') != 1 or frappe.db.count('Branch')):
        raise RuntimeError('Fresh isolated disposable bench required')
    counts = lambda: {dt: frappe.db.count(dt) for dt in ('User','Patient Appointment','Sales Invoice',
        'Purchase Invoice','GL Entry','Payment Entry','Branch','Email Queue')}
    before = counts()
    clock = frappe.flags.get('cc_test_clock')
    try:
        if local:
            # Only the clock is simulated. Company, permissions and all postings use the local profile.
            original = lifecycle.now_utc
            with patch.dict(frappe.conf), patch.object(lifecycle,'now_utc',
                    lambda: frappe.flags.get('cc_test_clock') or original()):
                result = _check(percentage,shifts or {},local=True)
        else:
            with patch.dict(frappe.conf):
                result = _check(percentage,shifts)
    finally:
        frappe.set_user('Administrator')
        frappe.flags.cc_test_clock = clock
        frappe.db.rollback()
    assert counts()==before
    return dict(result,rollback=True)


def persist_demo_modes():
    """Keep the two public routes available when the disposable bench restarts."""
    import json
    from pathlib import Path
    require_synthetic()
    if (frappe.local.site != 'centrochange.local' or frappe.conf.get('cc_v1_disposable_http') != 1
            or frappe.conf.get('cc_uat_demo') != 1 or frappe.conf.get('mute_emails') != 1
            or frappe.session.user != 'Administrator' or frappe.db.count('Email Account')
            or not frappe.db.exists('Patient', {'uid': 'V1-SYNTH-0'})):
        raise RuntimeError('Monthly disposable Site required')
    mapping = {mode: 'V1 SYNTH '+mode for mode in ('sede','online')}
    for kind in mapping.values():
        assert frappe.db.get_value('Appointment Type',kind,'cc_first_meeting')
    path = Path(frappe.get_site_path('site_config.json'))
    config = json.loads(path.read_text())
    if config.get('cc_public_first_meeting_types') not in (None, mapping):
        raise RuntimeError('Unexpected public configuration')
    config['cc_public_first_meeting_types'] = mapping
    path.write_text(json.dumps(config))


def prepare_demo(percentage=50, shifts=None):
    """Persist only on a fresh, disposable monthly Site in a dedicated process."""
    if (frappe.local.site != 'centrochange.local' or frappe.conf.get('cc_v1_disposable_http') != 1
            or frappe.conf.get('cc_uat_demo') != 1 or frappe.conf.get('mute_emails') != 1
            or frappe.session.user != 'Administrator' or frappe.db.count('Company') != 1
            or any(frappe.db.count(dt) for dt in ('Branch','Patient','Sales Invoice','Email Account','Email Queue'))
            or frappe.conf.get('cc_email_booking_confirmation_enabled')):
        raise RuntimeError('Empty disposable monthly Site required')
    require_synthetic()
    frappe.in_test = True
    try:
        # The baseline also verifies that no transaction leaked out of the dry run.
        run(percentage, shifts or {})
        result = _check(percentage, shifts or {})
        frappe.set_user('Administrator')
        assert not frappe.db.count('Email Queue')
        persist_demo_modes()
        frappe.db.commit()
        return {key:result[key] for key in ('days','public','invoices','vouchers')}
    finally:
        frappe.set_user('Administrator')
        frappe.db.rollback()
