"""Read-only views of the documents in a period, using their current native balances."""
from decimal import Decimal
from datetime import date

import frappe
from centrochange_core.finance.economics import amount
from centrochange_core.finance.native_reports import MAX_ROWS
from centrochange_core.operations.reporting import safe_cell

LABELS = {'paid': 'Saldata', 'partial': 'Parziale', 'open': 'Aperta',
          'credit': 'Nota di credito', 'cancelled': 'Annullata', 'draft': 'Bozza',
          'review': 'Da verificare'}
CONFIRMED = ('paid', 'partial', 'open')


def interval(start, end):
    try:
        first, last = date.fromisoformat(start), date.fromisoformat(end)
    except (ValueError, TypeError):
        frappe.throw('Indica entrambe le date del periodo.')
    if not 0 <= (last - first).days <= 366:
        frappe.throw('Scegli un intervallo valido di massimo un anno.')
    return ['between', [first, last]]


def check_limit(rows):
    if len(rows) > MAX_ROWS:
        frappe.throw('Oltre 2.000 documenti. Seleziona un periodo più breve.')


def _status(doc):
    if doc.get('docstatus') == 2:
        return 'cancelled'
    if doc.get('docstatus') == 0:
        return 'draft'
    if doc.get('docstatus') != 1 or doc.get('currency') != 'EUR':
        return 'review'
    if doc.get('is_return'):
        return 'credit'
    if doc.get('outstanding_amount') is None or doc.get('grand_total') is None:
        return 'review'
    due, total = amount(doc.outstanding_amount), amount(doc.grand_total)
    if due < 0 or due > total:
        return 'review'
    return 'paid' if not due else 'partial' if due < total else 'open'


def _patient_names(invoices, offices):
    """Match only patients in the payment selector, never the payer's whole family."""
    from collections import defaultdict
    from centrochange_core.finance.guards import allowed
    from centrochange_core.security.guards import current_rows, is_manager
    result = defaultdict(list)
    if not invoices or not allowed(write=True):
        return result
    items = frappe.get_all('Sales Invoice Item', filters={
        'parenttype': 'Sales Invoice', 'parent': ['in', list(invoices)]},
        fields=['parent', 'cc_economic_source'])
    linked = defaultdict(set)
    for item in items:
        if item.cc_economic_source:
            linked[item.cc_economic_source].add(item.parent)
    if not linked:
        return result
    sources = frappe.get_all('CC Economic Source Link', filters={
        'name': ['in', list(linked)], 'center': ['in', offices]},
        fields=['name', 'patient', 'center', 'customer'])
    patients = {r.patient for r in sources if r.patient}
    if not patients:
        return result
    assignments = None
    if not is_manager():
        assignments = {(r.patient, r.center) for r in current_rows('CC Patient Assignment',
            {'patient': ['in', list(patients)], 'center': ['in', offices], 'active': 1},
            fields=['patient', 'center'])}
        patients = {patient for patient, _ in assignments}
    if patients:
        names = {r.name:r.patient_name for r in frappe.get_all('Patient',
            filters={'name': ['in', list(patients)]}, fields=['name', 'patient_name'])}
        for source in sources:
            if source.patient not in names or (assignments is not None
                    and (source.patient, source.center) not in assignments):
                continue
            for invoice in linked[source.name]:
                if source.customer == invoices[invoice]:
                    result[invoice].append(names[source.patient])
    return result


def select(rows, search, settlement, incoming=False, patients=None):
    key = settlement or 'all'
    if not isinstance(key, str) or key not in (*LABELS, 'all', 'due'):
        frappe.throw('Seleziona uno stato valido.')
    needle = str(search or '').strip().casefold()
    result = []
    summary = dict(count=0, total=Decimal(0), due=Decimal(0), printable=0)
    for row in rows:
        doc = row.get('native') if incoming else row
        fields = ('invoice_number', 'issuer_name', 'supplier', 'purchase_invoice') if incoming else (
            'name', 'customer', 'party_label', 'customer_name')
        if (needle and not any(needle in str(row.get(k) or '').casefold() for k in fields)
                and not any(needle in str(name).casefold() for name in (patients or {}).get(row.name, []))):
            continue
        state = _status(doc) if doc else 'cancelled' if row.get('state') == 'Cancelled' else 'review'
        if key not in ('all', state) and not (key == 'due' and state in ('open', 'partial')):
            continue
        row['settlement'] = state
        if state in CONFIRMED:
            summary['count'] += 1
            summary['total'] += amount(doc.grand_total)
            summary['due'] += amount(doc.outstanding_amount)
        if not incoming and row.docstatus == 1:
            summary['printable'] += 1
        result.append(row)
    summary['settled'] = summary['total'] - summary['due']
    summary['matches'] = len(result)
    return result, summary


def sales(center, scope, fields, start, end, search, settlement, limit, offset, download):
    from centrochange_core.finance.documents import _party_aliases, _party_values
    rows = frappe.get_list('Sales Invoice', filters={
        'cc_center': scope, 'company': frappe.db.get_value('Branch', center, 'cc_company'),
        'posting_date': interval(start, end)},
        fields=list(dict.fromkeys([*fields, 'cc_center', 'currency'])),
        order_by='posting_date desc, name desc', page_length=MAX_ROWS + 1)
    check_limit(rows)
    aliases = _party_aliases()
    for row in rows:
        row.party_label = _party_values('Sales Invoice', row, aliases)
    offices = scope[1] if isinstance(scope, list) else [scope]
    matches = _patient_names({r.name:r.customer for r in rows}, offices) if search else None
    rows, summary = select(rows, search, settlement, patients=matches)
    if download == 'pdf':
        return _pdf([r for r in rows if r.docstatus == 1])
    if download == 'xlsx':
        return excel(rows)
    return dict(rows=rows[offset:offset+limit], has_more=len(rows) > offset+limit, summary=summary)


def excel(rows, incoming=False):
    from frappe.utils.xlsxutils import make_xlsx
    title = 'Fatture ricevute' if incoming else 'Fatture emesse'
    data = [['Numero', 'Data documento', 'Fornitore' if incoming else 'Intestatario',
             'Totale EUR', 'Da pagare EUR' if incoming else 'Da incassare EUR', 'Stato']]
    for row in rows:
        doc = row.get('native') if incoming else row
        number = row.invoice_number if incoming else row.name
        party = row.issuer_name if incoming else row.party_label
        issued = row.invoice_date if incoming else row.posting_date
        confirmed = row.settlement in CONFIRMED
        value = row.total if incoming else row.grand_total
        data.append([safe_cell(number), issued.strftime('%d/%m/%Y') if issued else '', safe_cell(party),
                     float(amount(doc.grand_total)) if confirmed else
                     float(amount(value)) if value is not None and row.currency == 'EUR' else None,
                     float(amount(doc.outstanding_amount)) if confirmed else None, LABELS[row.settlement]])
    output = make_xlsx(data, title, column_widths=[24, 20, 40, 18, 22, 22])
    frappe.response.update(dict(type='download', filename=title.lower().replace(' ', '-')+'.xlsx',
                                filecontent=output.getvalue(),
                                content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'))


def _pdf(rows):
    """Render the existing approved print layout with a page break per document."""
    from bs4 import BeautifulSoup
    from frappe.utils.pdf import get_pdf
    from frappe.core.doctype.access_log.access_log import make_access_log
    from centrochange_core.finance.documents import _document, _invoice_html
    if not rows or len(rows) > 150:
        frappe.throw('Seleziona da 1 a 150 documenti confermati per il PDF.')
    pages = []
    for row in rows:
        doc = _document(row.cc_center, 'Sales Invoice', row.name)
        doc.check_permission('print')
        if doc.docstatus != 1:
            frappe.throw('Aggiorna la lista prima di stampare.')
        html = BeautifulSoup(_invoice_html(doc), 'html.parser')
        if not pages:
            head = str(html.head or '')
        pages.append('<section>' + html.body.decode_contents() + '</section>')
    content = get_pdf('<!doctype html><html lang="it">' + head + '<body>' +
                      '<div style="page-break-before:always"></div>'.join(pages) + '</body></html>')
    for row in rows:
        make_access_log(doctype='Sales Invoice', document=row.name, file_type='PDF', method='Print',
                        page='Centro Change fatture del periodo')
    frappe.response.update(dict(type='download', filename='fatture-emesse.pdf',
                                filecontent=content, content_type='application/pdf'))


def history(doc):
    """Only dates on this invoice and allocations on individually readable payments."""
    from centrochange_core.finance.guards import administration_centers
    from centrochange_core.finance.catalog import public_methods
    offices = administration_centers(doc.cc_center)
    sources = [i.cc_economic_source for i in doc.items if i.get('cc_economic_source')]
    sessions = frappe.get_all('CC Economic Source Link', filters={
        'name': ['in', sources], 'center': ['in', offices], 'customer': doc.customer},
        pluck='session_date', order_by='session_date asc') if sources else []
    links = frappe.get_all('Payment Entry Reference', filters={
        'parenttype': 'Payment Entry', 'reference_doctype': doc.doctype, 'reference_name': doc.name},
        fields=['parent', 'allocated_amount'])
    payments = []
    if links:
        modes = {m['name']:m['label'] for m in public_methods(doc.company)}
        allowed = frappe.get_list('Payment Entry', filters={'name': ['in', [r.parent for r in links]],
            'docstatus': 1, 'company': doc.company, 'cc_center': ['in', offices],
            'party_type': 'Customer', 'party': doc.customer},
            fields=['name', 'posting_date', 'mode_of_payment'], page_length=len(links))
        for payment in allowed:
            if frappe.has_permission('Payment Entry', 'read', payment.name):
                payments.append(dict(date=payment.posting_date, method=modes.get(payment.mode_of_payment) or payment.mode_of_payment or 'Altro',
                                     amount=sum(amount(r.allocated_amount) for r in links if r.parent == payment.name)))
    return dict(sessions=sessions, payments=payments)
