"""Center-scoped accounting detail and separately authorized Italian print."""
from decimal import Decimal
from html import escape

import frappe
from frappe.utils import getdate

from centrochange_core.finance.guards import require_finance
from centrochange_core.scoped_api import bounded

PRINTABLE = ('Sales Invoice', 'Purchase Invoice', 'Payment Entry')
FORMAT = 'Centro Change'


def _date(value):
    return getdate(value).strftime('%d/%m/%Y') if value else '—'


def _money(value, currency=None):
    amount = Decimal(str(value or 0)).quantize(Decimal('0.01'))
    integer, decimals = f'{amount:,.2f}'.split('.')
    return f'{integer.replace(",", ".")},{decimals}' + (f' {currency}' if currency else '')


def _number(value):
    return str(value).replace('.', ',') if value is not None else ''


def _party_aliases():
    """Resolve only aliases from the exact authorized synthetic manifest."""
    aliases = {'Customer': {}, 'Supplier': {}}
    if frappe.conf.get('cc_synthetic_dev') == 1 and frappe.conf.get('cc_uat_demo') == 1:
        from centrochange_core.uat.display import _manifest
        manifest = _manifest()
        if manifest:
            for kind, doctype, field, key, label in (
                ('Customer', 'Patient', 'customer', 'patients', 'Cliente'),
                ('Supplier', 'Healthcare Practitioner', 'supplier', 'practitioners', 'Professionista'),
            ):
                for index, name in enumerate(manifest['fixture'][key], 1):
                    identifier = frappe.db.get_value(doctype, name, field)
                    if identifier:
                        aliases[kind].setdefault(identifier, f'{label} {index}')
    return aliases


def _party_values(doctype, doc, aliases=None):
    """Project the document's own party fields without expanding its access scope."""
    kind = 'Customer' if doctype == 'Sales Invoice' or doc.get('party_type') == 'Customer' else 'Supplier'
    identifier = doc.get('customer') if doctype == 'Sales Invoice' else doc.get('supplier') if doctype == 'Purchase Invoice' else doc.get('party')
    if doctype == 'Payment Entry' and not identifier and not doc.get('party_name'):
        return ''
    label = (aliases if aliases is not None else _party_aliases())[kind].get(identifier)
    if label:
        return label
    display = (doc.get('customer_name') if kind == 'Customer' else doc.get('supplier_name')) or doc.get('party_name')
    display = str(display or identifier or '').strip()
    if display.startswith(('CC-HTTP-', 'CC-MVP-POS-', 'SYNTHETIC-')):
        return 'Cliente del documento' if kind == 'Customer' else 'Professionista del documento'
    return display or ('Cliente del documento' if kind == 'Customer' else 'Professionista del documento')


def _party(doc):
    return _party_values(doc.doctype, doc)


def _document(center, doctype, name):
    require_finance(center)
    if doctype not in PRINTABLE:
        frappe.throw('Documento non disponibile in questa vista', frappe.PermissionError)
    doc = frappe.get_doc(doctype, bounded(name, 'Documento'))
    if doc.cc_center != center:
        frappe.throw('Documento non disponibile per questo centro', frappe.PermissionError)
    doc.check_permission('read')
    return doc


def _link(center, doctype, name):
    if not name or doctype not in PRINTABLE:
        return None
    try:
        doc = frappe.get_doc(doctype, name)
        if doc.cc_center == center and doc.has_permission('read'):
            return {'doctype': doctype, 'name': doc.name}
    except (frappe.PermissionError, frappe.DoesNotExistError):
        pass
    return None


def _safe_text(value):
    """Remove HTML and synthetic markers from text projected to the client."""
    import re
    from html import unescape
    plain = unescape(re.sub(r'<[^>]*>', ' ', str(value or '')))
    if frappe.conf.get('cc_synthetic_dev') == 1 and frappe.conf.get('cc_uat_demo') == 1:
        plain = re.sub(r'\b(?:CC-HTTP-[\w-]+|CC-MVP-POS-[\w-]+|SYNTHETIC-[\w-]+)\b', '', plain, flags=re.I)
        plain = re.sub(r'^\s*SYNTHETIC DEV tax input only\s*$', '', plain, flags=re.I)
        if plain.strip().casefold() == 'session':
            return 'Seduta'
    return re.sub(r'\s+', ' ', plain).strip()


def _projection(doc, center):
    data = {'doctype': doc.doctype, 'name': doc.name, 'docstatus': doc.docstatus, 'center': _safe_text(center),
            'posting_date': str(doc.posting_date) if doc.get('posting_date') else None,
            'party': _party(doc), 'currency': doc.get('currency'),
            'can_print': bool(doc.docstatus == 1 and doc.has_permission('print'))}
    if doc.doctype in ('Sales Invoice', 'Purchase Invoice'):
        data.update({'due_date': str(doc.get('due_date')) if doc.get('due_date') else None,
                     'status': doc.get('status'), 'party_currency': doc.get('party_account_currency'),
                     'address': _safe_text(doc.get('address_display')), 'tax_id': _safe_text(doc.get('tax_id')),
                     'company_address': _safe_text(doc.get('company_address_display')), 'company_tax_id': _safe_text(doc.get('company_tax_id')),
                     'items': [{'description': _safe_text(row.get('description') or row.get('item_name')),
                                'item_name': _safe_text(row.get('item_name')),
                                'qty': row.get('qty'), 'uom': {'Nos': 'unità', 'Services': 'servizi'}.get(row.get('uom'), _safe_text(row.get('uom'))),
                                'rate': row.get('rate'), 'discount_percentage': row.get('discount_percentage'),
                                'discount_amount': row.get('discount_amount'), 'amount': row.get('amount')}
                               for row in doc.get('items') or []],
                     'taxes': [{'description': _safe_text(row.get('description')),
                                'rate': row.get('rate'), 'tax_amount': row.get('tax_amount')}
                               for row in doc.get('taxes') or []],
                     'net_total': doc.get('net_total'), 'total_taxes_and_charges': doc.get('total_taxes_and_charges'),
                     'discount_amount': doc.get('discount_amount'), 'additional_discount_percentage': doc.get('additional_discount_percentage'),
                     'grand_total': doc.get('grand_total'), 'outstanding_amount': doc.get('outstanding_amount'),
                     'links': []})
        for field in ('return_against', 'amended_from'):
            link = _link(center, doc.doctype, doc.get(field))
            if link:
                data['links'].append({'kind': field, **link})
    else:
        paid_currency = doc.get('paid_from_account_currency')
        received_currency = doc.get('paid_to_account_currency')
        party_currency = paid_currency if doc.get('payment_type') == 'Receive' else received_currency if doc.get('payment_type') == 'Pay' else None
        data.update({'payment_type': doc.get('payment_type'), 'mode_of_payment': _safe_text(doc.get('mode_of_payment')),
                     'paid_currency': paid_currency, 'received_currency': received_currency, 'party_currency': party_currency,
                     'reference_no': str(doc.get('reference_no') or '') if doc.get('reference_no') != doc.get('cc_operational_receipt') else '',
                     'reference_date': str(doc.get('reference_date')) if doc.get('reference_date') else None,
                     'paid_amount': doc.get('paid_amount'), 'received_amount': doc.get('received_amount'),
                     'unallocated_amount': doc.get('unallocated_amount'), 'references': []})
        for row in doc.get('references') or []:
            link = _link(center, row.get('reference_doctype'), row.get('reference_name'))
            if link:
                data['references'].append({**link, 'allocated_amount': row.get('allocated_amount')})
    return data


@frappe.whitelist(methods=['GET'])
def detail(center, doctype, name, include_history=0):
    """Full read-only document without granting print or leaking linked centers."""
    doc = _document(center, doctype, name)
    data = _projection(doc, center)
    if doctype == 'Sales Invoice' and doc.docstatus == 1 and include_history in (1, '1'):
        from centrochange_core.finance.invoice_register import history
        from centrochange_core.finance.guards import allowed
        from centrochange_core.operations.mail_events import enabled
        data.update(history(doc))
        data['can_simulate_mail'] = bool(not doc.is_return and allowed(write=True) and enabled())
    return data


def _html(data):
    title = {'Sales Invoice': 'Fattura paziente', 'Purchase Invoice': 'Fattura fornitore', 'Payment Entry': 'Pagamento'}[data['doctype']]
    currency = data['currency']

    def pair(label, value):
        if value is None or value == '':
            return ''
        return f'<div class="pair"><dt>{escape(label)}</dt><dd>{escape(str(value))}</dd></div>'

    def amount(label, value, unit=currency):
        return pair(label, _money(value, unit)) if value is not None else ''

    meta = pair('Numero', data['name']) + pair('Data documento', _date(data['posting_date'])) + pair('Soggetto', data['party']) + pair('Sede', data['center'])
    if data['doctype'] == 'Sales Invoice':
        title = 'Nota di credito' if data.get('is_return') else title
        meta += pair('Emittente', data.get('company')) + pair('Fattura originale', data.get('return_against'))
        meta += pair('Bollo', data.get('stamp')) + pair('Diciture', data.get('exemption'))
    if data['doctype'] != 'Payment Entry':
        meta += pair('Scadenza', _date(data['due_date'])) + pair('Indirizzo', data['address']) + pair('Identificativo fiscale', data['tax_id']) + pair('Indirizzo azienda', data['company_address']) + pair('Identificativo fiscale azienda', data['company_tax_id'])
        rows = ''.join('<tr><td>' + escape(row['item_name'] or row['description']) + ('<br>' + escape(row['description']) if row['description'] and row['description'] != row['item_name'] else '') + '</td><td>' + escape(_number(row['qty'])) + '</td><td>' + escape(row['uom'] or '') + '</td><td>' + (escape(_money(row['rate'], currency)) if row['rate'] is not None else '') + '</td><td>' + (' · '.join(([escape(_number(row['discount_percentage'])) + '%'] if row['discount_percentage'] else []) + ([escape(_money(row['discount_amount'], currency)) + ' per unità'] if row['discount_amount'] else []))) + '</td><td>' + (escape(_money(row['amount'], currency)) if row['amount'] is not None else '') + '</td></tr>' for row in data['items'])
        body = '<h2>Righe del documento</h2><table class="lines"><thead><tr><th>Servizio o articolo</th><th>Qtà</th><th>Unità</th><th>Prezzo</th><th>Sconto</th><th>Importo</th></tr></thead><tbody>' + (rows or '<tr><td colspan="6">Nessuna riga presente</td></tr>') + '</tbody></table>'
        taxes = ''.join(pair(row['description'] or 'Imposta', _money(row['tax_amount'], currency)) for row in data['taxes'] if row['tax_amount'] is not None)
        body += '<h2>Importi</h2><dl class="totals">' + amount('Imponibile', data['net_total']) + amount('Sconto aggiuntivo', data['discount_amount']) + taxes + amount('Imposte e oneri', data['total_taxes_and_charges']) + amount('Totale', data['grand_total']) + amount('Residuo', data['outstanding_amount'], data['party_currency']) + '</dl>'
    else:
        direction = {'Receive': 'Incasso', 'Pay': 'Pagamento', 'Internal Transfer': 'Trasferimento interno'}.get(data['payment_type'], '')
        meta += pair('Operazione', direction) + pair('Metodo', data['mode_of_payment']) + pair('Riferimento operazione', data['reference_no']) + pair('Data riferimento', _date(data['reference_date']))
        body = '<h2>Importi</h2><dl class="totals">' + amount('Importo pagato', data['paid_amount'], data['paid_currency']) + amount('Importo ricevuto', data['received_amount'], data['received_currency']) + amount('Non attribuito', data['unallocated_amount'], data['party_currency']) + '</dl>'
        if data['references']:
            refs = ''.join('<tr><td>' + escape(row['name']) + '</td><td>' + escape(_money(row['allocated_amount'], data['party_currency'])) + '</td></tr>' for row in data['references'])
            body += '<h2>Documenti collegati</h2><table><thead><tr><th>Documento</th><th>Importo attribuito</th></tr></thead><tbody>' + refs + '</tbody></table>'
    number = escape(str(data['name']))
    return f'''<!doctype html><html lang="it"><head><meta charset="utf-8"><title>{title} {number}</title><style>
@page{{size:A4;margin:14mm}}*{{box-sizing:border-box}}body{{font:10pt/1.4 Arial,sans-serif;color:#203047;margin:0}}main{{max-width:180mm;margin:auto}}
header{{border-bottom:2px solid #2379ba;padding-bottom:5mm}}.brand{{font-size:9pt;font-weight:700;letter-spacing:.08em;color:#2379ba}}h1{{font-size:18pt;margin:3mm 0}}.number{{color:#526277}}
h2{{font-size:11pt;margin:7mm 0 2mm}}dl{{display:grid;grid-template-columns:1fr 1fr;gap:2mm 8mm}}.pair{{display:flex;gap:3mm;border-bottom:1px solid #e4eaf0;padding:2mm 0}}dt{{color:#526277;min-width:30mm}}dd{{margin:0;font-weight:600}}
table{{width:100%;border-collapse:collapse;margin-top:2mm}}th,td{{padding:2mm 1mm;border-bottom:1px solid #dce4ed;text-align:left;vertical-align:top}}th{{color:#526277}}.lines th:nth-child(n+2),.lines td:nth-child(n+2){{text-align:right}}
tr,.pair{{break-inside:avoid}}thead{{display:table-header-group}}footer{{margin-top:7mm;border-top:1px solid #dce4ed;padding-top:3mm;font-size:8pt;color:#526277}}@media print{{body{{print-color-adjust:exact}}}}
</style></head><body><main><header><div class="brand">CENTRO CHANGE</div><h1>{title}</h1><div class="number">Documento {number} · Confermato</div></header>
<dl>{meta}</dl>{body}<footer>Documento contabile di consultazione.</footer></main></body></html>'''


def _invoice_html(doc):
    if frappe.conf.get('cc_synthetic_dev') != 0:
        return _test_invoice_html(doc)
    from centrochange_core.finance.guards import require_company
    if doc.company != require_company(doc.cc_center) or doc.cc_fiscal_profile != 'LOCAL_ONLY':
        frappe.throw('Profilo del documento non valido per la stampa locale.', frappe.PermissionError)
    return _local_invoice_html(doc)


def _local_invoice_html(doc):
    from centrochange_core.finance.invoice_register import history
    from centrochange_core.finance.guards import administration_centers
    offices = administration_centers(doc.cc_center)
    sources = [item.cc_economic_source for item in doc.items if item.get('cc_economic_source')]
    dates = dict(frappe.get_all('CC Economic Source Link', filters={'name':['in',sources],
        'center':['in',offices], 'company':doc.company, 'customer':doc.customer},
        fields=['name','session_date'], as_list=True)) if sources else {}
    lines = [dict(label=item.item_name, amount=_money(item.net_amount),
                  day=_date(dates.get(item.get('cc_economic_source')))) for item in doc.items]
    doc.cc_demo_totals = dict(lines=lines, subtotal=_money(doc.net_total), fee='',
        total=_money(doc.grand_total), balance=_money(doc.outstanding_amount),
        taxes=_money(doc.total_taxes_and_charges))
    doc.cc_demo_payment = ', '.join(sorted({p['method'] for p in history(doc)['payments']})) or '—'
    original = _link(doc.cc_center, doc.doctype, doc.return_against)
    doc.cc_original_number = original['name'] if original else ''
    return _render_invoice(doc, local=True)


def _demo_breakdown(doc):
    """Show the supplied inclusive example only for matching synthetic session lines."""
    from decimal import ROUND_HALF_UP
    lines = []
    fee = Decimal('0')
    subtotal = Decimal('0')
    eligible = (doc.currency == 'EUR' and not doc.is_return and
                doc.grand_total == doc.net_total and not doc.total_taxes_and_charges)
    for item in doc.items:
        gross = Decimal(str(item.amount))
        net = gross
        source = item.get('cc_economic_source')
        if eligible and source and item.qty == 1 and gross in (44, 80):
            net = (gross / Decimal('1.02')).quantize(Decimal('.01'), rounding=ROUND_HALF_UP)
        fee += gross - net
        subtotal += net
        lines.append({'label':item.item_name, 'amount':_money(net),
                      'day':_date(frappe.db.get_value('CC Economic Source Link',source,'session_date')) if source else ''})
    if subtotal + fee != Decimal(str(doc.net_total)):
        return None
    return {'lines':lines, 'subtotal':_money(subtotal), 'fee':_money(fee) if fee else '',
            'total':_money(doc.grand_total), 'balance':_money(doc.outstanding_amount),
            'taxes':_money(doc.total_taxes_and_charges or 0)}


def _demo_payment_label(doc):
    from centrochange_core.finance.catalog import public_methods
    modes = frappe.db.sql("""select distinct pe.mode_of_payment from `tabPayment Entry` pe
        join `tabPayment Entry Reference` ref on ref.parent=pe.name
        where pe.docstatus=1 and ref.reference_doctype='Sales Invoice'
        and ref.reference_name=%s and pe.company=%s""", (doc.name,doc.company), pluck=True)
    labels = {mode['name']:mode['label'] for mode in public_methods(doc.company)}
    return ', '.join(sorted({labels.get(m) or 'Altro metodo' for m in modes if m})) or '—'


def _test_invoice_html(doc):
    from centrochange_core.finance.guards import require_synthetic
    require_synthetic()
    if doc.get('cc_fiscal_profile') == 'LOCAL_ONLY':
        frappe.throw('Documento non disponibile in demo.', frappe.PermissionError)
    doc.cc_demo_totals = _demo_breakdown(doc)
    doc.cc_demo_payment = _demo_payment_label(doc)
    return _render_invoice(doc, local=False)


def _render_invoice(doc, *, local):
    from bs4 import BeautifulSoup
    # Render the fixed native Print Format, then retain only its document body. Frappe's
    # desk CSS and website assets need not resolve over the network to print this invoice.
    page = frappe.get_print(doc.doctype, doc.name, doc=doc, print_format='Centro Change Fattura di prova', no_letterhead=1)
    body = BeautifulSoup(page, 'html.parser').select_one('.print-format')
    if body is None or bool(body.select_one('[data-cc-local]')) != local:
        frappe.throw('Aggiorna il modello di stampa prima di scaricare la fattura.')
    return ('<!doctype html><html lang="it"><head><meta charset="utf-8"><style>'
            '@page{size:A4;margin:16mm}body{font:10pt/1.45 Arial,sans-serif;color:#203047}'
            'table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:5px;border-bottom:1px solid #dce4ed}'
            'tr{page-break-inside:avoid}h2{font-size:18pt}</style></head><body>' + str(body) + '</body></html>')


@frappe.whitelist(methods=['GET'])
def preview(center, doctype, name, print_format=FORMAT):
    if print_format != FORMAT:
        frappe.throw('Formato di stampa non disponibile in questa vista', frappe.PermissionError)
    doc = _document(center, doctype, name)
    doc.check_permission('print')
    # Respect Frappe's native cancellation boundary without changing Print Settings.
    if doc.docstatus != 1:
        frappe.throw('L’anteprima è disponibile solo per documenti confermati.', frappe.PermissionError)
    if doctype == 'Sales Invoice':
        html = _invoice_html(doc)
    else:
        html = _html(_projection(doc, center))
    return {'doctype': doctype, 'name': doc.name, 'format': FORMAT, 'html': html}


@frappe.whitelist(methods=['GET'])
def pdf(center, doctype, name):
    doc = _document(center, doctype, name)
    doc.check_permission('print')
    if doctype != 'Sales Invoice' or doc.docstatus != 1:
        frappe.throw('Seleziona una fattura paziente confermata.', frappe.PermissionError)
    from frappe.utils.pdf import get_pdf
    from frappe.core.doctype.access_log.access_log import make_access_log
    content = get_pdf(_invoice_html(doc))
    local = frappe.conf.get('cc_synthetic_dev') == 0
    make_access_log(doctype=doctype, document=doc.name, file_type='PDF', method='Print',
                    page='Centro Change copia locale' if local else 'Print Format: Centro Change Fattura di prova')
    frappe.local.response.filename = frappe.scrub(doc.name) + ('.pdf' if local else '-prova.pdf')
    frappe.local.response.filecontent = content
    frappe.local.response.type = 'pdf'
    frappe.local.response.display_content_as = 'inline'


@frappe.whitelist(methods=['GET'])
def readiness(center, name):
    """Report missing inputs without treating master data as a transmission decision."""
    from centrochange_core.finance.guards import require_company, require_finance_manager

    require_finance_manager()
    doc = _document(center, 'Sales Invoice', name)
    if doc.docstatus != 1 or doc.company != require_company(center):
        frappe.throw('Seleziona una fattura contabilizzata della società corrente.')
    checks = []
    company = frappe.db.get_value('Company', doc.company, ['tax_id','fiscal_regime'], as_dict=True)
    customer = frappe.db.get_value('Customer', doc.customer, ['tax_id','fiscal_code'], as_dict=True)
    if not (company and company.tax_id and company.fiscal_regime):
        checks.append('Completa partita IVA e regime fiscale della società.')
    if not (customer and (customer.tax_id or customer.fiscal_code)):
        checks.append('Verifica i riferimenti fiscali dell’intestatario.')
    if not doc.customer_address or not doc.company_address:
        checks.append('Verifica gli indirizzi di fatturazione del documento.')
    if doc.return_against or doc.amended_from:
        checks.append('Rettifica da confrontare con il documento originale.')
    if not frappe.db.exists('File', {'attached_to_doctype': doc.doctype, 'attached_to_name': doc.name,
                                     'is_private': 1, 'file_name': ['like', '%.xml']}):
        checks.append('Nessun allegato XML privato. Verifica prima se il documento lo richiede.')
    preferences = set()
    for item in doc.items:
        source = frappe.db.get_value('CC Economic Source Link', item.cc_economic_source,
            ['center','patient','customer','service_item'], as_dict=True) if item.cc_economic_source else None
        if not source or not source.patient or source.customer != doc.customer or source.service_item != item.item_code:
            checks.append('Verifica il collegamento tra riga, prestazione e intestatario.')
            continue
        if require_company(source.center) != doc.company:
            frappe.throw('Prestazione di altra società.', frappe.PermissionError)
        preferences.add(frappe.db.get_value('Patient', source.patient, 'cc_ts_preference'))
    if 'Opposed' in preferences:
        checks.append('In anagrafica risulta opposizione TS. Verifica la scelta registrata per ogni prestazione.')
    if preferences - {'No Opposition','Opposed'}:
        checks.append('Preferenza TS da acquisire per una o più prestazioni.')
    if 'No Opposition' in preferences:
        checks.append('Per almeno una prestazione non risulta opposizione in anagrafica. Verifica la scelta sul documento.')
    checks.append('Conferma per ogni prestazione natura fiscale, applicabilità SdI e codice di spesa TS.')
    return list(dict.fromkeys(checks))
