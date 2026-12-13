"""Native Bank Account configuration and protection of retained banking history."""
import frappe
from centrochange_core.security.audit import atomic,append,internal_write
from centrochange_core.security.lifecycle import lock
from centrochange_core.finance.guards import require_finance_manager,require_synthetic

SOURCE_FIELDS=('bank_account','company','currency','date','deposit','withdrawal','description','reference_number',
    'transaction_id','party_type','party','cc_center','cc_source_key','cc_source_hash')


@frappe.whitelist(methods=['POST'])
@atomic
def configure_bank(center,reason,account=None):
    lock(); require_finance_manager(); company=require_synthetic()
    branch=frappe.get_doc('Branch',center,for_update=True)
    if branch.cc_company!=company:
        frappe.throw('Configura prima i conti contabili nativi della sede.')
    existing=branch.cc_bank_account
    if existing and (not account or frappe.db.get_value('Bank Account',existing,'account')==account):
        return {'bank_account':existing,'replay':True}
    if not account:
        parent=frappe.db.get_value('Account',{'company':company,'root_type':'Asset','is_group':1,'parent_account':['is','not set']},'name')
        account=frappe.get_doc({'doctype':'Account','account_name':'CC DEV BANK '+center,'company':company,
            'parent_account':parent,'account_type':'Bank','account_currency':'EUR','is_group':0}).insert(ignore_permissions=True).name
    chart=frappe.get_doc('Account',account)
    if chart.company!=company or chart.is_group or chart.disabled or chart.account_type!='Bank':
        frappe.throw('Serve un conto bancario contabile attivo della società demo.')
    bank='CC SYNTHETIC BANK'
    if not frappe.db.exists('Bank',bank):
        frappe.get_doc({'doctype':'Bank','bank_name':bank}).insert(ignore_permissions=True)
    with internal_write('cc_accounting_write'):
        native=frappe.get_doc({'doctype':'Bank Account','account_name':'CC DEV '+center,'bank':bank,
            'account':account,'is_company_account':1,'company':company,'cc_center':center}).insert(ignore_permissions=True)
    with internal_write('cc_finance_mapping_write'):
        frappe.db.set_value('Branch',center,'cc_bank_account',native.name)
    append('CENTER_BANK_CONFIGURED','Branch',center,{'bank_account':existing},{'bank_account':native.name,'account':account},reason)
    return {'bank_account':native.name,'replay':False}


def protected(doc,method=None):
    if not frappe.flags.get('cc_accounting_write'):
        frappe.throw('Le modifiche bancarie richiedono il servizio nativo tracciato.',frappe.PermissionError)
    old=doc.get_doc_before_save()
    def normalized(field,value):
        if field=='date':
            return str(frappe.utils.getdate(value))
        if field in ('deposit','withdrawal'):
            return frappe.utils.flt(value,2)
        return str(value or '')
    if old and doc.doctype=='Bank Transaction' and any(normalized(field,doc.get(field))!=normalized(field,old.get(field)) for field in SOURCE_FIELDS):
        frappe.throw('La fonte del movimento importato non può essere modificata.')
    if old and doc.doctype=='Bank Account' and any(doc.get(f)!=old.get(f) for f in ('cc_center','account','company','bank')):
        frappe.throw('La correzione dei conti bancari deve conservare i riferimenti storici.')
