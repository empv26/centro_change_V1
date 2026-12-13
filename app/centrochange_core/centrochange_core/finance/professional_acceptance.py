"""Synthetic parametric economics and deterministic queue runtime regression."""
from datetime import timedelta
import frappe
from centrochange_core.security import dev_acceptance as security
from centrochange_core.finance import incoming_acceptance,receivables_acceptance,professional_economics as economics,admin_queue as queue
from centrochange_core.operations.lifecycle import now_utc


def checks(fixture):
    result=incoming_acceptance.checks(fixture);reject=receivables_acceptance.rejected
    frappe.set_user('Administrator');center=fixture['center'];prac=fixture['prac1']
    sources=frappe.get_all('CC Economic Source Link',filters={'center':center,'performed':1,'economic_state':'Due'},fields=['name','appointment','operational_paid'])
    paid=next(s for s in sources if economics.patient_paid(frappe.get_doc('CC Economic Source Link',s.name)))
    unpaid=next(s for s in sources if not economics.patient_paid(frappe.get_doc('CC Economic Source Link',s.name)))
    assert frappe.db.get_single_value('CC Finance Settings','unpaid_compensation_policy')==economics.POLICY
    args=dict(center=center,practitioner=prac,service_item='CC SYNTHETIC SESSION',valid_from='2099-01-01',basis='Fixed Amount',value=100,currency='EUR',request_key='synthetic-compensation-100',reason='Synthetic explicitly configured test rate')
    rule=economics.configure_rule(**args)['name']
    assert economics.configure_rule(**args)['replay']
    reject(lambda:economics.configure_rule(**{**args,'value':101}))
    unpaid_expected=economics.capture(unpaid.name,'Synthetic unpaid earned compensation',rule)
    expected=economics.capture(paid.name,'Synthetic paid earned compensation',rule)
    assert unpaid_expected['state']==expected['state']=='OK'
    assert unpaid_expected['amount']==expected['amount']==100
    assert economics.capture(paid.name,'Synthetic paid expectation replay',rule)['replay']
    result.append('earned amount survives missing threshold and the patient payment state')
    doc=frappe.get_doc('CC Compensation Rule',rule);doc.value=999;reject(lambda:doc.save(ignore_permissions=True))
    reject(lambda:frappe.delete_doc('CC Professional Expectation',expected['name'],ignore_permissions=True))
    result.append('rule and historical professional expectation cannot be rewritten or deleted through generic APIs')
    native=frappe.get_all('Purchase Invoice',filters={'cc_center':center,'docstatus':1,'is_return':0},pluck='name')[0]
    reject(lambda:economics.compare(native,[expected['name'],expected['name']],'Synthetic duplicate source'))
    assert len(economics.position(center,prac)['sessions']) >= 2
    result.append('administrative position retains immutable source-level facts')
    first=queue.refresh(center,'Synthetic condition detection');assert first['conditions']>0
    assert not queue.refresh(center,'Synthetic condition replay')['changed']
    items=queue.list_items(center);assert any(i.exception_type=='Incoming Invoice Review' for i in items)
    name=next(i.name for i in items if i.exception_type=='Incoming Invoice Review')
    due=now_utc().replace(tzinfo=None)+timedelta(days=2)
    managed=queue.manage(name,1,'Synthetic work assignment',assignee=fixture['secretary'],due_at=due,defer_until=due)
    assert managed['state']=='Deferred' and queue.manage(name,1,'Synthetic management replay',assignee=fixture['secretary'],due_at=due,defer_until=due)['replay']
    assert not queue.refresh(center,'Synthetic deferred condition remains')['changed']
    prior=frappe.flags.get('cc_test_clock');frappe.flags.cc_test_clock=now_utc()+timedelta(days=3)
    queue.refresh(center,'Synthetic defer expiry');assert frappe.db.get_value('CC Admin Exception',name,'state')=='Assigned'
    frappe.flags.cc_test_clock=prior
    reject(lambda:queue.manage(items[0].name,1,'Synthetic unauthorized assignee',assignee=fixture['pro1']))
    reject(lambda:frappe.get_doc('CC Admin Exception',items[0].name).save(ignore_permissions=True))
    queue.catch_up()
    assert frappe.session.user=='Administrator'
    result.append('administrative conditions dedupe; audited assign priority due defer expiry and auto-close retain source truth; scheduler restores principal')
    for actor in (fixture['pro1'],fixture['pro2'],'accountant.cc-regression@example.invalid'):
        frappe.set_user(actor)
        reject(lambda:economics.capture(paid.name,'Unauthorized economics mutation',rule))
        reject(lambda:queue.refresh(center,'Unauthorized queue mutation'))
        if actor.startswith('accountant'):
            assert queue.list_items(center)
            frappe.get_doc('CC Professional Expectation',expected['name']).check_permission('read')
        else:
            reject(lambda:queue.list_items(center));reject(lambda:economics.position(center,prac))
            for dt,n in [('CC Compensation Rule',rule),('CC Professional Expectation',expected['name']),('CC Admin Exception',items[0].name)]:
                reject(lambda:frappe.get_doc(dt,n).check_permission('read'))
        result.append('professional and read-only accountant professional economics and admin work mutation boundaries')
    frappe.set_user('Administrator')
    from centrochange_core.finance.threshold_acceptance import checks as threshold_checks
    result.extend(threshold_checks(fixture))
    return result


def run():
    previous=frappe.flags.get('cc_test_clock')
    try:return security.run(extra_checks=checks)
    finally:frappe.flags.cc_test_clock=previous
