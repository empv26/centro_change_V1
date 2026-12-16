"""Operational labels on native accounts. Posted documents keep their original links."""
from collections import Counter, defaultdict

import frappe

from centrochange_core.finance.guards import require_finance, require_finance_manager, require_payables
from centrochange_core.finance.payable_source import required_text
from centrochange_core.security.audit import append, atomic
from centrochange_core.security.lifecycle import lock

# Only exact, semantically equivalent native leaves can acquire a default alias.
EXPENSES = {
    'Compensi professionisti': (), 'Affitti': ('Office Rent',), 'Utenze': ('Utility Expenses',),
    'Pulizie': (), 'Materiali di consumo': (), 'Software e abbonamenti': (),
    'Commercialisti e consulenze': (), 'Marketing': ('Marketing Expenses',),
    'Manutenzioni': ('Office Maintenance Expenses',), 'Altre spese': ('Miscellaneous Expenses',),
}
METHODS = {'cash': 'Contanti', 'contanti': 'Contanti', 'credit card': 'POS', 'card': 'POS',
           'pos': 'POS', 'wire transfer': 'Bonifico', 'bank transfer': 'Bonifico', 'bonifico': 'Bonifico',
           'bank draft': 'Effetto bancario', 'cheque': 'Assegno'}


def expense_parent(company):
    groups = frappe.get_all('Account', filters={'company': company, 'root_type': 'Expense',
        'is_group': 1, 'disabled': 0}, fields=['name', 'account_name', 'parent_account'], order_by='lft')
    return next((g.name for g in groups if g.account_name in ('Indirect Expenses', 'Costi indiretti')),
                next((g.name for g in groups if not g.parent_account), None))


def native_leaf(company, title, parent):
    return frappe.get_doc({'doctype': 'Account', 'company': company, 'account_name': title,
        'parent_account': parent, 'is_group': 0, 'cc_expense_label': title}).insert(ignore_permissions=True)


def install():
    from frappe.custom.doctype.custom_field.custom_field import create_custom_fields
    create_custom_fields({'Account': [
        {'fieldname': 'cc_expense_label', 'label': 'Categoria di spesa', 'fieldtype': 'Data', 'read_only': 1, 'no_copy': 1},
        {'fieldname': 'cc_expense_inactive', 'label': 'Categoria di spesa disattivata', 'fieldtype': 'Check', 'read_only': 1, 'no_copy': 1},
    ], 'Mode of Payment Account': [
        {'fieldname': 'cc_payment_label', 'label': 'Nome operativo del metodo', 'fieldtype': 'Data', 'read_only': 1, 'no_copy': 1},
    ]})
    from centrochange_core.dev_bootstrap import COMPANY
    if frappe.conf.get('cc_synthetic_dev') != 1 or not frappe.db.exists('Company', COMPANY):
        return
    parent = expense_parent(COMPANY)
    if not parent or not frappe.db.exists('Branch', {'cc_company': COMPANY}):
        return
    for title, aliases in EXPENSES.items():
        for account_name in (title, *aliases):
            account = frappe.db.get_value('Account', {'company': COMPANY, 'account_name': account_name},
                ['name', 'is_group', 'disabled', 'root_type', 'cc_expense_label'], as_dict=True)
            if account:
                if not account.cc_expense_label and not account.disabled and not account.is_group and account.root_type == 'Expense':
                    frappe.db.set_value('Account', account.name, 'cc_expense_label', title)
                break
        else:
            if not frappe.db.exists('Account', {'company': COMPANY, 'cc_expense_label': title}):
                native_leaf(COMPANY, title, parent)


def categories(company, include_inactive=False):
    filters = {'company': company, 'root_type': 'Expense', 'is_group': 0, 'disabled': 0,
               'cc_expense_label': ['is', 'set']}
    if not include_inactive:
        filters['cc_expense_inactive'] = 0
    return [{'name': r.name, 'label': r.cc_expense_label, 'active': not r.cc_expense_inactive,
             'modified': str(r.modified)} for r in frappe.get_all('Account', filters=filters,
            fields=['name', 'cc_expense_label', 'cc_expense_inactive', 'modified'], order_by='cc_expense_label, name')]


@frappe.whitelist(methods=['POST'])
@atomic
def save_category(center, title, reason, account=None, active=1, modified=None):
    lock()
    require_finance_manager()
    require_finance(center, True)
    company = require_payables(center)
    if frappe.db.get_value('Branch', center, 'cc_company') != company:
        frappe.throw('La configurazione della sede non è disponibile.')
    title = required_text(title, 'nome categoria', 100)
    reason = required_text(reason, 'motivo', 2000)
    if str(active) not in ('0', '1'):
        frappe.throw('Stato categoria non valido.')
    inactive = not int(active)
    existing = frappe.db.get_value('Account', {'company': company, 'cc_expense_label': title}, 'name')
    if existing and existing != account:
        frappe.throw('Esiste già una categoria con questo nome.')
    if account:
        doc = frappe.get_doc('Account', account, for_update=True)
        if doc.company != company or doc.root_type != 'Expense' or doc.is_group or doc.disabled or not doc.cc_expense_label:
            frappe.throw('Categoria non disponibile.', frappe.PermissionError)
        if str(doc.modified) != str(modified):
            frappe.throw('La categoria è cambiata. Riapri la configurazione prima di salvare.')
        before = {'label': doc.cc_expense_label, 'active': not doc.cc_expense_inactive}
        frappe.db.set_value('Account', doc.name, {'cc_expense_label': title, 'cc_expense_inactive': inactive})
    else:
        if frappe.db.exists('Account', {'company': company, 'account_name': title}):
            frappe.throw('Questo nome è già utilizzato. Scegli un nome distinto per la nuova categoria.')
        parent = expense_parent(company)
        if not parent or inactive:
            frappe.throw('La composizione dei costi della sede richiede una verifica.')
        doc = native_leaf(company, title, parent)
        before = None
    append('EXPENSE_ACCOUNT_CONFIGURED', 'Account', doc.name, before, {'label': title, 'active': not inactive}, reason)
    return categories(company, True)


def payment_label(name, kind=''):
    if name.startswith(('CC DEV PROFILE ', 'CC-MVP-', 'CC SYNTHETIC')):
        return 'POS' if 'POS' in name else {'Cash': 'Contanti', 'Bank': 'Bonifico'}.get(kind, 'Altro metodo')
    return METHODS.get(name.casefold(), name)


def payment_methods(company, preferred=None):
    if not company:
        return []
    rows = frappe.db.sql('''select m.name, m.type, a.name as account, x.cc_payment_label
        from `tabMode of Payment` m join `tabMode of Payment Account` x on x.parent=m.name
        join `tabAccount` a on a.name=x.default_account join `tabCompany` c on c.name=x.company
        where m.enabled=1 and x.company=%s and a.company=x.company and a.disabled=0 and a.is_group=0
        and a.account_type in ('Cash','Bank') and ifnull(nullif(a.account_currency,''),c.default_currency)=c.default_currency
        order by m.name''', (company,), as_dict=True)
    groups = defaultdict(list)
    for row in rows:
        groups[(payment_label(row.name, row.type), row.account)].append(row)
    result = []
    for (label, account), group in groups.items():
        chosen = next((r for r in group if r.name == label), group[0])
        custom_label = chosen.cc_payment_label or ''
        # Keep a stored default only within its own eligible accounting group.
        # Its displayed label still follows the group's managed naming.
        native = next((row for row in group if row.name == preferred), chosen)
        result.append({'name': native.name, 'type': native.type, 'account': account,
                       'label': custom_label or label, 'custom_label': custom_label, 'default_label': label})
    counts = Counter(method['label'].casefold() for method in result)
    for method in result:
        method['needs_label'] = counts[method['label'].casefold()] > 1
    return sorted(result, key=lambda mode: mode['label'].casefold())


def public_methods(company, preferred=None):
    return [{key: mode[key] for key in ('name', 'type', 'label')} for mode in payment_methods(company, preferred) if not mode['needs_label']]
