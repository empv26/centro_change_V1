"""Patient worklist and the three audited actions on native AR documents."""
from collections import defaultdict
from decimal import Decimal
import json

import frappe
from centrochange_core.finance import bridge, operational_receipts as receipts, receivables
from centrochange_core.finance.guards import patient_context, require_finance, require_receivables
from centrochange_core.finance.receipt_posting import apply_to_invoice, native_payment
from centrochange_core.security.audit import append, atomic, retry_deadlock_once, serialize
from centrochange_core.security.guards import centers, current_rows, is_manager
from centrochange_core.security.lifecycle import lock


def _minor(value):
    return int((Decimal(str(value or 0)) * 100).quantize(Decimal(1)))


def _invoice_rows(patient, center):
    # Recover the session through the immutable line source, including credit notes.
    suffix = ' for update' if frappe.flags.get('cc_permission_current_read') else ''
    return frappe.db.sql('''select s.appointment, i.amount, i.parent, p.docstatus, p.is_return,
        p.outstanding_amount, p.customer, p.cc_center, p.grand_total,
        (select count(*) from `tabSales Invoice Item` other where other.parent=p.name) as item_count,
        (select coalesce(sum(r.allocated_amount),0) from `tabPayment Entry Reference` r
           join `tabPayment Entry` pe on pe.name=r.parent where r.reference_doctype='Sales Invoice'
           and r.reference_name=p.name and pe.docstatus=1 and coalesce(pe.cc_operational_receipt,'')='') as external_paid,
        (select coalesce(sum(r.allocated_amount),0) from `tabPayment Entry Reference` r
           join `tabPayment Entry` pe on pe.name=r.parent where r.reference_doctype='Sales Invoice'
           and r.reference_name=p.name and pe.docstatus=1) as native_cash
        from `tabCC Economic Source Link` s join `tabSales Invoice Item` i on i.cc_economic_source=s.name
        join `tabSales Invoice` p on p.name=i.parent where s.patient=%s and s.center=%s and p.docstatus<2''' + suffix,
        (patient, center), as_dict=True)


def session_balances(patient, center):
    """Internal, authorized by the caller. Amounts are attributed only with source evidence."""
    rows = current_rows('Patient Appointment', {'patient': patient, 'cc_center': center, 'cc_economic_state': 'Due',
        'cc_closure_state': ['in', ['Closed','Auto Locked']]},
        fields=['name','appointment_date','cc_service_label','practitioner','practitioner_name','cc_paid',
                'cc_price_snapshot','cc_currency_snapshot'])
    allocations = receipts.allocated(patient, center)
    documents = defaultdict(list)
    for line in _invoice_rows(patient, center):
        documents[line.appointment].append(line)
    result = []
    for row in rows:
        price = _minor(row.cc_price_snapshot)
        paid = allocations.get(row.name, 0)
        invoice = draft = invoice_center = None
        invoiced = adjusted = 0
        pending = False
        for line in documents[row.name]:
            if line.is_return:
                if line.docstatus == 1:
                    adjusted += _minor(line.amount)
            elif line.docstatus == 0:
                draft = line.parent
                invoice_center = line.cc_center
            else:
                invoice = line.parent
                invoice_center = line.cc_center
                invoiced += _minor(line.amount)
                external = _minor(line.external_paid)
                if line.item_count == 1:
                    paid += external
                elif external:
                    # A general invoice payment can settle every line, but never invent a partial split.
                    if _minor(line.outstanding_amount) == 0 and _minor(line.native_cash) == _minor(line.grand_total):
                        paid = max(paid, price)
                    else:
                        pending = True
        if row.cc_paid and paid == 0:
            # Earlier closure records can include the binary settlement alone.
            paid = price
            pending = True
        result.append({'appointment': row.name, 'date': str(row.appointment_date), 'service': row.cc_service_label,
            'practitioner': row.practitioner, 'practitioner_name': row.practitioner_name, 'center': center,
            'tariff': price/100, 'paid': paid/100, 'invoiced': invoiced/100, 'adjustments': adjusted/100,
            'remaining': max(0, price+adjusted-paid)/100, 'invoice': invoice, 'draft': draft,
            'invoice_center': invoice_center, 'currency': row.cc_currency_snapshot, 'allocation_pending': pending})
    return result


def native_history(patient, center):
    """Report legacy invoice-level payments only within the finance actor's document scope."""
    payments = frappe.db.sql("""select pe.name as payment, pe.posting_date, pe.mode_of_payment, r.reference_name,
        r.allocated_amount, si.cc_center as invoice_center from `tabPayment Entry Reference` r
        join `tabPayment Entry` pe on pe.name=r.parent join `tabSales Invoice` si on si.name=r.reference_name
        where pe.docstatus=1 and r.reference_doctype='Sales Invoice' and coalesce(pe.cc_operational_receipt,'')=''
        and exists (select 1 from `tabSales Invoice Item` i join `tabCC Economic Source Link` src
        on src.name=i.cc_economic_source where i.parent=si.name and src.patient=%s and src.center=%s)
        order by pe.posting_date desc, pe.name""", (patient,center),as_dict=True)
    records = []
    for row in payments:
        if not (frappe.has_permission('Sales Invoice','read',row.reference_name)
                and frappe.has_permission('Payment Entry','read',row.payment)):
            continue
        lines = frappe.db.sql("""select s.patient,s.center,s.appointment,s.session_date,s.service_label
            from `tabSales Invoice Item` i join `tabCC Economic Source Link` s on s.name=i.cc_economic_source
            where i.parent=%s""", row.reference_name,as_dict=True)
        belongs = all(s.patient==patient and s.center==center for s in lines)
        allocations = [{'appointment':s.appointment,'appointment_date':s.session_date,'service_label':s.service_label,
                        'cents':_minor(row.allocated_amount)} for s in lines if len(lines)==1]
        records.append({'name':row.payment+' / '+row.reference_name,'payment':row.payment,
            'date':str(row.posting_date),'center':center,'mode_of_payment':row.mode_of_payment,
            'reason':'Pagamento nativo della fattura '+row.reference_name,'native':True,
            'amount':row.allocated_amount if belongs else None, 'allocations':allocations,
            'reversed':False,'reversal_of':None})
    return records


@frappe.whitelist(methods=['GET'])
def position(patient, center):
    patient_context(patient, center)
    scopes = current_rows('Patient Appointment', {'patient': patient}, pluck='cc_center')
    scopes = set(scopes) & (set(scopes) if is_manager() else set(centers()))
    rows, history = [], []
    for scope in sorted(scopes):
        try:
            patient_context(patient, scope)
        except frappe.PermissionError:
            continue
        rows.extend(session_balances(patient, scope))
        history.extend(native_history(patient, scope))
        for receipt in receipts.history(patient, scope):
            entries = receipt['allocations']
            payment = frappe.db.get_value('Payment Entry', {'cc_operational_receipt': receipt['name']},'name')
            pending = not payment and not receipt['reversed'] and not any(e.get('reversal_of') for e in entries)
            history.append({'name': receipt['name'], 'date': str(receipt['receipt_date']), 'center': scope,
                'mode_of_payment': receipt['mode_of_payment'], 'amount': sum(x['cents'] for x in entries)/100,
                'reason': receipt['reason'], 'reversed': receipt['reversed'], 'allocations': entries,
                'reversal_of': next((x.get('reversal_of') for x in entries if x.get('reversal_of')), None),
                'payment': payment, 'posting_pending':pending})
    # The method menu uses native accounts already configured for this synthetic company.
    company = frappe.db.get_value('Branch', center, 'cc_company')
    from centrochange_core.finance.catalog import public_methods
    options = public_methods(company)
    methods = [m['name'] for m in options]
    family = []
    customer = frappe.db.get_value('Patient', patient, 'customer')
    if customer:
        for relative in current_rows('Patient', {'customer': customer}, fields=['name','patient_name']):
            if relative.name != patient and frappe.has_permission('Patient', 'read', relative.name):
                family.append({'name': relative.name, 'label': relative.patient_name})
    rows.sort(key=lambda r:(r['date'], r['appointment']))
    history.sort(key=lambda r:(r['date'],r['name']), reverse=True)
    due = [r for r in rows if r['remaining'] > 0 and not r['allocation_pending']]
    return {'patient': patient, 'customer': customer,
            'customer_label': frappe.db.get_value('Customer', customer, 'customer_name') if customer else None,
            'sessions': rows, 'due_count': len(due),
            'due_total': sum(_minor(r['remaining']) for r in due)/100, 'receipts': history, 'methods': methods, 'payment_labels': {m['name']:m['label'] for m in options},
            'pending_posting_total':sum(_minor(r['amount']) for r in history if r.get('posting_pending'))/100,
            'related_patients': family, 'unallocated_count': sum(r['allocation_pending'] for r in rows)}


def _selection(raw):
    raw = frappe.parse_json(raw) if isinstance(raw, str) else raw
    if not isinstance(raw, list) or not 1 <= len(raw) <= 100 or any(not isinstance(x,str) or not x for x in raw):
        frappe.throw('Seleziona da 1 a 100 sedute.')
    if len(set(raw)) != len(raw):
        frappe.throw('Ogni seduta può essere selezionata una sola volta.')
    return sorted(raw)


def _amounts(raw, eligible):
    if raw is None:
        return {key: _minor(row['remaining']) for key, row in eligible.items() if row['remaining'] > 0}
    raw = frappe.parse_json(raw) if isinstance(raw,str) else raw
    if not isinstance(raw, list):
        frappe.throw('Indica gli importi attribuiti alle sedute.')
    amounts = {}
    for entry in raw:
        if not isinstance(entry, dict) or entry.get('appointment') not in eligible or entry['appointment'] in amounts:
            frappe.throw('Seleziona una sola ripartizione per ogni seduta scelta.')
        amounts[entry['appointment']] = receipts.cents(entry.get('amount'))
    return amounts


@frappe.whitelist(methods=['POST'])
@retry_deadlock_once
@atomic
def process(patient, center, action, appointments, request_key, reason, posting_date=None,
            mode_of_payment=None, allocations=None):
    lock()
    company = require_receivables(center)
    patient_context(patient, center, True)
    if action not in ('payment', 'invoice', 'payment_and_invoice') or not reason or not reason.strip() or len(reason)>2000:
        frappe.throw('Seleziona un’azione e indica la causale.')
    selected = _selection(appointments)
    key = receivables.key('patient-billing', request_key)
    date = frappe.utils.getdate(posting_date) if posting_date else frappe.utils.getdate()
    if date > frappe.utils.getdate():
        frappe.throw('La data di registrazione non può essere futura.')
    rows = current_rows('Patient Appointment', {'name': ['in',selected]},
                        fields=['name','patient','cc_center','company','cc_currency_snapshot'])
    if len(rows) != len(selected):
        frappe.throw('Selezione non disponibile.', frappe.PermissionError)
    owner = frappe.db.get_value('Patient', patient, 'customer', for_update=True)
    couples = sorted({(r.patient,r.cc_center) for r in rows})
    for other, venue in couples:
        patient_context(other, venue, True)
        require_receivables(venue)
        if not owner or frappe.db.get_value('Patient', other, 'customer', for_update=True) != owner:
            frappe.throw('Le sedute devono condividere l’intestatario fiscale.')
    if any(r.company != company or r.cc_currency_snapshot != 'EUR' for r in rows):
        frappe.throw('Le sedute devono condividere società e valuta EUR.')
    # Same key and payload returns the original references, also after settlement revisions change.
    raw = frappe.parse_json(allocations) if isinstance(allocations,str) else allocations
    normalized = sorted(raw, key=lambda a: str(a.get('appointment','')) if isinstance(a,dict) else '') if isinstance(raw,list) else raw
    from hashlib import sha256
    fingerprint = sha256(serialize([patient,center,action,selected,str(posting_date or ''),mode_of_payment,normalized,reason]).encode()).hexdigest()
    marker = serialize({'key':key})
    previous = frappe.db.get_value('CC Audit Event', {'event_type':'PATIENT_BILLING_COMPLETED','before_state':marker},
                                   'after_state', for_update=True)
    if previous:
        stored = json.loads(previous)
        if stored['fingerprint'] != fingerprint:
            frappe.throw('La richiesta è già stata usata con dati diversi.')
        return {**stored['result'], 'replay':True}
    balances = {s['appointment']:s for other,venue in couples for s in session_balances(other,venue)}
    if any(name not in balances or balances[name]['allocation_pending'] for name in selected):
        frappe.throw('Verifica sedute, chiusura e attribuzione di eventuali incassi preesistenti.')
    eligible = {name:balances[name] for name in selected}
    by_name = {r.name:r for r in rows}
    response = {'invoice':None,'receipts':[],'payments':[],'replay':False}
    if action in ('invoice','payment_and_invoice'):
        sources = [bridge.capture(name,reason)['name'] for name in selected]
        drafted = receivables.draft(sources,date,date,key,reason)
        response['invoice'] = receivables.submit(drafted['name'], reason)['name']
    if action in ('payment','payment_and_invoice'):
        amounts = _amounts(raw,eligible)
        if not amounts or not mode_of_payment:
            frappe.throw('Seleziona un metodo e almeno un importo positivo da incassare.')
        groups = defaultdict(list)
        for name, amount in amounts.items():
            b=eligible[name]
            if amount > _minor(b['remaining']) or b['draft']:
                frappe.throw('L’importo supera il residuo o è presente una fattura in bozza.')
            r=by_name[name]
            groups[r.patient,r.cc_center].append({'appointment':name,'amount':amount/100})
        for (other,venue), entries in groups.items():
            receipt_key = sha256(serialize([key,other,venue]).encode()).hexdigest()
            receipt = receipts._record(other,venue,date,mode_of_payment,reason,receipt_key,entries,allow_invoice=True,
                remaining_by_session={e['appointment']:_minor(eligible[e['appointment']]['remaining']) for e in entries})
            response['receipts'].append(receipt['name'])
            payment = native_payment(frappe.get_doc('CC Operational Receipt',receipt['name']),owner,reason)
            response['payments'].append(payment.name)
            invoices = {response['invoice'] or eligible[e['appointment']]['invoice'] for e in entries}
            for invoice_name in sorted(n for n in invoices if n):
                invoice = receivables.invoice(invoice_name,True)
                apply_to_invoice(invoice,reason)
    append('PATIENT_BILLING_COMPLETED','Patient',patient,{'key':key},{'fingerprint':fingerprint,'result':response},reason)
    return response


@frappe.whitelist(methods=['POST'])
@retry_deadlock_once
@atomic
def post_receipt(patient, center, receipt, reason):
    """Account for existing money without recording another receipt or changing its date."""
    from centrochange_core.finance.receipt_posting import _net_receipts, posting_prerequisite
    lock()
    require_receivables(center)
    patient_context(patient, center, True)
    if not reason or not reason.strip() or len(reason)>2000:
        frappe.throw('Indica la causale della contabilizzazione.')
    doc=frappe.get_doc('CC Operational Receipt',receipt,for_update=True)
    if (doc.patient,doc.center)!=(patient,center):
        frappe.throw('Incasso non disponibile in questa posizione.',frappe.PermissionError)
    entries=_net_receipts(patient,center).get(doc.name)
    if not entries:
        frappe.throw('Le rettifiche e gli incassi stornati non possono essere contabilizzati.')
    for entry in entries:
        if not frappe.has_permission('Patient Appointment','read',entry['appointment']):
            frappe.throw('Accesso non autorizzato alla seduta.',frappe.PermissionError)
    current_customer=frappe.db.get_value('Patient',patient,'customer',for_update=True)
    existing=frappe.db.get_value('Payment Entry',{'cc_operational_receipt':doc.name},'name',for_update=True)
    if not existing:
        missing=posting_prerequisite(doc,current_customer)
        if missing:
            frappe.throw(missing)
    payment=native_payment(doc,current_customer,reason)
    names=[e['appointment'] for e in entries]
    invoice_names=frappe.db.sql("""select distinct si.name from `tabSales Invoice` si
        join `tabSales Invoice Item` i on i.parent=si.name join `tabCC Economic Source Link` s
        on s.name=i.cc_economic_source where si.docstatus=1 and si.is_return=0 and s.appointment in %s""",
        (tuple(names),),pluck=True)
    for name in sorted(invoice_names):
        apply_to_invoice(receivables.invoice(name,True),reason)
    return {'payment':payment.name,'replay':bool(existing)}


def _configuration_company():
    """Let the manager prepare methods before verification. Posting still requires it."""
    from centrochange_core.finance.guards import require_company, require_finance_manager
    require_finance_manager()
    company = require_company()
    if frappe.conf.get('cc_synthetic_dev') == 0:
        settings = frappe.get_doc('CC Finance Settings')
        if settings.company != company or settings.simulation_only != 1:
            frappe.throw('Verifica la società prima di configurare i pagamenti.', frappe.PermissionError)
    return company


@frappe.whitelist(methods=['GET'])
def payment_configuration():
    company = _configuration_company()
    accounts = current_rows('Account', {'company':company,'disabled':0,'is_group':0,
                            'account_currency':'EUR','account_type':['in',['Bank','Cash']]},
                            fields=['name','account_name','account_type'])
    from centrochange_core.finance.catalog import payment_methods, payment_label
    configured = payment_methods(company)
    labels = {m['label'] for m in configured}
    # Offer familiar additional methods only. Never select an unmapped method for a transaction.
    candidates = current_rows('Mode of Payment', {'enabled': 1}, fields=['name','type'])
    for label in ('Contanti', 'POS', 'Bonifico'):
        if label in labels or any(payment_label(m['name'], m['type']) == label for m in configured):
            continue
        matches = [r for r in candidates if payment_label(r.name, r.type) == label]
        native = next((r for r in matches if r.name == label), matches[0] if matches else None)
        configured.append({'name': native.name if native else label, 'type': native.type if native else
                           ('Cash' if label == 'Contanti' else 'Bank'), 'account': None, 'label': label})
    return {'company': company, 'accounts': accounts, 'methods': configured}


@frappe.whitelist(methods=['POST'])
@atomic
def configure_payment_mode(name, account, reason, request_key, expected_account=None, display_label=None, expected_label=None):
    """Update a single company mapping. Previously posted payments retain their GL account."""
    lock()
    company = _configuration_company()
    key = receivables.key('payment-mode', request_key)
    if not reason or not reason.strip() or len(reason)>2000:
        frappe.throw('Indica la causale della configurazione.')
    if not isinstance(name,str) or not name.strip() or len(name)>140:
        frappe.throw('Indica il nome del metodo di pagamento.')
    bank = frappe.get_doc('Account',account,for_update=True)
    if (bank.company!=company or bank.account_type not in ('Cash','Bank') or bank.account_currency!='EUR'
            or bank.disabled or bank.is_group):
        frappe.throw('Seleziona un conto banca o cassa EUR attivo della società.',frappe.PermissionError)
    marker=serialize({'key':key})
    payload=[name,account,expected_account or '',reason]
    if display_label is not None:
        if not isinstance(display_label, str) or len(display_label.strip()) > 100:
            frappe.throw('Usa un nome operativo di massimo 100 caratteri.')
        display_label = display_label.strip()
        payload.extend([display_label, expected_label or ''])
    existing=frappe.db.get_value('CC Audit Event',{'event_type':'PAYMENT_MODE_MAPPED','before_state':marker},
                                 'after_state',for_update=True)
    if existing:
        if json.loads(existing)['payload']!=payload:
            frappe.throw('La richiesta è già stata usata con dati diversi.')
        return {'name':name,'account':account,'replay':True}
    if frappe.db.exists('Mode of Payment', name):
        mode=frappe.get_doc('Mode of Payment',name,for_update=True)
        if not mode.enabled:
            frappe.throw('Il metodo di pagamento è disattivato.')
    else:
        mode=frappe.new_doc('Mode of Payment')
        mode.update({'mode_of_payment':name.strip(),'enabled':1,'type':bank.account_type})
    matches=[r for r in mode.accounts if r.company==company]
    if len(matches)>1:
        frappe.throw('Il metodo contiene più conti per la stessa società.')
    previous=matches[0].default_account if matches else None
    if (previous or '') != (expected_account or ''):
        frappe.throw('Il conto è cambiato. Ricarica la configurazione prima di salvarla.')
    if mode.type in ('Cash','Bank') and mode.type!=bank.account_type:
        frappe.throw('Il tipo di conto deve corrispondere al tipo del metodo di pagamento.')
    mapping = matches[0] if matches else mode.append('accounts', {'company': company})
    mapping.default_account = account
    if display_label is not None:
        from centrochange_core.finance.catalog import payment_methods
        previous_label = next((m['custom_label'] for m in payment_methods(company) if m['name'] == name), '')
        if previous_label != (expected_label or ''):
            frappe.throw('Il nome del metodo è cambiato. Riapri la configurazione prima di salvare.')
        mapping.cc_payment_label = display_label
    mode.save(ignore_permissions=True)
    if display_label is not None and any(m['needs_label'] for m in payment_methods(company) if m['name'] == mode.name):
        frappe.throw('Scegli un nome distinto per questo metodo di pagamento.')
    append('PAYMENT_MODE_MAPPED',mode.doctype,mode.name,{'key':key},{'previous':previous,'payload':payload},reason)
    return {'name':mode.name,'account':account,'replay':False}
