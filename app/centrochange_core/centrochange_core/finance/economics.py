"""Management amounts traced to native postings, receipt allocations and performed visits."""
from collections import defaultdict
from decimal import Decimal
import json

import frappe
from centrochange_core.finance.guards import allowed, require_finance
from centrochange_core.finance.reporting import _interval
from centrochange_core.security.guards import current_rows, operational_centers

METRICS = ('revenue', 'collected', 'operating_due', 'receivables', 'theoretical',
           'authorized', 'professional_paid', 'purchase', 'overhead', 'supplier_due', 'supplier_paid')
SHARED = '::shared'
MIXED = '::multiple'
ZERO = Decimal('0.00')


def amount(value):
    return Decimal(str(value or 0)).quantize(Decimal('.01'))


def bucket():
    return dict.fromkeys(METRICS, ZERO) | {'missing': 0}


def summarize(facts, labels, start, end, center='*', practitioner='', category='', include_documents=True):
    """Only explicit line dimensions participate in filtered totals."""
    total, venues, months, documents = bucket(), defaultdict(bucket), defaultdict(bucket), []
    for row in facts:
        if center != '*' and row['center'] != center:
            continue
        if practitioner and row['practitioner'] != practitioner:
            continue
        if category and row['category'] != category:
            continue
        day = str(row['date'])[:10]
        if not (str(start) <= day <= str(end)):
            continue
        measure, value = row['measure'], row['amount']
        for target in (total, venues[row['center']], months[day[:7]]):
            target[measure] += value
        if include_documents:
            documents.append({**row, 'label': labels.get(row['center'], row['center'])})

    def finish(values):
        margin = values['revenue'] - values['theoretical'] - values['overhead']
        return {**values, 'margin': None if values['missing'] or category else margin}

    return {'totals': finish(total),
            'venues': [{'label':labels.get(k,k), **finish(v)} for k,v in sorted(venues.items())],
            'months': [{'label':k, **finish(v)} for k,v in sorted(months.items())],
            'documents': sorted(documents, key=lambda r:(str(r['date']),r['name'],r['measure']))}


class Projection:
    def __init__(self, centers, start, end):
        self.centers, self.start, self.end = centers, start, end
        self.facts = []

    def add(self, measure, value, day, center, doctype, name, practitioner='', category='', line=None):
        self.facts.append(dict(measure=measure, amount=amount(value), date=str(day)[:10],
                               center=center, type=doctype, name=name,
                               practitioner=practitioner or '', category=category or '', line=line))

    def native(self, doctype, fields):
        return current_rows(doctype, {'cc_center':['in', list(self.centers)],'docstatus':1,
            'posting_date':['between',[self.start,self.end]]}, fields=['name','cc_center','posting_date',*fields])

    def sales(self):
        # Select by immutable line location as well as by header location. A local
        # row on a mixed invoice exposes its source, never the foreign header total.
        rows = frappe.db.sql("""
            select si.name, si.currency, si.posting_date, si.cc_center, si.outstanding_amount,
                   item.idx as line_index, item.net_amount, source.name as source, source.center, source.practitioner
            from `tabSales Invoice` si
            join `tabSales Invoice Item` item on item.parent=si.name
            left join `tabCC Economic Source Link` source on source.name=item.cc_economic_source
            where si.docstatus=1 and si.posting_date between %(start)s and %(end)s
              and (si.cc_center in %(venues)s or exists (
                  select 1 from `tabSales Invoice Item` subtotal
                  join `tabCC Economic Source Link` local_source on local_source.name=subtotal.cc_economic_source
                  where subtotal.parent=si.name and local_source.center in %(venues)s))
            order by si.name, item.idx
        """, {'start': self.start, 'end': self.end, 'venues': tuple(self.centers)}, as_dict=True)
        invoices = defaultdict(list)
        for row in rows:
            invoices[row.name].append(row)
        for name, items in invoices.items():
            first = items[0]
            venues = {row.center or row.cc_center for row in items}
            whole = first.cc_center in self.centers and venues.issubset(self.centers)
            for row in items:
                venue = row.center or row.cc_center
                if venue not in self.centers:
                    continue
                if row.currency != 'EUR':
                    frappe.throw('Seleziona un perimetro contabile in EUR.')
                self.add('revenue', row.net_amount, row.posting_date, venue,
                         'Sales Invoice' if whole else 'CC Economic Source Link',
                         name if whole else row.source, row.practitioner, line=row.line_index if whole else None)
            if whole:
                professionals = {row.practitioner or '' for row in items}
                self.add('receivables', first.outstanding_amount, first.posting_date,
                         next(iter(venues)) if len(venues) == 1 else MIXED, 'Sales Invoice', name,
                         next(iter(professionals)) if len(professionals) == 1 else '')

    def invoice_practitioner(self, invoice):
        from centrochange_core.finance.compensation import legacy_invoice_practitioner
        statement = frappe.db.get_value('CC Professional Comparison', {
            'purchase_invoice': invoice, 'statement': ['is', 'set']}, 'statement')
        if statement:
            return frappe.db.get_value('CC Compensation Statement', statement, 'practitioner')
        return legacy_invoice_practitioner(invoice)

    def payables(self):
        for doc in self.native('Purchase Invoice',['currency','cc_cost_scope','outstanding_amount','supplier']):
            if doc.currency != 'EUR':
                frappe.throw('Seleziona un perimetro contabile in EUR.')
            venue=SHARED if doc.cc_cost_scope=='Shared' else doc.cc_center
            pro = self.invoice_practitioner(doc.name)
            suspected = not pro and frappe.db.exists('Healthcare Practitioner', {'supplier': doc.supplier})
            for line in current_rows('Purchase Invoice Item',{'parent':doc.name},fields=['net_amount','expense_account']):
                self.add('purchase',line.net_amount,doc.posting_date,venue,'Purchase Invoice',doc.name,pro,line.expense_account)
                if not pro and not suspected:
                    self.add('overhead',line.net_amount,doc.posting_date,venue,'Purchase Invoice',doc.name,'',line.expense_account)
            if suspected:
                self.add('missing',1,doc.posting_date,venue,'Purchase Invoice',doc.name)
            self.add('supplier_due',doc.outstanding_amount,doc.posting_date,venue,'Purchase Invoice',doc.name,pro)

    def payments(self):
        for pe in self.native('Payment Entry',['party_type','payment_type','paid_amount','received_amount',
                                              'paid_from_account_currency','paid_to_account_currency','cc_operational_receipt']):
            if pe.party_type not in ('Supplier','Customer') or pe.payment_type not in ('Pay','Receive'):
                continue
            if {pe.paid_from_account_currency,pe.paid_to_account_currency} != {'EUR'}:
                frappe.throw('I movimenti in più valute richiedono un prospetto dedicato.')
            cash = amount(pe.received_amount) if pe.payment_type=='Receive' else -amount(pe.paid_amount)
            if pe.party_type=='Customer':
                if pe.cc_operational_receipt:
                    raw=frappe.db.get_value('CC Operational Receipt',pe.cc_operational_receipt,'allocations')
                    if raw:
                        self.receipt_lines(json.loads(raw),pe.posting_date,pe.cc_center,'Payment Entry',pe.name)
                        continue
                self.add('collected',cash,pe.posting_date,pe.cc_center,'Payment Entry',pe.name)
                continue
            paid = -cash
            residual = paid
            for ref in current_rows('Payment Entry Reference',{'parent':pe.name,'reference_doctype':'Purchase Invoice'},
                                    fields=['reference_name','allocated_amount']):
                attrs=frappe.db.get_value('Purchase Invoice',ref.reference_name,['cc_center','cc_cost_scope'],as_dict=True)
                if not attrs:
                    continue
                value=amount(ref.allocated_amount) * (1 if paid>=0 else -1)
                residual-=value
                if attrs.cc_center not in self.centers:
                    continue
                venue=SHARED if attrs.cc_cost_scope=='Shared' else attrs.cc_center
                pro = self.invoice_practitioner(ref.reference_name)
                self.add('supplier_paid',value,pe.posting_date,venue,'Payment Entry',pe.name,pro)
                if pro:
                    self.add('professional_paid',value,pe.posting_date,venue,'Payment Entry',pe.name,pro)
            if residual:
                self.add('supplier_paid',residual,pe.posting_date,pe.cc_center,'Payment Entry',pe.name)

    def receipt_lines(self, lines, day, venue, doctype, name):
        for line in lines:
            pro=frappe.db.get_value('Patient Appointment',line['appointment'],'practitioner')
            self.add('collected',Decimal(line['cents'])/100,day,venue,doctype,name,pro)

    def operating(self):
        from centrochange_core.finance.patient_billing import session_balances
        from centrochange_core.finance.compensation import management_summary
        for venue in self.centers:
            receipts=current_rows('CC Operational Receipt',{'center':venue,'receipt_date':['between',[self.start,self.end]]},
                                  fields=['name','allocations','receipt_date'])
            for receipt in receipts:
                lines=json.loads(receipt.allocations)
                source=(lines[0].get('reversal_of') if lines else '') or receipt.name
                if not frappe.db.exists('Payment Entry',{'cc_operational_receipt':source,'docstatus':['in',[1,2]]}):
                    self.receipt_lines(lines,receipt.receipt_date,venue,'CC Operational Receipt',receipt.name)
            sessions=current_rows('Patient Appointment',{'cc_center':venue,'appointment_date':['between',[self.start,self.end]]},
                                  fields=['name','patient','practitioner'])
            for patient in {s.patient for s in sessions}:
                for s in session_balances(patient,venue):
                    if not s['invoice']:
                        self.add('operating_due',s['remaining'],s['date'],venue,'Patient Appointment',s['appointment'],s['practitioner'])
            for practitioner in {s.practitioner for s in sessions if s.practitioner}:
                p=management_summary(venue,practitioner,self.start,self.end)
                for session in p['sessions']:
                    known=session['theoretical'] is not None
                    self.add('theoretical' if known else 'missing',
                             amount(session['theoretical']) + amount(session['adjustment']) if known else 1,
                             session['date'],venue,'Patient Appointment',session['appointment'],practitioner)
            for s in current_rows('CC Compensation Statement',{'center':venue,'action':'Authorize',
                                  'posting_date':['between',[self.start,self.end]]},
                                  fields=['name','posting_date','total','practitioner']):
                self.add('authorized',s.total,s.posting_date,venue,'CC Compensation Statement',s.name,s.practitioner)


@frappe.whitelist(methods=['GET'])
def dashboard(center, start, end, practitioner=None, category=None, include_documents=1, company_anchor=None):
    if not allowed(write=True):
        frappe.throw('La panoramica economica è riservata alla gestione autorizzata.',frappe.PermissionError)
    start,end=_interval(start,end)
    scopes={r.name:r.branch or r.name for r in operational_centers()}
    if company_anchor:
        from centrochange_core.finance.guards import administration_centers
        offices = administration_centers(company_anchor)
        scopes = {k:v for k,v in scopes.items() if k in offices}
    if not scopes or center!='*' and center not in scopes:
        frappe.throw('Sede economica non disponibile.',frappe.PermissionError)
    for venue in scopes:
        require_finance(venue)
    projection=Projection(scopes,start,end)
    projection.sales(); projection.payables(); projection.payments(); projection.operating()
    labels={**scopes,SHARED:'Costi condivisi', MIXED:'Fatture multisede'}
    data=summarize(projection.facts,labels,start,end,center,practitioner,category,
                   include_documents=bool(frappe.utils.cint(include_documents)))
    # get_list applies native permissions and the same mixed-invoice scope used by the archive.
    from centrochange_core.finance.documents import PRINTABLE
    requested = defaultdict(set)
    for row in data['documents']:
        if row['type'] in PRINTABLE:
            requested[row['type']].add(row['name'])
    links = {}
    for doctype, names in requested.items():
        keys = sorted(names)
        for start_at in range(0, len(keys), 500):
            try:
                rows = frappe.get_list(doctype, filters={'name': ['in', keys[start_at:start_at+500]],
                    'cc_center': ['in', list(scopes)]}, fields=['name','cc_center'], page_length=500)
            except frappe.PermissionError:
                break
            links.update({(doctype,r.name): r.cc_center for r in rows})
    for row in data['documents']:
        venue = links.get((row['type'],row['name']))
        if venue:
            row['archive_center'] = venue
    data['limitations']=[
        'Risultato economico = fatturato netto − compensi dovuti (incluse le correzioni) − altre spese nette. Le fatture dei professionisti non vengono sottratte due volte.',
        'Gli incassi e i pagamenti sono quelli del periodo scelto. Per le fatture del periodo vedi quanto resta da incassare o pagare oggi.',
        'Le sedute da fatturare sono separate dalle fatture da incassare. Le spese comuni sono incluse nel totale di tutte le sedi.',
    ]
    if data['totals']['missing']:
        data['limitations'].append('Margine da determinare: mancano condizioni economiche o associazioni di fatture professionali.')
    if category or practitioner:
        data['limitations'].append('Il filtro include le sole righe attribuibili esplicitamente. Una categoria di spesa non determina un margine.')
    return data
