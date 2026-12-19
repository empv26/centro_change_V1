"""Read-only spreadsheet exports. Never infer allocations from a header total."""
import csv
from decimal import Decimal
from io import StringIO

import frappe
from centrochange_core.finance.guards import administration_centers

from centrochange_core.finance import economics, native_reports
from centrochange_core.operations.reporting import safe_cell


MEASURES = {
    'revenue': 'Fatturato netto', 'collected': 'Incassi effettivi',
    'operating_due': 'Sedute da incassare, non fatturate', 'receivables': 'Crediti da fatture',
    'theoretical': 'Compensi maturati', 'authorized': 'Compensi autorizzati',
    'professional_paid': 'Compensi pagati', 'purchase': 'Fatture passive nette',
    'overhead': 'Costi generali', 'supplier_due': 'Debiti verso fornitori',
    'supplier_paid': 'Pagamenti ai fornitori', 'margin': 'Margine gestionale',
    'missing': 'Da verificare',
}
SOURCES = {
    'Sales Invoice': 'Fattura emessa', 'Purchase Invoice': 'Fattura ricevuta',
    'Patient Appointment': 'Seduta', 'CC Compensation Statement': 'Prospetto',
    'Payment Entry': 'Pagamento', 'CC Operational Receipt': 'Incasso seduta',
    'CC Economic Source Link': 'Prestazione',
}


def _cell(value):
    if isinstance(value, Decimal) and value.is_finite():
        return format(value, '.2f').replace('.', ',')
    return safe_cell(value)


def _download(filename, header, rows):
    output = StringIO(newline='')
    writer = csv.writer(output, delimiter=';')
    writer.writerow(header)
    for row in rows:
        writer.writerow([_cell(v) for v in row])
    frappe.response.update(dict(type='download', filename=filename, filecontent='\ufeff' + output.getvalue(),
                                content_type='text/csv; charset=utf-8'))


@frappe.whitelist(methods=['GET'])
def management(center, start, end, practitioner=None, category=None, company_anchor=None):
    data = economics.dashboard(center, start, end, practitioner, category, company_anchor=company_anchor)
    rows = []
    for row in data['documents']:
        rows.append(['Dettaglio', frappe.utils.formatdate(row['date'], 'dd/MM/yyyy'), row['label'],
                     row['practitioner'], row['category'], SOURCES[row['type']], row['name'], row['line'],
                     MEASURES[row['measure']], None if row['measure'] == 'missing' else row['amount']])
    for key in (*economics.METRICS, 'margin'):
        rows.append(['Totale', '', center, practitioner, category, '', '', '', MEASURES[key], data['totals'][key]])
    _download('risultati-gestionali.csv', ['Livello','Data','Sede','Professionista','Categoria',
              'Tipo','Documento','Riga','Voce','Importo EUR'], rows)


@frappe.whitelist(methods=['GET'])
def accounting(center, start, end, register, company_view=0):
    branch, start, end = native_reports._scope(center, start, end)
    types = {'sales':'Sales Invoice', 'purchases':'Purchase Invoice', 'payments':'Payment Entry',
             'receivables':'Sales Invoice'}
    if not isinstance(register, str) or register not in types:
        frappe.throw('Seleziona un registro disponibile.')
    filters = dict(company=branch.cc_company, cc_center=branch.name, docstatus=1,
                   posting_date=['between', [start, end]])
    if frappe.utils.cint(company_view):
        offices = administration_centers(center)
        for office in offices:
            native_reports._scope(office, start, end)
        filters['cc_center'] = ['in', offices]
    if register == 'receivables':
        filters['outstanding_amount'] = ['>', 0]
    payments = register == 'payments'
    party = 'supplier' if register == 'purchases' else 'customer'
    fields = (['party','party_type','payment_type','paid_amount','received_amount','mode_of_payment',
               'paid_from_account_currency','paid_to_account_currency'] if payments else
              [party,'currency','net_total','grand_total','outstanding_amount','due_date','return_against','amended_from'])
    # get_list applies native row policies including all centers on a cumulative invoice.
    docs = frappe.get_list(types[register], filters=filters, fields=['name','posting_date','cc_center',*fields],
                           order_by='posting_date asc, name asc', page_length=native_reports.MAX_ROWS+1)
    if len(docs) > native_reports.MAX_ROWS:
        frappe.throw('Riduci il periodo per esportare al massimo 2.000 documenti.')
    rows = []
    for doc in docs:
        row = [doc.cc_center, doc.name, frappe.utils.formatdate(doc.posting_date,'dd/MM/yyyy')]
        if payments:
            if doc.payment_type not in ('Pay','Receive') or doc.party_type not in ('Supplier','Customer'):
                continue
            if {doc.paid_from_account_currency,doc.paid_to_account_currency} != {'EUR'}:
                frappe.throw('I movimenti devono essere in euro.')
            received = doc.payment_type == 'Receive'
            row.extend(['Entrata' if received else 'Uscita', 'Cliente' if doc.party_type == 'Customer' else 'Fornitore',
                        doc.party, doc.mode_of_payment, economics.amount(doc.received_amount if received else doc.paid_amount)])
        else:
            if doc.currency != 'EUR':
                frappe.throw('I documenti devono essere in euro.')
            row.extend([doc[party], frappe.utils.formatdate(doc.due_date,'dd/MM/yyyy') if doc.due_date else '',
                        economics.amount(doc.net_total), economics.amount(doc.grand_total),
                        economics.amount(doc.outstanding_amount), doc.return_against, doc.amended_from])
        rows.append(row)
    title = {'sales':'fatture-emesse','purchases':'fatture-ricevute','payments':'movimenti','receivables':'crediti'}
    columns = (['Direzione','Tipo soggetto','Soggetto','Metodo','Importo EUR'] if payments else
               ['Soggetto','Scadenza','Netto EUR','Totale EUR','Residuo EUR','Storno di','Rettifica di'])
    _download(title[register]+'.csv', ['Sede documento','Numero','Data registrazione',*columns], rows)
