"""Local invoice presentation and explicit native configuration."""
import frappe
from frappe.custom.doctype.custom_field.custom_field import create_custom_fields
from centrochange_core.finance.guards import require_finance_manager, require_company
from centrochange_core.security.audit import append, atomic
from centrochange_core.security.lifecycle import lock

NOTES = ('cc_test_stamp_note','cc_test_exemption')


def install_fields():
    create_custom_fields({'Sales Invoice': [
        {'fieldname': name, 'fieldtype':'Small Text', 'label':label, 'read_only':1, 'no_copy':1}
        for name,label in zip(NOTES, ('Bollo di prova', 'Diciture di prova'))]})


def snapshot(doc, method=None):
    if doc.get('cc_center') and (frappe.conf.get('cc_synthetic_dev') == 1
            or doc.get('cc_fiscal_profile') == 'LOCAL_ONLY' and doc.company == require_company(doc.cc_center)):
        settings = frappe.get_doc('CC Finance Settings')
        for field in NOTES:
            doc.set(field, settings.get(field))


@frappe.whitelist(methods=['GET'])
def read():
    require_finance_manager()
    company = require_company()
    settings = frappe.get_doc('CC Finance Settings')
    if frappe.conf.get('cc_synthetic_dev') == 0 and (settings.company != company or settings.simulation_only != 1):
        frappe.throw('Verifica la società e la simulazione prima di configurare le fatture.', frappe.PermissionError)
    issuer = frappe.get_doc('Company', company)
    from centrochange_core.finance.catalog import public_methods
    methods = public_methods(company, preferred=settings.receipt_mode)
    labels = {method['name']: method['label'] for method in methods}
    default_is_available = settings.receipt_mode in labels
    if settings.receipt_mode and not default_is_available:
        labels[settings.receipt_mode] = 'Metodo precedente da verificare'
    requirements = {
        'Partita IVA della società': issuer.tax_id,
        'Codice fiscale della società': issuer.get('fiscal_code'),
        'Regime fiscale della società': issuer.get('fiscal_regime'),
        'Indirizzo della società': frappe.db.exists('Dynamic Link', {'parenttype':'Address',
            'link_doctype':'Company', 'link_name':company}),
        'Modello imposte': settings.sales_tax_template,
        'Metodo di pagamento predefinito': default_is_available,
    }
    return {'operational':frappe.conf.get('cc_synthetic_dev') == 0,
            'verified':settings.fiscal_configuration_verified == 1,
            'template':settings.sales_tax_template,'mode':settings.receipt_mode,
            'missing':[label for label,value in requirements.items() if not value],
            'stamp':settings.get(NOTES[0]),'exemption':settings.get(NOTES[1]),
            'templates':frappe.get_all('Sales Taxes and Charges Template',filters={'company':company,'disabled':0},pluck='name'),
            'modes':[m['name'] for m in methods], 'payment_labels':labels,
            'modified':str(settings.modified or '')}


@frappe.whitelist(methods=['POST'])
@atomic
def save(template, mode, stamp, exemption, modified, reason):
    lock()
    require_finance_manager()
    company = require_company()
    if not reason or not str(reason).strip() or any(len(str(v or ''))>1500 for v in (stamp,exemption,reason)):
        frappe.throw('Indica un motivo valido e diciture entro 1.500 caratteri.')
    old = read()
    values=(str(template or ''),str(mode or ''),str(stamp or '').strip(),str(exemption or '').strip())
    if values == tuple(str(old[k] or '') for k in ('template','mode','stamp','exemption')):
        return old
    if str(modified or '') != old['modified']:
        frappe.throw('La configurazione è cambiata. Riapri la pagina.')
    if (old['template'] and not template) or (old['mode'] and not mode):
        frappe.throw('Per sostituire il modello o il metodo di pagamento seleziona un’altra voce.')
    if template and template not in old['templates'] or mode and mode not in old['modes']:
        frappe.throw('Seleziona un modello e un metodo nativi attivi della società configurata.')
    doc=frappe.get_doc('CC Finance Settings')
    if doc.company and doc.company != company:
        frappe.throw('Verifica la società del profilo Finance.')
    if old['operational'] and values[0] != (old['template'] or ''):
        doc.fiscal_configuration_verified = 0
    doc.company=company
    doc.sales_tax_template,doc.receipt_mode,doc.cc_test_stamp_note,doc.cc_test_exemption=values
    doc.save(ignore_permissions=True)
    append('INVOICE_SETTINGS_UPDATED','CC Finance Settings',doc.name,
           {k:old[k] for k in ('template','mode','stamp','exemption')},
           dict(zip(('template','mode','stamp','exemption'),values)),reason)
    return read()
