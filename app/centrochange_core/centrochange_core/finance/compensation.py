"""Compensation decisions relate performed appointments to native supplier documents.

A statement approves amounts per appointment. Money received and paid is read from
the native documents. A deferral records a decision without consuming an entitlement.
"""
from collections import defaultdict
from decimal import Decimal, InvalidOperation

import frappe

from centrochange_core.finance.guards import require_finance, require_receivables, require_session_scope, require_payables, receivable_profile
from centrochange_core.finance.professional_economics import configure_permission, digest, grouped_keys, latest_expectations, threshold
from centrochange_core.security.audit import append, atomic, internal_write
from centrochange_core.security.guards import current_rows, is_manager, practitioner_for, roles
from centrochange_core.security.lifecycle import lock

STATEMENT = 'CC Compensation Statement'
COMPARISON = 'CC Professional Comparison'
RULE = 'CC Compensation Rule'
ZERO = Decimal('0.00')


def money(value):
    try:
        result = Decimal(str(value))
        if not result.is_finite() or abs(result) > Decimal('1000000000') or result != result.quantize(Decimal('.01')):
            raise ValueError
        return result.quantize(Decimal('.01'))
    except (InvalidOperation, ValueError):
        frappe.throw('Indica un importo valido con al massimo due decimali.')


def _forbidden():
    frappe.throw('Il prospetto non è disponibile per questo account.', frappe.PermissionError)


def _scope(center, practitioner, write=False):
    if not center:
        _forbidden()
    if 'CC Professional' in roles() and not is_manager():
        own = practitioner_for()
        if write or not own or (practitioner and practitioner != own):
            _forbidden()
        return own, True
    if write:
        configure_permission(center)
        require_receivables(center)
    else:
        require_finance(center)
        if 'CC Accountant' in roles() and not is_manager() and 'CC Secretariat' not in roles():
            _forbidden()
    if not practitioner:
        own = practitioner_for() if not write else None
        if own:
            return own, True
        frappe.throw('Seleziona un professionista.')
    return practitioner, False


def _rules(center, practitioner):
    return current_rows(RULE, {'center':center, 'practitioner':practitioner}, fields=[
        'name','service_item','valid_from','valid_to','basis','value','currency','creation',
        'periodicity','unpaid_policy','use_threshold','suggestion_threshold'])


def _applies(rule, item, day):
    return (not rule.service_item or rule.service_item == item) and rule.valid_from <= day and (
        not rule.valid_to or day <= rule.valid_to)


def _rate(rules, item, day):
    candidates = [r for r in rules if _applies(r, item, day)]
    return max(candidates, key=lambda r:(bool(r.service_item), r.valid_from, r.creation, r.name), default=None)


def protect_historical_terms(data):
    """Retroactive first-time configuration may fill a gap, never reprice performed work."""
    rules = _rules(data['center'], data['practitioner'])
    prior = [r for r in rules if (r.service_item or None) == data['service_item'] and r.valid_from == data['valid_from']]
    if prior:
        frappe.throw('Una condizione della stessa tipologia ha già questa decorrenza.')
    if not rules:
        return
    filters = {'cc_center':data['center'], 'practitioner':data['practitioner'], 'cc_performed':1,
               'appointment_date':['>=', data['valid_from']]}
    if data['service_item']:
        filters['cc_service_item'] = data['service_item']
    for row in current_rows('Patient Appointment', filters, fields=['cc_service_item','appointment_date']):
        if data['valid_to'] and row.appointment_date > data['valid_to']:
            continue
        old = _rate(rules, row.cc_service_item, row.appointment_date)
        if old and (bool(data['service_item']),data['valid_from']) >= (bool(old.service_item),old.valid_from):
            frappe.throw('Questa decorrenza cambierebbe il compenso di una seduta già svolta. Scegli una data successiva.')


def _earned(rule, price):
    if rule is None:
        return None
    if rule.basis == 'Fixed Amount':
        return money(rule.value)
    return (money(price) * Decimal(str(rule.value)) / 100).quantize(Decimal('.01'))


def _payment_rows(invoice):
    rows = frappe.db.sql("""
        SELECT pe.name, pe.posting_date, pe.payment_type, SUM(ref.allocated_amount) AS amount
          FROM `tabPayment Entry Reference` ref JOIN `tabPayment Entry` pe ON pe.name=ref.parent
         WHERE ref.parenttype='Payment Entry' AND ref.reference_doctype='Purchase Invoice'
           AND ref.reference_name=%s AND pe.docstatus=1
           AND pe.party_type='Supplier' AND pe.party=%s AND pe.company=%s
         GROUP BY pe.name, pe.posting_date, pe.payment_type ORDER BY pe.posting_date, pe.name
    """, (invoice.name, invoice.supplier, invoice.company), as_dict=True)
    return [dict(name=r.name, date=r.posting_date, amount=float(money(r.amount) * (-1 if r.payment_type == 'Receive' else 1))) for r in rows]


def _statement_view(doc, comparisons):
    result = dict(name=doc.name, date=doc.posting_date, total=doc.total, action=doc.action,
                  published=bool(doc.published_at), lines=[], purchase_invoice=None,
                  billed=0.0, paid=0.0, payments=[], difference=None, invoice_status=None,
                  difference_accepted=False, file_available=False)
    for line in doc.lines:
        result['lines'].append(dict(appointment=line.appointment, service_item=line.service_item,
            date=line.session_date, amount=line.amount, adjustment=line.adjustment))
    for comparison in sorted(comparisons, key=lambda r:(r.creation, r.name), reverse=True):
        invoice = frappe.db.get_value('Purchase Invoice', comparison.purchase_invoice,
            ['name','supplier','company','currency','cc_center','cc_incoming_source','docstatus','status','bill_no',
             'net_total','grand_total','outstanding_amount'], as_dict=True)
        if not invoice or invoice.docstatus == 2:
            continue
        if invoice.supplier != doc.supplier or invoice.cc_center != doc.center or invoice.currency != 'EUR':
            continue
        payments = _payment_rows(invoice) if invoice.docstatus == 1 else []
        original = (frappe.db.get_value('CC Incoming Invoice', invoice.cc_incoming_source, 'payload_file')
                    if invoice.cc_incoming_source else None)
        result.update(purchase_invoice=invoice.name, invoice_number=invoice.bill_no, invoice_status=invoice.status,
                      invoice_total=invoice.grand_total, invoice_outstanding=invoice.outstanding_amount,
                      billed=invoice.net_total if invoice.docstatus == 1 else 0,
                      paid=float(sum(money(p['amount']) for p in payments)), payments=payments,
                      difference=float(money(invoice.net_total)-money(doc.total)),
                      difference_accepted=bool(comparison.accepted_difference), file_available=bool(original))
        break
    return result


def _old_comparisons(filters):
    return current_rows(COMPARISON,{**filters,'statement':['is','not set']},
        fields=['name','purchase_invoice','center','practitioner','expectations_json','state',
                'expected_known','expected_amount','received_amount','currency','creation'])


def _legacy_ids(row):
    try:
        ids=frappe.parse_json(row.expectations_json)
    except (TypeError,ValueError):
        return []
    return ids if isinstance(ids,list) and all(isinstance(v,str) and v for v in ids) else []


def legacy_invoice_practitioner(invoice_name):
    rows = _old_comparisons({'purchase_invoice':invoice_name})
    if not rows:
        return None
    doc = frappe.db.get_value('Purchase Invoice',invoice_name,['cc_center','supplier','currency','docstatus','is_return'],as_dict=True)
    practitioners={r.practitioner for r in rows}
    if (not doc or doc.docstatus!=1 or doc.is_return or len(practitioners)!=1
            or {r.center for r in rows}!={doc.cc_center} or {r.currency for r in rows}!={doc.currency}):
        return None
    pro=next(iter(practitioners))
    ids={key for r in rows for key in _legacy_ids(r)}
    amounts=current_rows('CC Professional Expectation',{'name':['in',list(ids)]},
        fields=['name','center','practitioner','supplier','currency']) if ids else []
    if any((r.center,r.practitioner,r.supplier,r.currency)!=(doc.cc_center,pro,doc.supplier,doc.currency)
           for r in amounts):
        return None
    if ids and len(amounts)==len(ids):
        return pro
    return pro if _supplier_practitioners(doc.supplier)=={pro} else None


def _legacy_position(center, practitioner, matched):
    """Retain native amounts once per invoice. Allocate only unambiguous immutable snapshots."""
    invoices, allocated, pending, used = [], {}, set(), set()
    invoice_sessions={}
    unresolved_scope=False
    grouped=defaultdict(list)
    for row in _old_comparisons({'center':center,'practitioner':practitioner}):
        grouped[row.purchase_invoice].append(row)
    for name, comparisons in grouped.items():
        native=frappe.db.get_value('Purchase Invoice',name,
            ['name','posting_date','bill_no','supplier','company','cc_center','currency','docstatus','is_return',
             'net_total','grand_total','outstanding_amount'],as_dict=True)
        if not native or native.docstatus!=1 or native.is_return:
            continue
        attributable=legacy_invoice_practitioner(name)==practitioner
        exact=attributable and name not in matched
        candidates=[]
        involved=set()
        for row in sorted(comparisons,key=lambda r:(r.creation,r.name)):
            ids=_legacy_ids(row)
            if not ids:
                unresolved_scope=True
                exact=False
                continue
            facts=current_rows('CC Professional Expectation',{'name':['in',ids]},
                fields=['name','center','practitioner','supplier','currency','appointment','amount','amount_known','state'])
            amounts={}
            for fact in facts:
                if fact.center!=center or fact.practitioner!=practitioner or not fact.appointment:
                    exact=False
                    unresolved_scope=True
                    continue
                involved.add(fact.appointment)
                if (fact.supplier!=native.supplier or fact.currency!=native.currency or fact.state!='OK'
                        or not fact.amount_known or fact.appointment in amounts):
                    exact=False
                else:
                    amounts[fact.appointment]=money(fact.amount)
            if len(facts)!=len(ids):
                unresolved_scope=True
                exact=False
            candidates.append(amounts)
            if (row.state!='OK' or not row.expected_known or money(row.expected_amount)!=money(native.net_total)
                    or money(row.received_amount)!=money(native.net_total) or sum(amounts.values(),ZERO)!=money(native.net_total)):
                exact=False
        if not candidates or any(candidate!=candidates[0] for candidate in candidates):
            exact=False
        pending.update(used.intersection(involved))
        used.update(involved)
        if exact:
            allocated.update(candidates[0])
        else:
            pending.update(involved)
        if attributable and name not in matched:
            invoice_sessions[name]=involved
            payments=_payment_rows(native)
            invoices.append(dict(name=name,number=native.bill_no,date=native.posting_date,
                billed=native.net_total,outstanding=native.outstanding_amount,
                paid=sum((money(p['amount']) for p in payments),ZERO),payments=payments,allocation_pending=not exact))
    for invoice in invoices:
        if invoice_sessions[invoice['name']] & pending:
            invoice['allocation_pending']=True
    return invoices,allocated,pending,unresolved_scope

def _session_rows(center, practitioner):
    return sorted(current_rows('Patient Appointment', {'cc_center':center, 'practitioner':practitioner, 'cc_performed':1,
        'status':['!=','Cancelled']}, fields=['name','patient','appointment_date','appointment_time','cc_service_item',
        'cc_service_label','cc_price_snapshot','cc_currency_snapshot','cc_paid','cc_economic_state']),
        key=lambda r:(r.appointment_date, str(r.appointment_time), r.name))


def paid_state(row, balance):
    if balance is None:
        return bool(row.cc_paid)
    return bool(not balance['allocation_pending'] and balance['paid'] > 0 and balance['remaining'] == 0)


def _position(center, practitioner, start=None, end=None, personal=False, include_carryover=False):
    start = frappe.utils.getdate(start) if start else None
    end = frappe.utils.getdate(end) if end else None
    if start and end and start > end:
        frappe.throw('Verifica le date del periodo.')
    def in_period(day):
        return (not start or day >= start) and (not end or day <= end)

    rules = _rules(center, practitioner)
    configs = {r.name:r for r in rules}
    existing = latest_expectations(center)
    old_threshold = threshold(practitioner)
    ranks = defaultdict(int)
    allocated = defaultdict(lambda: ZERO)
    adjustments = defaultdict(lambda: ZERO)
    deferred = defaultdict(lambda: ZERO)
    materialized = {}
    statements = []
    docs = current_rows(STATEMENT, {'center':center, 'practitioner':practitioner},
                        fields=['name','creation'])
    comparison_rows = defaultdict(list)
    if docs:
        for comparison in current_rows(COMPARISON, {'statement':['in',[d.name for d in docs]]},
            fields=['statement','name','purchase_invoice','creation','accepted_difference']):
            comparison_rows[comparison.statement].append(comparison)
    for entry in sorted(docs, key=lambda d:(d.creation, d.name)):
        statement = frappe.get_doc(STATEMENT, entry.name)
        for line in statement.lines:
            materialized.setdefault(line.appointment, (line.rule, money(line.theoretical)))
            if statement.action == 'Authorize':
                allocated[line.appointment] += money(line.amount)
                adjustments[line.appointment] += money(line.adjustment or 0)
                deferred[line.appointment] = max(ZERO, deferred[line.appointment] - money(line.amount))
            else:
                deferred[line.appointment] = money(line.amount)
        if in_period(statement.posting_date) and (not personal or statement.published_at):
            statements.append(_statement_view(statement, comparison_rows[statement.name]))
    historical,previously_billed,pending,scope_hold=_legacy_position(center,practitioner,
        {r.purchase_invoice for comp in comparison_rows.values() for r in comp})
    history=[item for item in historical if in_period(item['date'])]
    sessions = []
    totals = dict(performed=0, paid_sessions=0, unpaid_sessions=0, undetermined=0, theoretical=ZERO,
                  suggested=ZERO, authorized=ZERO, deferred=ZERO, remaining=ZERO, adjustment=ZERO,
                  billed=sum((money(s['billed']) for s in statements+history), ZERO),
                  paid=sum((money(s['paid']) for s in statements+history), ZERO))
    from centrochange_core.finance.patient_billing import session_balances
    balances = {}
    for row in _session_rows(center, practitioner):
        if end and row.appointment_date > end:
            continue
        day = row.appointment_date
        rule = _rate(rules, row.cc_service_item, day)
        previous = existing.get(row.name)
        if previous and previous.rule in configs:
            rule = configs[previous.rule]
        theoretical = _earned(rule, row.cc_price_snapshot)
        if previous and previous.amount_known:
            theoretical = money(previous.amount)
        if row.name in materialized:
            rule_name, theoretical = materialized[row.name]
            rule = configs.get(rule_name)
        if row.patient not in balances:
            balances[row.patient] = {r['appointment']:r for r in session_balances(row.patient, center)}
        settled = paid_state(row, balances[row.patient].get(row.name))
        if not settled:
            ranks[row.patient] += 1
        limit = (rule.suggestion_threshold if rule and rule.use_threshold else
                 old_threshold.max_unpaid_sessions_compensated if rule and not rule.unpaid_policy and old_threshold else None)
        include = bool(rule and rule.unpaid_policy == 'Include Unpaid')
        if rule and not rule.unpaid_policy and old_threshold:
            include = True
        eligible = settled or (include and (limit is None or ranks[row.patient] <= limit))
        adjustment = adjustments[row.name]
        authorized = allocated[row.name]
        past_billed=previously_billed.get(row.name,ZERO)
        settled_historically=row.name in previously_billed
        review=scope_hold or row.name in pending or (settled_historically and authorized>0)
        if settled_historically and not review:
            theoretical=past_billed
        remaining = (max(ZERO,theoretical+adjustment-authorized-past_billed)
                     if theoretical is not None and not review else None)
        if not in_period(day) and not (include_carryover and start and day < start and (remaining or review)):
            continue
        suggested = max(ZERO, remaining - deferred[row.name]) if eligible and remaining is not None else ZERO
        held = remaining - suggested if remaining is not None else None
        sessions.append(dict(appointment=row.name, date=day, service=row.cc_service_label or row.cc_service_item,
            service_item=row.cc_service_item, center=center, paid=settled, rule=rule.name if rule else None,
            theoretical=theoretical, suggested=suggested, authorized=authorized, deferred=held,
            remaining=remaining, settled_historically=settled_historically, historical_billed=past_billed if not review else None, allocation_pending=review, adjustment=adjustment, carryover=not in_period(day)))
        totals['performed'] += 1
        totals['paid_sessions' if settled else 'unpaid_sessions'] += 1
        totals['undetermined'] += theoretical is None
        for key in ('theoretical','suggested','authorized','deferred','remaining','adjustment'):
            totals[key] += sessions[-1][key] or ZERO
    can_write = not personal and (is_manager() or 'CC Secretariat' in roles())
    supplier = frappe.db.get_value('Healthcare Practitioner',practitioner,'supplier')
    invoice_options = current_rows('Purchase Invoice', {'cc_center':center, 'supplier':supplier,
        'docstatus':0, 'is_return':0}, fields=['name','bill_no','net_total','currency']) if can_write and supplier else []
    # Display the historical service on a statement, falling back to its catalog name.
    lines = [line for statement in statements for line in statement['lines']]
    codes = {row['service_item'] for row in [*rules, *lines] if row.get('service_item')}
    labels = {item.name: item.item_name for item in current_rows('Item', {'name': ['in', sorted(codes)]},
              fields=['name','item_name'])} if codes else {}
    snapshots = {row['appointment']: row['service'] for row in sessions}
    for row in [*rules, *lines]:
        row['service_label'] = snapshots.get(row.get('appointment')) or labels.get(row.get('service_item'))
    return dict(sessions=sessions, statements=statements, historical_invoices=history, totals=totals, rules=rules, currency='EUR',
                existing_supplier_only=frappe.conf.get('cc_synthetic_dev') == 0,
                can_map_supplier=can_write and (frappe.conf.get('cc_synthetic_dev') == 1 or is_manager()),
                can_write=can_write, supplier=supplier if can_write else None, invoice_options=invoice_options)



def management_summary(center, practitioner, start=None, end=None):
    require_finance(center)
    return _position(center, practitioner, start, end)


@frappe.whitelist(methods=['GET'])
def summary(center, practitioner=None, start=None, end=None, include_carryover=0, company_view=0):
    practitioner, personal = _scope(center, practitioner)
    carry = bool(frappe.utils.cint(include_carryover))
    if not frappe.utils.cint(company_view) or personal:
        return _position(center, practitioner, start, end, personal, carry)

    from centrochange_core.finance.guards import administration_centers
    offices = administration_centers(center)
    parts = []
    for office in offices:
        _scope(office, practitioner)
        part = _position(office, practitioner, start, end, False, carry)
        for key in ('rules', 'invoice_options', 'statements'):
            for row in part[key]:
                row['center'] = office
        parts.append(part)
    result = dict(parts[0])
    for key in ('sessions','statements','historical_invoices','invoice_options','rules'):
        result[key] = [row for part in parts for row in part[key]]
    for key in ('sessions','statements','historical_invoices'):
        result[key].sort(key=lambda row:str(row['date']))
    result['totals'] = {key:sum(part['totals'][key] for part in parts) for key in result['totals']}
    return result


def _payload(lines, action):
    items = frappe.parse_json(lines) if isinstance(lines, str) else lines
    if action not in ('Authorize','Defer') or not isinstance(items,list) or not 1 <= len(items) <= 500:
        frappe.throw('Seleziona almeno una seduta e una decisione valida.')
    result = {}
    for item in items:
        if not isinstance(item,dict) or not isinstance(item.get('appointment'),str) or not item['appointment']:
            frappe.throw('La selezione delle sedute non è valida.')
        key = item['appointment']
        if key in result:
            frappe.throw('Una seduta compare due volte.')
        amount = money(item.get('amount'))
        adjustment = money(item.get('adjustment') or 0)
        if amount < ZERO or (amount == ZERO and not adjustment) or (action == 'Defer' and adjustment):
            frappe.throw('Verifica la cifra da autorizzare o rinviare e la rettifica.')
        result[key] = (amount,adjustment)
    return result


@frappe.whitelist(methods=['POST'])
@atomic
def decide(center, practitioner, lines, action, reason, request_key, company_view=0):
    lock()
    _scope(center, practitioner, True)
    if not isinstance(request_key,str) or not 1 <= len(request_key) <= 140 or not reason or not reason.strip():
        frappe.throw('Indica un identificativo e una motivazione.')
    selections = _payload(lines, action)
    if frappe.utils.cint(company_view):
        # A single atomic submission. Each native statement keeps its original branch.
        from centrochange_core.finance.guards import administration_centers
        offices = administration_centers(center)
        rows = current_rows('Patient Appointment', {'name':['in',list(selections)],
            'practitioner':practitioner, 'cc_center':['in',offices]}, fields=['name','cc_center'])
        if len(rows) != len(selections):
            _forbidden()
        groups = defaultdict(list)
        for row in rows:
            amount, adjustment = selections[row.name]
            groups[row.cc_center].append(dict(appointment=row.name,amount=str(amount),adjustment=str(adjustment)))
        keys = grouped_keys(STATEMENT, request_key, groups)
        results = [decide(office, practitioner, groups[office], action, reason,
                          keys[office]) for office in sorted(groups)]
        return dict(name=results[0]['name'], statements=results, replay=all(r['replay'] for r in results))
    require_session_scope(center, require_receivables(center), selections, practitioner=practitioner)
    fingerprint = digest([center,practitioner,action,reason,selections])
    grouped_keys(STATEMENT, request_key)
    replay = frappe.db.get_value(STATEMENT, {'request_key':request_key}, ['name','request_hash'], as_dict=True, for_update=True)
    if replay:
        if replay.request_hash != fingerprint:
            frappe.throw('Questa richiesta è già stata usata con dati diversi.')
        return dict(name=replay.name, replay=True)
    sessions = {r['appointment']:r for r in _position(center, practitioner)['sessions']}
    rows = []
    for appointment, (amount,adjustment) in sorted(selections.items()):
        row = sessions.get(appointment)
        if not row:
            _forbidden()
        if row['allocation_pending']:
            frappe.throw('Verifica la fattura storica prima di modificare la liquidazione.')
        if row['settled_historically']:
            frappe.throw('La prestazione è già stata fatturata dal professionista.')
        if row['remaining'] is None:
            frappe.throw('Configura prima un compenso per la data della seduta.')
        if amount > row['remaining'] + adjustment:
            frappe.throw('La cifra supera il compenso ancora disponibile per la seduta.')
        rows.append(dict(appointment=appointment, service_item=row['service_item'], session_date=row['date'],
                         rule=row['rule'], theoretical=row['theoretical'], amount=amount, adjustment=adjustment))
    with internal_write('cc_operation_write'):
        doc = frappe.get_doc(dict(doctype=STATEMENT,center=center,practitioner=practitioner,
            supplier=frappe.db.get_value('Healthcare Practitioner',practitioner,'supplier'),
            posting_date=frappe.utils.today(),action=action,lines=rows,total=sum(r['amount'] for r in rows),
            request_key=request_key,request_hash=fingerprint,reason=reason,recorded_by=frappe.session.user)
        ).insert(ignore_permissions=True)
    append('COMPENSATION_DECIDED',STATEMENT,doc.name,None,dict(action=action,total=doc.total,lines=rows),reason)
    return dict(name=doc.name, replay=False)


def _manage_statement(name):
    doc = frappe.get_doc(STATEMENT, name, for_update=True)
    _scope(doc.center, doc.practitioner, True)
    require_session_scope(doc.center, require_receivables(doc.center),
                          [line.appointment for line in doc.lines], practitioner=doc.practitioner)
    return doc


@frappe.whitelist(methods=['POST'])
@atomic
def publish(statement, reason):
    lock()
    doc = _manage_statement(statement)
    if doc.action != 'Authorize':
        frappe.throw('Solo un prospetto autorizzato può essere pubblicato.')
    if doc.published_at:
        return dict(name=doc.name, replay=True)
    frappe.db.set_value(STATEMENT,doc.name,'published_at',frappe.utils.now_datetime())
    append('COMPENSATION_STATEMENT_PUBLISHED',STATEMENT,doc.name,None,{'practitioner':doc.practitioner},reason)
    return dict(name=doc.name,replay=False)


def _matches(statement=None, invoice=None):
    filters = {'statement':statement} if statement else {'purchase_invoice':invoice,'statement':['is','set']}
    return current_rows(COMPARISON, filters, fields=['name','statement','purchase_invoice','expected_amount',
        'received_amount','state','accepted_difference','creation','snapshot_hash'])


@frappe.whitelist(methods=['POST'])
@atomic
def match_invoice(statement, purchase_invoice, reason, accept_difference=0):
    lock()
    doc = _manage_statement(statement)
    if not doc.supplier:
        doc.supplier = frappe.db.get_value('Healthcare Practitioner',doc.practitioner,'supplier',for_update=True)
        if doc.supplier:
            frappe.db.set_value(STATEMENT,doc.name,'supplier',doc.supplier)
    if doc.action != 'Authorize' or not doc.published_at or not doc.supplier:
        frappe.throw('Pubblica il prospetto e verifica il collegamento al fornitore.')
    invoice = frappe.get_doc('Purchase Invoice', purchase_invoice, for_update=True)
    if (invoice.cc_center != doc.center or invoice.supplier != doc.supplier or invoice.currency != 'EUR' or
        invoice.is_return or not invoice.cc_incoming_source or invoice.company != require_payables(doc.center) or
        invoice.cc_fiscal_profile != receivable_profile()):
        _forbidden()
    if _supplier_practitioners(invoice.supplier) != {doc.practitioner}:
        frappe.throw('Il fornitore deve identificare un solo professionista.')
    if _old_comparisons({'purchase_invoice':invoice.name}) or any(c.statement != statement for c in _matches(invoice=invoice.name)):
        frappe.throw('Questa fattura è già stata confrontata con un altro prospetto.')
    if any(c.purchase_invoice != invoice.name and frappe.db.get_value('Purchase Invoice',c.purchase_invoice,'docstatus') != 2
           for c in _matches(statement=statement)):
        frappe.throw('Il prospetto è già associato a una fattura attiva.')
    difference = money(invoice.net_total) - money(doc.total)
    if str(accept_difference) not in ('0','1','False','True'):
        frappe.throw('Verifica la scelta sulla differenza.')
    acknowledged = bool(frappe.utils.cint(accept_difference) and difference)
    data = dict(center=doc.center,practitioner=doc.practitioner,statement=doc.name,purchase_invoice=invoice.name,
        expectations_json='[]',expected_known=1,expected_amount=doc.total,received_amount=invoice.net_total,
        currency='EUR',state='REVIEW' if difference else 'OK',problem='Amount Difference' if difference else None,
        accepted_difference=int(acknowledged))
    key = digest(data)
    if frappe.db.exists(COMPARISON, {'snapshot_hash':key}):
        return dict(difference=difference,accepted=acknowledged,replay=True)
    if invoice.docstatus != 0:
        frappe.throw('Confronta la bozza prima della contabilizzazione.')
    with internal_write('cc_operation_write'):
        match = frappe.get_doc(dict(doctype=COMPARISON,**data,snapshot_hash=key,
                                    recorded_by=frappe.session.user)).insert(ignore_permissions=True)
    append('PROFESSIONAL_INVOICE_COMPARED',COMPARISON,match.name,None,data,reason)
    return dict(difference=difference,accepted=acknowledged,replay=False)


def _supplier_practitioners(supplier):
    return set(current_rows('Healthcare Practitioner', {'supplier':supplier}, pluck='name'))


def validate_professional_invoice(native):
    practitioners = _supplier_practitioners(native.supplier)
    if not practitioners and not _matches(invoice=native.name):
        return
    matches = sorted(_matches(invoice=native.name), key=lambda r:(r.creation,r.name))
    if not matches:
        frappe.throw('Confronta la fattura del professionista con il prospetto autorizzato.')
    match = matches[-1]
    doc = frappe.get_doc(STATEMENT,match.statement,for_update=True)
    if (not doc.published_at or doc.action != 'Authorize' or doc.practitioner not in practitioners or
        len(practitioners) != 1 or doc.supplier != native.supplier or doc.center != native.cc_center or
        money(match.received_amount) != money(native.net_total) or money(match.expected_amount) != money(doc.total) or
        (match.state != 'OK' and not match.accepted_difference)):
        frappe.throw('Verifica il collegamento e approva esplicitamente le differenze prima della contabilizzazione.')


@frappe.whitelist(methods=['GET'])
def original(statement):
    doc = frappe.get_doc(STATEMENT, statement)
    _, personal = _scope(doc.center, doc.practitioner)
    if personal and not doc.published_at:
        _forbidden()
    info = _statement_view(doc, _matches(statement=doc.name))
    if not info['purchase_invoice'] or not info['file_available']:
        _forbidden()
    invoice = frappe.get_doc('Purchase Invoice',info['purchase_invoice'])
    if _supplier_practitioners(invoice.supplier) != {doc.practitioner}:
        _forbidden()
    source = frappe.get_doc('CC Incoming Invoice',invoice.cc_incoming_source)
    if source.supplier != doc.supplier or source.purchase_invoice != invoice.name:
        _forbidden()
    file = frappe.get_doc('File',source.payload_file)
    if (not file.is_private or file.is_remote_file or file.attached_to_doctype != source.doctype or
        file.attached_to_name != source.name or not (file.file_url or '').startswith('/private/files/')):
        _forbidden()
    frappe.local.response.filename = file.file_name
    frappe.local.response.filecontent = file.get_content()
    frappe.local.response.type = 'download'
