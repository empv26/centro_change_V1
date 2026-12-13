"""Accounting master lookup is scoped without opening clinical master access."""
import frappe
from centrochange_core.security.guards import current_rows,centers,is_manager,names_condition
from centrochange_core.finance.guards import allowed


def master_names(doctype,user=None):
    if not allowed(user):
        return []
    scopes=centers(user) or ['']
    if doctype=='Customer':
        patients=current_rows('CC Patient Assignment',{'center':['in',scopes]},pluck='patient')
        names=current_rows('Patient',{'name':['in',patients or ['']]},pluck='customer')
        names+=current_rows('CC Economic Source Link',{'center':['in',scopes]},pluck='customer')
    elif doctype=='Supplier':
        users=current_rows('CC Center Membership',{'center':['in',scopes]},pluck='user')
        names=current_rows('Healthcare Practitioner',{'user_id':['in',users or ['']]},pluck='supplier')
        names+=current_rows('CC Economic Source Link',{'center':['in',scopes]},pluck='supplier')
        names+=current_rows('CC Incoming Invoice',{'center':['in',scopes]},pluck='supplier')
    elif doctype=='Account':
        companies=current_rows('Branch',{'name':['in',scopes]},pluck='cc_company')
        names=current_rows('Account',{'company':['in',[c for c in companies if c] or ['']]},pluck='name')
    else:
        names=current_rows('Branch',{'name':['in',scopes]},pluck='cc_cost_center')
    return list({name for name in names if name})


def master_query(doctype,user=None):
    return '' if is_manager(user) else names_condition(doctype,master_names(doctype,user))


def master_permission(doc,user=None,ptype=None):
    return True if is_manager(user) else bool(ptype in ('read','select') and doc.name in master_names(doc.doctype,user))


def customer_query(user=None):
    return master_query('Customer',user)


def supplier_query(user=None):
    return master_query('Supplier',user)


def cost_center_query(user=None):
    return master_query('Cost Center',user)


def transaction_names(doctype,user=None):
    if not allowed(user):
        return []
    scopes=centers(user) or ['']
    if doctype in ('Purchase Invoice','Bank Transaction','Bank Account'):
        return current_rows(doctype,{'cc_center':['in',scopes]},pluck='name')
    # A header center alone cannot authorize a cumulative document spanning multiple venues.
    sales = frappe.db.sql('''select p.name from `tabSales Invoice` p where p.cc_center in %(scopes)s
        and not exists (select 1 from `tabSales Invoice Item` i left join `tabCC Economic Source Link` s
        on s.name=i.cc_economic_source where i.parent=p.name and (s.center is null or s.center not in %(scopes)s))''',
        {'scopes':tuple(scopes)}, pluck=True)
    if doctype == 'Sales Invoice':
        return sales
    payments = frappe.db.sql('''select pe.name from `tabPayment Entry` pe where pe.cc_center in %(scopes)s
        and not exists (select 1 from `tabPayment Entry Reference` r where r.parent=pe.name and
        r.reference_doctype='Sales Invoice' and r.reference_name not in %(sales)s)''',
        {'scopes':tuple(scopes),'sales':tuple(sales or [''])}, pluck=True)
    if doctype == 'Payment Entry':
        return payments
    purchases=current_rows('Purchase Invoice',{'cc_center':['in',scopes]},pluck='name')
    return current_rows(doctype,{'voucher_no':['in',sales+purchases+payments or ['']]},pluck='name')


def transaction_permission(doc,user=None,ptype=None):
    return True if is_manager(user) else bool(ptype in ('read','select','print','report','export') and doc.name in transaction_names(doc.doctype,user))


def sales_invoice_query(user=None):
    return '' if is_manager(user) else names_condition('Sales Invoice',transaction_names('Sales Invoice',user))


def payment_entry_query(user=None):
    return '' if is_manager(user) else names_condition('Payment Entry',transaction_names('Payment Entry',user))


def gl_entry_query(user=None):
    return '' if is_manager(user) else names_condition('GL Entry',transaction_names('GL Entry',user))


def payment_ledger_query(user=None):
    return '' if is_manager(user) else names_condition('Payment Ledger Entry',transaction_names('Payment Ledger Entry',user))


def account_query(user=None):
    return master_query("Account",user)


def bank_transaction_query(user=None):
    return '' if is_manager(user) else names_condition('Bank Transaction',transaction_names('Bank Transaction',user))


def bank_account_query(user=None):
    return '' if is_manager(user) else names_condition('Bank Account',transaction_names('Bank Account',user))


def purchase_invoice_query(user=None):
    return '' if is_manager(user) else names_condition('Purchase Invoice',transaction_names('Purchase Invoice',user))
