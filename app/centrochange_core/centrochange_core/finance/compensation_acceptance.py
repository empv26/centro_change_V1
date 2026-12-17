"""Synthetic #215 exercise on the disposable Frappe/ERPNext presentation clone."""
from datetime import timedelta

import frappe
from centrochange_core.finance import documents
from centrochange_core.security.lifecycle import set_membership
from centrochange_core.finance import economics as dashboard
from centrochange_core.finance import bridge, compensation, incoming, professional_economics as economics
from centrochange_core.finance.incoming_acceptance import xml
from centrochange_core.finance.patient_billing_acceptance import _forbidden, _guard, _prepare, _session


def _legacy_checks(center,professional,appointments,rule,supplier,issuer,item,expense,mode):
    """Populate immutable legacy shape while using actual ERPNext posting and cash allocation."""
    from centrochange_core.security.audit import internal_write, serialize
    reason='Collaudo proiezione storica compensi'
    def received(tag,indexes):
        snapshots=[]
        for i in indexes:
            source=bridge.capture(appointments[i],reason)['name']
            expectation=economics.capture(source,reason,rule)['name']
            assert frappe.db.get_value('CC Professional Expectation',expectation,'amount')==25
            snapshots.append(expectation)
        # The supplier can receive ordinary invoices before its professional mapping exists.
        frappe.db.set_value('Healthcare Practitioner',professional,'supplier',None)
        try:
            src=incoming.intake(center,xml(issuer,tag),reason)['name']
            incoming.bind_supplier(src,supplier,reason)
            invoice=incoming.draft(src,[item],expense,frappe.utils.today(),frappe.utils.today(),tag+'-draft',reason)['name']
            incoming.submit(invoice,reason)
            pe=incoming.pay(invoice,40,frappe.utils.today(),tag+'-pay',reason,mode_of_payment=mode,reference=tag)['payment']
        finally:
            frappe.db.set_value('Healthcare Practitioner',professional,'supplier',supplier)
        total=25*len(snapshots)
        history=dict(center=center,practitioner=professional,purchase_invoice=invoice,
            expectations_json=serialize(sorted(snapshots)),expected_known=1,expected_amount=float(total),
            received_amount=100.0,currency='EUR',state='OK' if total==100 else 'REVIEW',
            problem=None if total==100 else 'Amount Difference')
        with internal_write('cc_operation_write'):
            legacy=frappe.get_doc(dict(doctype='CC Professional Comparison',**history,
                snapshot_hash=economics.digest(history),recorded_by='Administrator')).insert(ignore_permissions=True)
        assert not legacy.statement and economics.compare(invoice,snapshots,reason)['replay']
        assert frappe.db.count('GL Entry',{'voucher_no':invoice,'is_cancelled':0})>=2
        assert frappe.db.count('GL Entry',{'voucher_no':pe,'is_cancelled':0})>=2
        return invoice,legacy.name,snapshots
    exact,old,snapshots=received('COMP215-HIST-EXACT',range(6,10))
    unclear,review,_=received('COMP215-HIST-REVIEW',[10,11])
    data=compensation.summary(center,professional)
    sessions={s['appointment']:s for s in data['sessions']}
    for i in range(6,10):
        row=sessions[appointments[i]]
        assert row['historical_billed']==25 and row['remaining']==0 and row['authorized']==0 and not row['allocation_pending']
    for i in (10,11):
        row=sessions[appointments[i]]
        assert row['historical_billed'] is None and row['remaining'] is None and row['allocation_pending']
    assert sessions[appointments[12]]['remaining']==25 and not sessions[appointments[12]]['allocation_pending']
    invoices={i['name']:i for i in data['historical_invoices']}
    assert invoices[exact]['paid']==invoices[unclear]['paid']==40
    assert invoices[exact]['billed']==invoices[unclear]['billed']==100
    assert not invoices[exact]['allocation_pending'] and invoices[unclear]['allocation_pending']
    assert compensation.legacy_invoice_practitioner(exact)==professional
    frappe.db.set_value('Healthcare Practitioner',professional,'supplier',None)
    try:
        assert compensation.legacy_invoice_practitioner(exact)==professional
        historical_row = incoming.workspace(center, search=exact)['rows']
        assert len(historical_row)==1 and historical_row[0].issuer_kind=='practitioner'
    finally:
        frappe.db.set_value('Healthcare Practitioner',professional,'supplier',supplier)
    for i in (6,10):
        _forbidden(lambda:compensation.decide(center,professional,[{'appointment':appointments[i],'amount':1}],
                                              'Authorize',reason,'double-history-'+str(i)))
    _forbidden(lambda:economics.compare(unclear,snapshots,reason))
    assert frappe.db.get_value('CC Professional Comparison',old,'statement') in ('',None)
    assert frappe.db.get_value('CC Professional Comparison',review,'state')=='REVIEW'

def run():
    _guard()
    previous_clock = frappe.flags.get('cc_test_clock')
    frappe.db.savepoint('cc215_compensation')
    try:
        center, professional, people, services, mode, first = _prepare()
        first += timedelta(weeks=30)
        reason = 'Collaudo sintetico compensi'
        bridge.map_center(center,reason)
        supplier = bridge.map_practitioner(professional,center,reason)['supplier']
        issuer = 'SYNTHETIC-COMP-215'
        frappe.db.set_value('Supplier',supplier,'tax_id',issuer)
        item = frappe.db.get_value('Appointment Type',services[44],'cc_service_item')
        other_item = frappe.db.get_value('Appointment Type',services[39],'cc_service_item')
        frappe.db.set_value('Item',item,'is_purchase_item',1)
        rule_args = dict(center=center,practitioner=professional,service_item=None,valid_from=str(first),
            valid_to=str(first+timedelta(weeks=21)),basis='Fixed Amount',value=25,currency='EUR',request_key='comp215-flat',reason=reason,
            unpaid_policy='Paid Only',periodicity='Monthly')
        rule = economics.configure_rule(**rule_args)
        assert economics.configure_rule(**rule_args)['replay']
        assert not rule['replay']
        _forbidden(lambda:economics.configure_rule(**rule_args,company_view=1))
        economics.configure_rule(**{**rule_args,'service_item':other_item,'value':30,'request_key':'comp215-item',
                                    'unpaid_policy':'Include Unpaid','suggestion_threshold':1})
        appointments = [_session(people[0],professional,center,services[44],first+timedelta(days=i*7),'fee-'+str(i))
                        for i in range(20)]
        extra = _session(people[1],professional,center,services[39],first+timedelta(weeks=21),'fee-special')
        latest = first + timedelta(weeks=19)
        scope = dict(center=center,practitioner=professional,start=str(first),end=str(latest))
        data = compensation.summary(**scope)
        assert data['totals']['performed'] == data['totals']['unpaid_sessions'] == 20
        assert data['totals']['theoretical'] == data['totals']['remaining'] == data['totals']['deferred'] == 500
        by_session = dashboard.dashboard(center,first,latest,practitioner=professional)['documents']
        assert sum(r['amount'] for r in by_session if r['measure']=='theoretical' and r['name'] in appointments)==500
        assert data['totals']['suggested'] == data['totals']['authorized'] == 0
        assert next(r for r in compensation.summary(center,professional)['sessions'] if r['appointment']==extra)['theoretical']==30
        _forbidden(lambda:economics.configure_rule(**{**rule_args,'service_item':item,'request_key':'comp215-reprice','value':31}))
        def decide(lines,action,key):
            return compensation.decide(center,professional,lines,action,reason,key)
        def select(index,amount):
            return dict(appointment=appointments[index],amount=amount)
        all_lines = [dict(appointment=name,amount=25) for name in appointments]
        batch = (center,professional,all_lines,'Defer',reason,'comp215-defer')
        deferred = compensation.decide(*batch,company_view=1)
        assert deferred['name'] and compensation.decide(*batch,company_view=1)['replay']
        _forbidden(lambda:compensation.decide(*batch))
        selected = [select(i,25) for i in range(3)] + [select(3,10)]
        statement = decide(selected,'Authorize','comp215-auth')
        name = statement['name']
        assert decide(selected,'Authorize','comp215-auth')['replay']
        _forbidden(lambda:compensation.decide(center,professional,selected,'Authorize',reason,'comp215-auth',company_view=1))
        _forbidden(lambda:decide([select(0,1)],'Authorize','comp215-excess'))
        _forbidden(lambda:decide([select(4,5)],'Authorize','comp215-auth'))
        remain = compensation.summary(center,professional,start=str(latest+timedelta(days=1)),
                                      end=str(latest+timedelta(days=2)),include_carryover=1)
        ours = [r for r in remain['sessions'] if r['appointment'] in appointments]
        assert sum(r['remaining'] for r in ours)==415 and all(r['carryover'] for r in ours)
        assert decide([{**select(3,16),'adjustment':1}],'Authorize','comp215-adjusted')['name']
        assert not any(r['remaining'] for r in compensation.summary(**scope)['sessions'] if r['appointment'] in appointments[:4])
        # Projection before publication is scoped to the current professional; draft statements remain private to management.
        pro_user=frappe.db.get_value('Healthcare Practitioner',professional,'user_id')
        second_user='luca.ferretti@presentation.example.invalid'
        alternate=frappe.db.get_value('Healthcare Practitioner',{'user_id':second_user},'name')
        if not alternate:
            alternate=next(r for r in frappe.get_all('Healthcare Practitioner',fields=['name','user_id'],order_by='name')
                if r.user_id and r.name!=professional and 'CC Professional' in frappe.get_roles(r.user_id))
            second_user=alternate.user_id
            alternate=alternate.name
        frappe.set_user(pro_user)
        assert name not in {r['name'] for r in compensation.summary(center)['statements']}
        _forbidden(lambda:compensation.summary(center,alternate))
        _forbidden(lambda:decide([select(4,10)],'Authorize','comp215-pro'))
        frappe.set_user('Administrator')
        assert not compensation.publish(name,reason)['replay'] and compensation.publish(name,reason)['replay']
        # Source amount differs from the approved 85 EUR. The received 100 EUR is preserved and requires explicit review.
        source = incoming.intake(center,xml(issuer,'COMP215-SYNTHETIC'),reason)['name']
        incoming.bind_supplier(source,supplier,reason)
        company=frappe.db.get_value('Branch',center,'cc_company')
        expense=frappe.db.get_value('Company',company,'default_expense_account')
        invoice=incoming.draft(source,[item],expense,frappe.utils.today(),frappe.utils.today(),'comp215-invoice',reason)['name']
        _forbidden(lambda:incoming.submit(invoice,reason))
        assert compensation.match_invoice(name,invoice,reason)['difference'] == 15
        _forbidden(lambda:incoming.submit(invoice,reason))
        assert compensation.match_invoice(name,invoice,reason,1)['accepted']
        assert compensation.match_invoice(name,invoice,reason,1)['replay']
        incoming.submit(invoice,reason)
        assert frappe.db.count('GL Entry', {'voucher_type':'Purchase Invoice','voucher_no':invoice,'is_cancelled':0})>=2
        paid=incoming.pay(invoice,40,frappe.utils.today(),'comp215-paid',reason,reference='SYNTHETIC-COMP-PAY',mode_of_payment=mode)
        assert paid and frappe.db.get_value('Purchase Invoice',invoice,'outstanding_amount')==60
        today = frappe.utils.getdate()
        facts = dashboard.dashboard(center,today,today,practitioner=professional)['documents']
        def posted(measure,reference):
            return sum(r['amount'] for r in facts if r['measure']==measure and r['name']==reference)
        assert posted('authorized',name)==85 and posted('purchase',invoice)==100 and posted('supplier_due',invoice)==60
        assert posted('professional_paid',paid['payment'])==40
        all_facts = dashboard.dashboard(center,today,today)['documents']
        assert not any(r['measure']=='overhead' and r['name']==invoice for r in all_facts)
        frappe.set_user(pro_user)
        private=compensation.summary(center)
        document=next(s for s in private['statements'] if s['name']==name)
        assert document['paid']==40 and document['billed']==100 and document['difference']==15 and len(document['payments'])==1
        assert all(r['appointment'] in {s['appointment'] for s in private['sessions']} for r in document['lines'])
        assert not private['can_write'] and not private['invoice_options'] and document['file_available']
        try:
            compensation.original(name)
            assert frappe.local.response.type=='download' and 'COMP215-SYNTHETIC' in str(frappe.local.response.filecontent)
        finally:
            for field in ('type','filename','filecontent'):
                frappe.local.response.pop(field,None)
        _forbidden(lambda:frappe.get_doc('Purchase Invoice',invoice).check_permission('read'))
        frappe.set_user(second_user)
        _forbidden(lambda:compensation.summary(center,professional))
        _forbidden(lambda:compensation.original(name))
        assert name not in {r['name'] for r in compensation.summary(center)['statements']}
        frappe.set_user('Administrator')
        def user_with_role(email,role):
            user = frappe.get_doc({'doctype':'User','email':email,'first_name':'Collaudo',
                'send_welcome_email':0,'roles':[{'role':role}]}).insert(ignore_permissions=True).name
            set_membership(user,center,1,reason)
            return user
        secretary=user_with_role('comp-secretariat@finance215.example.invalid','CC Secretariat')
        accountant=user_with_role('comp-accountant@finance215.example.invalid','CC Accountant')
        frappe.set_user(secretary)
        assert compensation.summary(center,professional)['can_write']
        assert decide([select(5,5)],'Authorize','comp215-secretary')['name']
        frappe.set_user(accountant)
        assert documents.detail(center,'Purchase Invoice',invoice)['name']==invoice
        assert incoming.workspace(center,search='COMP215-SYNTHETIC')['rows']
        _forbidden(lambda:compensation.summary(center,professional))
        _forbidden(lambda:decide([select(5,5)],'Authorize','comp215-accountant'))
        frappe.set_user('Administrator')
        _legacy_checks(center,professional,appointments,rule['name'],supplier,issuer,item,expense,mode)
        return dict(status='PASS',performed_unpaid=20,theoretical=500,authorized_statement=85,
                    received_invoice=100,paid=40,outstanding=60,carried_forward=415,
                    checks=['effective service rate','no historical repricing','deferral and carryover',
                    'partial approval and adjustment','replay and duplicate prevention','private publication',
                    'supplier mismatch review','native GL and payment references','peer isolation',
                    'management and personal roles','secretariat partial authorization','accountant read-only invoice','exact legacy allocation','ambiguous legacy allocation held','historical native PI and PE'])
    finally:
        frappe.set_user('Administrator')
        frappe.flags.cc_test_clock=previous_clock
        frappe.db.rollback(save_point='cc215_compensation')
