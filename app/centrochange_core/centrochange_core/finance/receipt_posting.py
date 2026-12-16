"""One native Payment Entry per operational receipt; allocate its existing credit to invoices."""
from collections import defaultdict
import json

import frappe
from centrochange_core.finance.guards import require_receivables, require_session_scope
from centrochange_core.finance.native_adapter import payment_mode_account
from centrochange_core.security.audit import append, internal_write
from centrochange_core.security.guards import current_rows


def _net_receipts(patient, center):
    rows = current_rows('CC Operational Receipt', {'patient': patient, 'center': center},
                        fields=['name', 'allocations'])
    allocations = {r.name: json.loads(r.allocations) for r in rows}
    reversed_names = {a['reversal_of'] for entries in allocations.values() for a in entries if a.get('reversal_of')}
    return {key: entries for key, entries in allocations.items() if key not in reversed_names and
            entries and all(not a.get('reversal_of') and a['cents'] > 0 for a in entries)}


def _receivable_account(customer, company):
    """Use ERPNext's party, party group and company defaults for this stored customer only."""
    group = frappe.db.get_value('Customer', customer, 'customer_group')
    for kind, name in (('Customer', customer), ('Customer Group', group)):
        if name:
            account = frappe.db.get_value('Party Account', {'parenttype':kind, 'parent':name, 'company':company}, 'account')
            if account:
                return account
    return frappe.db.get_value('Company', company, 'default_receivable_account')


def posting_prerequisite(receipt, customer):
    """Missing native mappings leave cash received operationally visible for later posting."""
    company = require_receivables(receipt.center)
    branch = frappe.db.get_value('Branch',receipt.center,['cc_company','cc_cost_center'],as_dict=True)
    if not branch or not branch.cc_company or not branch.cc_cost_center:
        return 'Configura la società e il centro di costo della sede.'
    if branch.cc_company != company:
        frappe.throw('La società della sede non corrisponde al profilo di test.',frappe.PermissionError)
    if not customer:
        return 'Collega un intestatario fiscale al paziente.'
    if not frappe.db.get_value('Mode of Payment Account',{'parent':receipt.mode_of_payment,'company':company},
                               'default_account'):
        return 'Associa il metodo di pagamento a un conto banca o cassa nella configurazione Finance.'
    if not _receivable_account(customer, company):
        return 'Configura il conto crediti della società o dell’intestatario.'
    return None


def post_new_receipt(receipt_name, reason):
    """Called under the closure/receipt lock and scope, also for authorized professionals."""
    receipt = frappe.get_doc('CC Operational Receipt', receipt_name)
    customer = frappe.db.get_value('Patient',receipt.patient,'customer',for_update=True)
    missing = posting_prerequisite(receipt,customer)
    if missing:
        append('RECEIPT_POSTING_PENDING', receipt.doctype, receipt.name, None,
               {'customer':customer,'missing':missing},reason)
        return {'payment':None,'pending':True,'missing':missing}
    return {'payment':native_payment(receipt,customer,reason).name,'pending':False}


def native_payment(receipt, customer, reason):
    company = require_receivables(receipt.center)
    entries = json.loads(receipt.allocations)
    require_session_scope(receipt.center, company, [a['appointment'] for a in entries], patient=receipt.patient)
    existing = frappe.db.get_value('Payment Entry', {'cc_operational_receipt': receipt.name}, 'name', for_update=True)
    if existing:
        payment = frappe.get_doc('Payment Entry', existing, for_update=True)
        if payment.docstatus != 1 or payment.party != customer or payment.company != company or payment.cc_center != receipt.center:
            frappe.throw('Verifica il pagamento nativo già collegato a questo incasso.')
        return payment
    original = frappe.db.get_value('CC Audit Event', {'event_type':'RECEIPT_POSTING_PENDING',
        'reference_name':receipt.name}, 'after_state', for_update=True)
    original_customer = json.loads(original).get('customer') if original else None
    if original_customer and original_customer != customer:
        frappe.throw('L’intestatario fiscale è cambiato dopo l’incasso: verifica e rettifica la posizione.')
    branch = frappe.get_doc('Branch', receipt.center)
    if branch.cc_company != company or not branch.cc_cost_center:
        frappe.throw('Configura società e centro di costo della sede prima della registrazione contabile.')
    account = payment_mode_account(receipt.mode_of_payment, company)
    receivable = _receivable_account(customer, company)
    details = frappe.db.get_value('Account', receivable,
        ['company','account_type','account_currency','is_group','disabled'], as_dict=True) if receivable else None
    from erpnext.accounts.party import get_party_gle_currency
    if (not details or details.company != company or details.account_type != 'Receivable'
            or details.account_currency != 'EUR' or details.is_group or details.disabled
            or get_party_gle_currency('Customer', customer, company) not in (None, '', 'EUR')):
        frappe.throw('Verifica il conto crediti EUR dell’intestatario fiscale.')
    amount = sum(a['cents'] for a in entries) / 100
    if amount <= 0:
        frappe.throw('Seleziona un incasso originale con importo positivo.')
    payment = frappe.get_doc({'doctype': 'Payment Entry', 'company': company, 'payment_type': 'Receive',
        'posting_date': receipt.receipt_date, 'party_type': 'Customer', 'party': customer, 'paid_from': receivable,
        'paid_from_account_currency': 'EUR', 'paid_from_account_type': details.account_type,
        'paid_to': account, 'paid_to_account_currency': 'EUR',
        'paid_to_account_type': frappe.db.get_value('Account', account, 'account_type'),
        'source_exchange_rate': 1, 'target_exchange_rate': 1, 'paid_amount': amount, 'received_amount': amount,
        'mode_of_payment': receipt.mode_of_payment, 'cost_center': branch.cc_cost_center, 'cc_center': receipt.center,
        'cc_operational_receipt': receipt.name, 'reference_no': receipt.name, 'reference_date': receipt.receipt_date})
    with internal_write('cc_accounting_write'):
        payment.flags.ignore_permissions = True
        payment.insert(ignore_permissions=True)
        payment.submit()
    append('OPERATIONAL_RECEIPT_POSTED', payment.doctype, payment.name, None,
           {'receipt': receipt.name, 'amount': amount}, reason)
    return payment


def allocate(payment, invoice, cents, reason):
    """ERPNext's native invoice allocation reposts payment ledger references, never cash."""
    if payment.party != invoice.customer or payment.company != invoice.company or payment.paid_from != invoice.debit_to:
        frappe.throw('L’anticipo non corrisponde a intestatario, società o conto crediti della fattura.')
    previous = sum(frappe.utils.flt(r.allocated_amount, 2) for r in payment.references
                   if r.reference_doctype == invoice.doctype and r.reference_name == invoice.name)
    amount = frappe.utils.flt(cents / 100 - previous, 2)
    if amount == 0:
        return
    if amount < 0 or amount > payment.unallocated_amount or amount > invoice.outstanding_amount:
        frappe.throw('L’importo attribuito supera il residuo dell’incasso o della fattura.')
    from erpnext.accounts.utils import reconcile_against_document
    allocation = frappe._dict(voucher_type='Payment Entry', voucher_no=payment.name, account=payment.paid_from,
        party_type='Customer', party=invoice.customer, against_voucher_type='Sales Invoice',
        against_voucher=invoice.name, allocated_amount=amount, unadjusted_amount=payment.unallocated_amount,
        grand_total=invoice.grand_total, outstanding_amount=invoice.outstanding_amount,
        difference_amount=0, exchange_rate=1, precision=2)
    with internal_write('cc_accounting_write'):
        reconcile_against_document([allocation])
    invoice.reload()
    append('OPERATIONAL_RECEIPT_ALLOCATED', 'Payment Entry', payment.name, None,
           {'invoice': invoice.name, 'amount': amount}, reason)


def apply_to_invoice(invoice, reason):
    if invoice.is_return:
        return []
    groups = defaultdict(set)
    for row in invoice.items:
        source = frappe.db.get_value('CC Economic Source Link', row.cc_economic_source,
                                     ['patient', 'center', 'appointment'], as_dict=True, for_update=True)
        groups[source.patient, source.center].add(source.appointment)
    posted = []
    for (patient, center), appointments in groups.items():
        for receipt, entries in _net_receipts(patient, center).items():
            amount = sum(x['cents'] for x in entries if x['appointment'] in appointments)
            if amount:
                payment = native_payment(frappe.get_doc('CC Operational Receipt', receipt), invoice.customer, reason)
                allocate(payment, invoice, amount, reason)
                posted.append(payment.name)
    return posted


def cancel_receipt_payment(receipt, reason):
    payment = frappe.db.get_value('Payment Entry', {'cc_operational_receipt': receipt}, 'name', for_update=True)
    if payment:
        doc = frappe.get_doc('Payment Entry', payment, for_update=True)
        center = frappe.db.get_value('CC Operational Receipt', receipt, 'center', for_update=True)
        if not center or doc.cc_center != center or doc.company != require_receivables(center):
            frappe.throw('Pagamento estraneo alla società abilitata.', frappe.PermissionError)
        if doc.docstatus != 1:
            frappe.throw('Verifica lo stato del movimento contabile collegato prima della rettifica.')
        with internal_write('cc_accounting_write'):
            doc.flags.ignore_permissions = True
            doc.cancel()
        append('OPERATIONAL_PAYMENT_CANCELLED', doc.doctype, doc.name, {'receipt': receipt}, {'docstatus': 2}, reason)
    return payment
