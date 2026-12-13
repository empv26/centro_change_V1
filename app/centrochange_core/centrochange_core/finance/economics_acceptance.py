"""Finance dashboard contracts against posted synthetic GL and line sources."""
from datetime import timedelta
from decimal import Decimal
import frappe
from centrochange_core.finance import economics, patient_billing
from centrochange_core.finance.patient_billing_acceptance import _guard, _prepare, _session, _native_totals


def run():
    _guard()
    frappe.db.savepoint('cc215_management_projection')
    original_clock = frappe.flags.get('cc_test_clock')
    try:
        venue, pro, patients, services, mode, start = _prepare()
        day = frappe.utils.getdate()
        prior = economics.dashboard('*', day, day)
        sessions = [_session(patients[0],pro,venue,services[rate],start+timedelta(weeks=60+i),'dashboard-'+str(i))
                    for i,rate in enumerate((44,39,44,39))]
        result = patient_billing.process(patients[0], venue, 'payment_and_invoice', sessions,
            'cc215-dashboard-166','Prova di quadratura', posting_date=day, mode_of_payment=mode)
        assert _native_totals(result['invoice'])==166
        after=economics.dashboard('*',day,day)
        for key in ('revenue','collected'):
            assert after['totals'][key]-prior['totals'][key]==Decimal('166.00'), key
        facts = after['documents']
        for measure, refs in (('revenue',[result['invoice']]),('collected',result['payments'])):
            assert sum(r['amount'] for r in facts if r['measure']==measure and r['name'] in refs)==166
            assert sum(r['amount'] for r in economics.dashboard(venue,day,day,practitioner=pro)['documents']
                       if r['measure']==measure and r['name'] in refs)==166
        assert after['totals']['receivables']==prior['totals']['receivables']
        assert after['totals']['operating_due']==prior['totals']['operating_due']
        return {'result':'PASS','native_revenue':166,'native_cash':166,'open_after':0}
    finally:
        frappe.flags.cc_test_clock=original_clock
        frappe.db.rollback(save_point='cc215_management_projection')


def check_multisite(invoice, reason):
    """Both local finance operators see their own lines and no mixed-document total."""
    from centrochange_core.security.lifecycle import set_membership
    from collections import defaultdict
    _guard()
    invoice_doc = frappe.get_doc('Sales Invoice', invoice)
    expected = defaultdict(dict)
    for line in invoice_doc.items:
        venue = frappe.db.get_value('CC Economic Source Link', line.cc_economic_source, 'center')
        expected[venue][line.cc_economic_source] = Decimal(str(line.net_amount))
    assert len(expected) == 2
    for index, (venue, lines) in enumerate(expected.items()):
        viewer = frappe.get_doc({'doctype':'User', 'email':f'local-dashboard-{index}@example.invalid',
            'first_name':'Collaudo sede', 'send_welcome_email':0, 'roles':[{'role':'CC Finance'}]}).insert().name
        set_membership(viewer, venue, 1, reason)
        try:
            frappe.set_user(viewer)
            day = invoice_doc.posting_date
            results = economics.dashboard('*', day, day)['documents']
            source_ids = {name for by_site in expected.values() for name in by_site}
            seen = {r['name']:r['amount'] for r in results if r['type']=='CC Economic Source Link'
                    and r['name'] in source_ids and r['measure']=='revenue'}
            assert seen == lines
            assert not any(r['name'] == invoice for r in results)
        finally:
            frappe.set_user('Administrator')
