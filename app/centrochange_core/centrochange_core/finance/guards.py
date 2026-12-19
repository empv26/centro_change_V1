import frappe
from centrochange_core.security.guards import enabled,is_manager,roles,centers,current_rows


def require_finance_manager():
    if not is_manager():
        frappe.throw('Solo la direzione può modificare queste impostazioni.',frappe.PermissionError)


def allowed(user=None,write=False):
    if is_manager(user):
        return True
    assigned=set(roles(user))
    if not enabled(user) or 'CC Professional' in assigned:
        return False
    return bool(assigned & ({'CC Finance','CC Secretariat'} if write else {'CC Finance','CC Secretariat','CC Accountant'}))


def require_finance(center,write=False):
    if not allowed(write=write) or not is_manager() and center not in centers():
        frappe.throw('Non hai accesso ai dati amministrativi della sede.',frappe.PermissionError)
    if write:
        from centrochange_core.security.guards import require_operational_center
        require_operational_center(center)


def administration_centers(center):
    """Expand a valid branch only to active, permitted branches of the same company."""
    from centrochange_core.security.guards import operational_centers
    require_finance(center)
    available = [row.name for row in operational_centers()]
    if not isinstance(center, str) or center not in available:
        frappe.throw('Sede non disponibile.', frappe.PermissionError)
    company = frappe.db.get_value('Branch', center, 'cc_company')
    if not company:
        frappe.throw('Società non configurata.', frappe.PermissionError)
    names = sorted(current_rows('Branch', {'name': ['in', available], 'cc_company': company}, pluck='name'))
    if center not in names:
        frappe.throw('Società non disponibile.', frappe.PermissionError)
    for name in names:
        require_finance(name)
    return names


def patient_context(patient,center,write=False):
    require_finance(center,write)
    if not is_manager() and not current_rows('CC Patient Assignment',{'patient':patient,'center':center,'active':1},pluck='name'):
        frappe.throw('Non puoi consultare i pagamenti di questo paziente.',frappe.PermissionError)


def require_synthetic():
    from centrochange_core.dev_bootstrap import COMPANY
    if frappe.conf.get('cc_synthetic_dev')!=1 or not frappe.db.exists('Company',COMPANY):
        frappe.throw('La contabilità DEV richiede un ambiente esplicitamente sintetico.',frappe.PermissionError)
    return COMPANY


def require_company(center=None):
    """Only explicit Site opt-in can enable a non-demo company. Never authorizes a user."""
    if frappe.conf.get('cc_synthetic_dev') == 1:
        return require_synthetic()
    from centrochange_core.dev_bootstrap import COMPANY
    company = frappe.conf.get('cc_operational_company')
    if (frappe.conf.get('cc_synthetic_dev') != 0 or not isinstance(company, str)
            or not company or company == COMPANY
            or frappe.db.get_single_value('Global Defaults', 'default_company') != company
            or not frappe.db.exists('Company', {'name': company, 'country': 'Italy', 'default_currency': 'EUR'})):
        frappe.throw('Società operativa non abilitata per questo ambiente.', frappe.PermissionError)
    if center and frappe.db.get_value('Branch', center, 'cc_company') != company:
        frappe.throw('Sede non associata alla società abilitata.', frappe.PermissionError)
    return company


def require_receivables(center=None):
    """Local patient accounting only. Provider and supplier gates remain separate."""
    company = require_company(center)
    if frappe.conf.get('cc_synthetic_dev') == 1:
        return company
    settings = frappe.get_doc('CC Finance Settings')
    if (settings.company != company or settings.fiscal_configuration_verified != 1
            or settings.simulation_only != 1 or not settings.sales_tax_template):
        frappe.throw('La Direzione deve controllare Amministrazione → Impostazioni e far verificare la configurazione delle fatture.', frappe.PermissionError)
    if center:
        cost = frappe.db.get_value('Branch', center, 'cc_cost_center')
        if not cost or not frappe.db.exists('Cost Center', {
                'name': cost, 'company': company, 'is_group': 0, 'disabled': 0}):
            frappe.throw('Centro di costo della sede non valido.', frappe.PermissionError)
    return company


def require_session_scope(center, company, appointments, **identity):
    """Retained sessions never move to a new company when a Branch is remapped."""
    names = set(appointments)
    rows = frappe.db.get_values('Patient Appointment', filters={
        'name': ['in', sorted(names)], 'company': company, 'cc_center': center,
        'cc_currency_snapshot': 'EUR', **identity,
    }, fieldname='name', pluck=True, for_update=True) if names else []
    if not names or set(rows) != names:
        frappe.throw('Seduta estranea al contesto contabile autorizzato.', frappe.PermissionError)


def receivable_profile():
    return 'SYNTHETIC_UNVERIFIED' if frappe.conf.get('cc_synthetic_dev') == 1 else 'LOCAL_ONLY'


def source_names(user=None):
    if is_manager(user):
        return current_rows('CC Economic Source Link',pluck='name')
    if not allowed(user):
        return []
    return current_rows('CC Economic Source Link',{'center':['in',centers(user) or ['']]},pluck='name')


def source_query(user=None):
    from centrochange_core.security.guards import names_condition
    return '' if is_manager(user) else names_condition('CC Economic Source Link',source_names(user))


def source_permission(doc,user=None,ptype=None):
    return True if is_manager(user) else bool(ptype in ('read','select') and doc.name in source_names(user))


def require_payables(center):
    """Reuse the local accounting checks, with a separate Site opt-in for suppliers."""
    company = require_receivables(center)
    if frappe.conf.get('cc_synthetic_dev') == 1:
        return company
    if not center or frappe.conf.get('cc_operational_payables') != 1:
        frappe.throw('Contabilità fornitori non abilitata per questa sede.', frappe.PermissionError)
    return company


def require_payable_context(center, company, profile=None):
    if company != require_payables(center) or (profile is not None and profile != receivable_profile()):
        frappe.throw('Documento estraneo al profilo contabile della sede.', frappe.PermissionError)


def require_distinct_cost_center(center, company, cost_center):
    if frappe.db.exists('Branch', {'cc_company':company, 'cc_cost_center':cost_center,
                                   'name':['!=',center]}):
        frappe.throw('Centro di costo condiviso fra sedi. Verifica le associazioni.', frappe.PermissionError)
