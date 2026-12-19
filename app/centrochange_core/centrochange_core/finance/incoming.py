"""Transport-neutral XML intake and reviewed native payables."""
from decimal import Decimal,InvalidOperation
from hashlib import sha256
from html import escape
import re
from xml.etree import ElementTree as ET
import frappe
from centrochange_core.finance.guards import administration_centers
from centrochange_core.security.audit import atomic,append,internal_write,serialize
from centrochange_core.security.lifecycle import lock
from centrochange_core.security.guards import current_rows,is_manager,centers,names_condition
from centrochange_core.finance.guards import require_finance,require_finance_manager,require_payables,require_payable_context,receivable_profile,allowed
from centrochange_core.finance.receivables import key

RAW_FIELDS=('center','company','payload_sha','semantic_key','issuer_id','issuer_name','invoice_number','invoice_date',
    'document_type','currency','net_total','tax_total','total','lines_json')


def _path(root,*parts):
    node=root
    for part in parts:
        if node is None:
            return None
        matches = [child for child in node if child.tag.rsplit('}',1)[-1] == part]
        if len(matches) > 1:
            raise ValueError('Ambiguous invoice field')
        node = matches[0] if matches else None
    return node


def _text(root,*parts,default=None):
    node=_path(root,*parts)
    return (node.text or '').strip() if node is not None else default


def _money(value):
    try:
        amount=Decimal(str(value))
    except InvalidOperation:
        raise ValueError('Invalid numeric source') from None
    if not amount.is_finite() or abs(amount)>Decimal('1000000000000'):
        raise ValueError('Invalid numeric source')
    return amount


def valid_issuer(value, local):
    if not local:
        return bool(value and value.startswith('SYNTHETIC'))
    return bool(re.fullmatch(r'(?:[0-9]{11}|[A-Z0-9]{16})', value or '')
                and not value.startswith('SYNTHETIC') and value != '00000000000')


def parse(xml, *, company_tax_id=None):
    if re.search(r'<!\s*(DOCTYPE|ENTITY)|<\?xml-stylesheet',xml,re.I):
        raise ValueError('Unsafe XML construct')
    root=ET.fromstring(xml)
    if root.tag.rsplit('}',1)[-1]!='FatturaElettronica' or len(list(root.iter()))>3000:
        raise ValueError('Unsupported XML envelope')
    header=_path(root,'FatturaElettronicaHeader')
    bodies=[n for n in root if n.tag.rsplit('}',1)[-1]=='FatturaElettronicaBody']
    if header is None or len(bodies)!=1:
        raise ValueError('Exactly one invoice body is supported by the DEV intake')
    body=bodies[0]
    issuer=_text(header,'CedentePrestatore','DatiAnagrafici','IdFiscaleIVA','IdCodice') or _text(header,'CedentePrestatore','DatiAnagrafici','CodiceFiscale')
    receiver=_text(header,'CessionarioCommittente','DatiAnagrafici','IdFiscaleIVA','IdCodice') or _text(header,'CessionarioCommittente','DatiAnagrafici','CodiceFiscale')
    local = company_tax_id is not None
    if not valid_issuer(issuer, local):
        raise ValueError('Invalid supplier identity')
    if local:
        expected = company_tax_id.strip().upper().removeprefix('IT')
        if (_text(header,'CedentePrestatore','DatiAnagrafici','IdFiscaleIVA','IdPaese',default='IT') != 'IT'
                or not valid_issuer(expected, True) or receiver != expected or issuer == expected
                or _text(header,'CessionarioCommittente','DatiAnagrafici','IdFiscaleIVA','IdPaese',default='IT') != 'IT'):
            raise ValueError('Invoice does not identify this company')
    elif receiver != '00000000000':
        raise ValueError('Invalid synthetic receiver')
    general=_path(body,'DatiGenerali','DatiGeneraliDocumento')
    number=_text(general,'Numero'); date=_text(general,'Data'); currency=_text(general,'Divisa'); kind=_text(general,'TipoDocumento')
    if not number or len(number)>140 or not date or currency!='EUR':
        raise ValueError('Incomplete or unsupported invoice identity/currency')
    date=str(frappe.utils.getdate(date))
    goods=_path(body,'DatiBeniServizi')
    if goods is None:
        raise ValueError('Invoice lines are required')
    lines=[]; taxes=Decimal(0)
    for node in goods:
        tag=node.tag.rsplit('}',1)[-1]
        if tag=='DettaglioLinee':
            qty=_money(_text(node,'Quantita',default='1'));rate=_money(_text(node,'PrezzoUnitario'));amount=_money(_text(node,'PrezzoTotale'))
            vat=_money(_text(node,'AliquotaIVA',default='0'))
            if qty<=0 or rate<0 or abs(qty*rate-amount)>Decimal('0.01') or (local and (qty*rate).quantize(Decimal('0.01')) != amount) or vat<0 or _path(node,'ScontoMaggiorazione') is not None:
                raise ValueError('Unsupported invoice line pricing')
            description=_text(node,'Descrizione',default='')
            if len(description)>500 or len(lines)>=100:
                raise ValueError('Invoice lines exceed the bounded DEV intake')
            lines.append({'description':description,'qty':str(qty),'rate':str(rate),'amount':str(amount),'vat_rate':str(vat)})
        elif tag=='DatiRiepilogo':
            taxes+=_money(_text(node,'Imposta',default='0'))
    if not lines or taxes<0:
        raise ValueError('Invoice lines/taxes are required')
    net=sum((_money(line['amount']) for line in lines),Decimal(0))
    total=_money(_text(general,'ImportoTotaleDocumento',default=str(net+taxes)))
    if local and (total <= 0 or net+taxes != total or total.quantize(Decimal('0.01')) != total):
        raise ValueError('Invoice totals require review')
    if abs(net+taxes-total)>Decimal('0.01'):
        raise ValueError('Invoice totals differ from retained line/tax facts')
    due_dates={str(frappe.utils.getdate(n.text)) for n in body.iter() if n.tag.rsplit('}',1)[-1]=='DataScadenzaPagamento' and n.text and n.text.strip()}
    if local and (len(due_dates) > 1 or len(root.findall('.//{*}DettaglioPagamento')) > 1):
        raise ValueError('Multiple installments require review')
    due_date=next(iter(due_dates)) if len(due_dates)==1 else None
    return {'due_date':due_date,'issuer_id':issuer,'issuer_name':_text(header,'CedentePrestatore','DatiAnagrafici','Anagrafica','Denominazione',default=issuer),
        'invoice_number':number,'invoice_date':date,'document_type':kind,'currency':currency,
        'net_total':float(net),'tax_total':float(taxes),'total':float(total),'lines_json':serialize(lines)}


def source(name,write=False):
    doc=frappe.get_doc('CC Incoming Invoice',name,for_update=True)
    require_finance(doc.center,write)
    if write:
        require_payable_context(doc.center, doc.company)
    return doc


def projection(doc,replay=False):
    doc.reload()
    return {'name':doc.name,'state':doc.state,'problem':doc.problem,'supplier':doc.supplier,
        'purchase_invoice':doc.purchase_invoice,'payload_sha':doc.payload_sha,'replay':replay}


@frappe.whitelist(methods=['POST'])
@atomic
def intake(center,xml,reason):
    if not isinstance(xml,str) or not xml or len(xml.encode('utf-8'))>1048576:
        frappe.throw('Fornisci un file XML UTF-8 valido e nei limiti previsti.')
    from centrochange_core.finance.payable_source import receive
    lock()
    return receive(center,'XML',reason,raw=xml.encode('utf-8'),filename='fattura.xml')


@frappe.whitelist(methods=['POST'])
@atomic
def capture(center,channel,reason,details=None,filename=None,content_b64=None):
    """Acquire one source. Only an explicit classification/approval creates ledger entries."""
    from centrochange_core.finance.payable_source import decode, receive
    lock()
    require_finance(center,True)
    if channel not in ('Manual','XML','PDF'):
        frappe.throw('Seleziona un canale di acquisizione supportato.')
    if channel=='Manual':
        if filename or content_b64:
            frappe.throw('Seleziona il canale del file allegato.')
        return receive(center,channel,reason,details=details)
    if not str(filename or '').lower().endswith('.'+channel.lower()) or (channel=='XML' and details):
        frappe.throw('Seleziona il formato corretto del documento.')
    return receive(center,channel,reason,raw=decode(content_b64),filename=filename,details=details)


@frappe.whitelist(methods=['POST'])
@atomic
def complete_source(name,details,reason):
    from centrochange_core.finance.payable_source import complete,facts
    lock()
    doc=source(name,True)
    if doc.state=='Duplicate':
        doc=source(doc.duplicate_of,True)
    return complete(doc,facts(details),reason)


@frappe.whitelist(methods=['POST'])
@atomic
def create_supplier(name,supplier_group,reason,supplier_type="Company"):
    lock()
    doc=source(name,True)
    if supplier_type not in ('Company','Individual'):
        frappe.throw('Seleziona persona fisica o società.')
    if doc.state not in ('Needs Supplier Mapping','Needs Classification'):
        frappe.throw('Verifica prima i dati del documento ricevuto.')
    matches=current_rows('Supplier',{'tax_id':doc.issuer_id},fields=['name','disabled'])
    if len(matches)>1 or matches and matches[0].disabled:
        frappe.throw('Identità fornitore ambigua o disattivata. Verifica l’anagrafica.')
    if matches:
        supplier=matches[0].name
    else:
        group=frappe.get_doc('Supplier Group',supplier_group)
        if group.is_group:
            frappe.throw('Seleziona un gruppo fornitori operativo.')
        supplier=frappe.get_doc({'doctype':'Supplier','supplier_name':doc.issuer_name,'tax_id':doc.issuer_id,
            'supplier_group':group.name,'supplier_type':supplier_type}).insert(ignore_permissions=True).name
        append('INCOMING_SUPPLIER_CREATED','Supplier',supplier,None,{'source':name},reason)
    return bind_supplier(name,supplier,reason)


@frappe.whitelist(methods=['POST'])
@atomic
def create_expense_category(center,title,parent_account,reason):
    lock()
    require_finance(center,True)
    require_finance_manager()
    company=require_payables(center)
    parent=frappe.get_doc('Account',parent_account)
    if not parent.is_group or parent.disabled or parent.company!=company or parent.root_type!='Expense':
        frappe.throw('Seleziona un gruppo attivo nel ramo costi della società.')
    from centrochange_core.finance.payable_source import required_text
    title=required_text(title,'nome categoria',100)
    matches=current_rows('Account',{'company':company,'account_name':title},fields=['name','parent_account','is_group','disabled'])
    if matches:
        if len(matches)!=1 or matches[0].parent_account!=parent.name or matches[0].is_group or matches[0].disabled:
            frappe.throw('Il nome è già utilizzato in una diversa configurazione contabile.')
        if not frappe.db.get_value('Account', matches[0].name, 'cc_expense_label'):
            frappe.db.set_value('Account', matches[0].name, 'cc_expense_label', title)
        return {'name':matches[0].name,'replay':True}
    account=frappe.get_doc({'doctype':'Account','company':company,'account_name':title,'cc_expense_label':title,'parent_account':parent.name,'is_group':0}).insert(ignore_permissions=True)
    append('EXPENSE_ACCOUNT_CONFIGURED','Account',account.name,None,{'parent':parent.name},reason)
    return {'name':account.name,'replay':False}


def install_fields():
    from frappe.custom.doctype.custom_field.custom_field import create_custom_fields
    create_custom_fields({'Purchase Invoice':[{'fieldname':'cc_cost_scope','label':'Ambito della spesa',
        'fieldtype':'Select','options':'Center\nShared','read_only':1}]})


@frappe.whitelist(methods=['POST'])
@atomic
def bind_supplier(name,supplier,reason):
    lock(); doc=source(name,True)
    if doc.state not in ('Needs Supplier Mapping','Needs Classification'):
        frappe.throw('Puoi collegare solo una fonte valida e non ancora elaborata.')
    target=frappe.get_doc('Supplier',supplier,for_update=True)
    if not is_manager():
        target.check_permission('read')
    if target.disabled or target.tax_id!=doc.issuer_id:
        frappe.throw('L’identità fiscale del fornitore deve corrispondere all’emittente XML.')
    if doc.supplier==supplier:
        return projection(doc,True)
    before=doc.supplier
    with internal_write('cc_incoming_write'):
        doc.supplier=supplier; doc.state='Needs Classification';doc.problem=None;doc.save(ignore_permissions=True)
    append('INCOMING_SUPPLIER_MAPPED',doc.doctype,name,{'supplier':before},{'supplier':supplier},reason)
    return projection(doc)


def invoice(name,write=False):
    doc=frappe.get_doc('Purchase Invoice',name,for_update=True)
    if not doc.cc_center or not doc.cc_incoming_source:
        frappe.throw('Seleziona una fattura fornitore nativa gestita.')
    require_finance(doc.cc_center,write)
    if write:
        require_payable_context(doc.cc_center, doc.company, doc.cc_fiscal_profile or "")
    return doc


def balance(doc,replay=False):
    doc.reload()
    return {'name':doc.name,'docstatus':doc.docstatus,'status':doc.status,'total':doc.grand_total,
        'outstanding':doc.outstanding_amount,'currency':doc.currency,'replay':replay}


@frappe.whitelist(methods=['POST'])
@atomic
def draft(name,items,expense_account,posting_date,due_date,request_key,reason,tax_account=None,cost_scope='Center',shared_cost_center=None,expense_accounts=None):
    lock(); doc=source(name,True); company=doc.company
    if isinstance(items,str):
        items=frappe.parse_json(items)
    facts=frappe.parse_json(doc.lines_json or '[]')
    if not isinstance(items,list) or len(items)!=len(facts) or not facts:
        frappe.throw('Verifica un servizio di acquisto nativo per ogni riga XML conservata.')
    if cost_scope not in ('Center','Shared') or (cost_scope=='Center' and shared_cost_center):
        frappe.throw('Verifica la sede o il centro di costo condiviso.')
    if isinstance(expense_accounts,str):
        expense_accounts=frappe.parse_json(expense_accounts)
    if expense_accounts is not None and (not isinstance(expense_accounts,list) or len(expense_accounts)!=len(facts)):
        frappe.throw('Verifica la categoria di ogni riga.')
    payload=[name,items,expense_account,str(posting_date),str(due_date),tax_account]
    if expense_accounts:
        payload.append(expense_accounts)
    if cost_scope=='Shared':
        payload.extend([cost_scope,shared_cost_center])
    fingerprint=sha256(serialize(payload).encode()).hexdigest()
    existing=frappe.db.get_value('Purchase Invoice',{'cc_request_key':key('payable',request_key)},for_update=True)
    if existing:
        native=invoice(existing,True)
        if native.cc_request_hash!=fingerprint:
            frappe.throw('La richiesta è già stata usata con dati diversi.')
        return balance(native,True)
    if doc.due_date and str(doc.due_date)!=str(due_date):
        frappe.throw('La scadenza deve corrispondere al documento ricevuto.')
    if doc.state!='Needs Classification' or not doc.supplier:
        frappe.throw('Completa il collegamento e la classificazione del fornitore prima della bozza.')
    if doc.purchase_invoice:
        frappe.throw('La fonte ha già una fattura fornitore nativa.')
    expense=frappe.get_doc('Account',expense_account)
    if expense.company!=company or expense.disabled or expense.cc_expense_inactive or expense.is_group or expense.root_type!='Expense':
        frappe.throw('Verifica un conto di spesa nativo attivo per la società configurata.')
    center=frappe.get_doc('Branch',doc.center)
    if center.cc_company!=company or not center.cc_cost_center:
        frappe.throw('Completa la configurazione contabile nativa della sede.')
    cost_center=center.cc_cost_center
    if cost_scope=='Shared':
        if not shared_cost_center:
            frappe.throw('Seleziona un centro di costo effettivamente condiviso.')
        cost=frappe.get_doc('Cost Center',shared_cost_center)
        if cost.company!=company or cost.is_group or cost.disabled or frappe.db.exists('Branch',{'cc_company':company,'cc_cost_center':cost.name}):
            frappe.throw('Seleziona un centro di costo condiviso attivo, distinto dalle sedi.')
        cost_center=cost.name
    rows=[]
    for idx,(item_code,fact) in enumerate(zip(items,facts,strict=True)):
        line_expense=expense_account
        if expense_accounts and expense_accounts[idx] and expense_accounts[idx]!=expense_account:
            category=frappe.get_doc('Account',expense_accounts[idx])
            if category.company!=company or category.disabled or category.cc_expense_inactive or category.is_group or category.root_type!='Expense':
                frappe.throw('Verifica il conto di spesa di ogni riga.')
            line_expense=category.name
        item=frappe.get_doc('Item',item_code)
        if item.disabled or item.is_stock_item or not item.is_purchase_item:
            frappe.throw('Verifica servizi di acquisto attivi che non usano magazzino.')
        rows.append({'item_code':item.name,'description':escape(fact['description']),'qty':float(_money(fact['qty'])),
            'rate':float(_money(fact['rate'])),'expense_account':line_expense,'cost_center':cost_center})
    taxes=[]
    if doc.tax_total:
        if not tax_account:
            frappe.throw('Indica esplicitamente il conto fiscale nativo.')
        tax=frappe.get_doc('Account',tax_account)
        if tax.company!=company or tax.is_group or tax.disabled or tax.account_type!='Tax':
            frappe.throw('Verifica un conto fiscale nativo attivo.')
        taxes=[{'charge_type':'Actual','account_head':tax_account,'tax_amount':doc.tax_total,'description':'Imposte fattura ricevuta'}]
    with internal_write('cc_accounting_write'):
        native=frappe.get_doc({'doctype':'Purchase Invoice','company':company,'supplier':doc.supplier,'currency':doc.currency,
            'conversion_rate':1,'posting_date':posting_date,'set_posting_time':1,'due_date':due_date,'bill_no':doc.invoice_number,
            'bill_date':doc.invoice_date,'cc_center':doc.center,'cc_incoming_source':doc.name,'cc_request_key':key('payable',request_key),
            'cc_request_hash':fingerprint,'cc_fiscal_profile':receivable_profile(),'cost_center':cost_center,'cc_cost_scope':cost_scope,'items':rows,'taxes':taxes}).insert(ignore_permissions=True)
    if abs(native.grand_total-doc.total)>0.01:
        frappe.throw('Il totale della bozza non corrisponde ai dati XML conservati.')
    with internal_write('cc_incoming_write'):
        doc.purchase_invoice=native.name;doc.state='Drafted';doc.reviewed_by=frappe.session.user;doc.save(ignore_permissions=True)
    append('PAYABLE_DRAFT_REVIEWED',native.doctype,native.name,None,{'source':name,'supplier':doc.supplier,'total':native.grand_total},reason)
    return balance(native)


@frappe.whitelist(methods=['POST'])
@atomic
def submit(name,reason):
    lock(); native=invoice(name,True)
    if native.docstatus==1:
        return balance(native,True)
    if native.docstatus!=0:
        frappe.throw('Verifica esplicitamente la bozza fornitore prima della contabilizzazione.')
    from centrochange_core.finance.compensation import validate_professional_invoice
    validate_professional_invoice(native)
    with internal_write('cc_accounting_write'):
        native.flags.ignore_permissions=True; native.submit()
    doc=source(native.cc_incoming_source,True)
    with internal_write('cc_incoming_write'):
        doc.state='Submitted';doc.save(ignore_permissions=True)
    append('PAYABLE_SUBMITTED',native.doctype,name,{'docstatus':0},{'docstatus':1},reason)
    return balance(native)


@frappe.whitelist(methods=['POST'])
@atomic
def pay(name,amount,posting_date,request_key,reason,reference=None,bank_account=None,mode_of_payment=None):
    lock(); native=invoice(name,True)
    company=frappe.get_doc('Company',native.company)
    settings=frappe.get_doc('CC Finance Settings')
    selected_mode=mode_of_payment
    if selected_mode:
        from centrochange_core.finance.native_adapter import payment_mode_account
        method_account=payment_mode_account(selected_mode,native.company)
        if bank_account and bank_account!=method_account:
            frappe.throw('Il conto deve corrispondere al metodo di pagamento selezionato.',frappe.PermissionError)
        bank=method_account
    elif bank_account:
        configured=frappe.db.get_value('Branch',native.cc_center,'cc_bank_account',for_update=True)
        if not configured or frappe.db.get_value('Bank Account',configured,'account')!=bank_account:
            frappe.throw('Il conto del pagamento deve corrispondere al conto della sede.',frappe.PermissionError)
        bank=bank_account
    else:
        bank=settings.bank_account or company.default_cash_account
    payload=[name,str(amount),str(posting_date),reference,bank_account]
    if selected_mode:
        payload.append(selected_mode)
    fingerprint=sha256(serialize(payload).encode()).hexdigest()
    existing=frappe.db.get_value('Payment Entry',{'cc_request_key':key('supplier-payment',request_key)},for_update=True)
    if existing:
        payment=frappe.get_doc('Payment Entry',existing)
        if payment.cc_request_hash!=fingerprint:
            frappe.throw('La richiesta è già stata usata con dati diversi.')
        return {'payment':existing,'invoice':balance(native,True)}
    from math import isfinite
    amount=frappe.utils.flt(amount,2)
    if not isfinite(amount) or native.docstatus!=1 or native.is_return or amount<=0 or amount>native.outstanding_amount:
        frappe.throw('Il pagamento fornitore deve essere positivo e non superare il residuo aperto.')
    before_outstanding=native.outstanding_amount
    from centrochange_core.finance.native_adapter import payment_document
    payment=payment_document(native,amount,bank,selected_mode)
    payment.update({'posting_date':posting_date,'reference_no':reference or request_key,'reference_date':posting_date,
        'cc_center':native.cc_center,'cc_request_key':key('supplier-payment',request_key),'cc_request_hash':fingerprint})
    with internal_write('cc_accounting_write'):
        payment.insert(ignore_permissions=True);payment.submit()
    append('SUPPLIER_PAYMENT_POSTED',payment.doctype,payment.name,{'invoice':name,'outstanding':before_outstanding},
        {'invoice':name,'allocated':amount,'outstanding':frappe.db.get_value('Purchase Invoice',name,'outstanding_amount')},reason)
    return {'payment':payment.name,'invoice':balance(native)}


@frappe.whitelist(methods=['POST'])
@atomic
def cancel(name,reason):
    lock(); native=invoice(name,True)
    if native.docstatus==2:
        return balance(native,True)
    if native.docstatus!=1:
        frappe.throw('Puoi annullare solo una fattura fornitore contabilizzata.')
    with internal_write('cc_accounting_write'):
        native.flags.ignore_permissions=True;native.cancel()
    doc=source(native.cc_incoming_source,True)
    with internal_write('cc_incoming_write'):
        doc.state='Cancelled';doc.save(ignore_permissions=True)
    append('PAYABLE_CANCELLED',native.doctype,name,{'docstatus':1},{'docstatus':2},reason)
    return balance(native)


@frappe.whitelist(methods=['GET'])
def position(name):
    return balance(invoice(name))


def protected_source(doc,method=None):
    if method=='on_trash' or not frappe.flags.get('cc_incoming_write'):
        frappe.throw('Le fonti fiscali ricevute sono conservate e gestite dal servizio previsto.',frappe.PermissionError)
    old=doc.get_doc_before_save()
    completing = old and old.state=='Needs Document Details' and not old.semantic_key and frappe.flags.get('cc_incoming_complete')
    immutable = ('center','company','payload_sha','entry_channel') if completing else (*RAW_FIELDS,'entry_channel','due_date')
    if old and any(serialize(doc.get(field))!=serialize(old.get(field)) for field in immutable):
        frappe.throw('L’XML ricevuto e i dati estratti non possono essere modificati.')
    if old and old.payload_file and doc.payload_file!=old.payload_file:
        frappe.throw('Il riferimento al file conservato non può cambiare.')


def protected_invoice(doc,method=None):
    if not frappe.flags.get('cc_accounting_write'):
        frappe.throw('Le modifiche alle fatture fornitore richiedono verifica e tracciamento.',frappe.PermissionError)
    require_payable_context(doc.cc_center, doc.company, doc.cc_fiscal_profile or '')
    src=frappe.get_doc('CC Incoming Invoice',doc.cc_incoming_source)
    if (doc.cc_center,doc.company,doc.supplier,doc.currency)!=(src.center,src.company,src.supplier,src.currency) or doc.cc_fiscal_profile!=receivable_profile():
        frappe.throw('La fattura fornitore deve conservare il contesto della fonte verificata.')
    facts=frappe.parse_json(src.lines_json)
    if len(doc.items)!=len(facts) or any(abs(item.qty-float(_money(fact['qty'])))>0.000001 or abs(item.rate-float(_money(fact['rate'])))>0.000001 for item,fact in zip(doc.items,facts,strict=True)):
        frappe.throw('Quantità e prezzi della fattura devono corrispondere all’XML conservato.')
    if abs(doc.grand_total-src.total)>0.01:
        frappe.throw('Il totale della fattura deve corrispondere all’XML conservato.')


def names(user=None):
    if is_manager(user):
        return current_rows('CC Incoming Invoice',pluck='name')
    if not allowed(user):
        return []
    return current_rows('CC Incoming Invoice',{'center':['in',centers(user) or ['']]},pluck='name')


def query(user=None):
    return '' if is_manager(user) else names_condition('CC Incoming Invoice',names(user))


def permission(doc,user=None,ptype=None):
    return True if is_manager(user) else bool(ptype in ('read','select') and doc.name in names(user))


@frappe.whitelist(methods=['POST'])
@atomic
def amend(name,expense_account,posting_date,due_date,request_key,reason):
    lock(); original=invoice(name,True)
    if original.docstatus!=2 or original.is_return:
        frappe.throw('Puoi rettificare solo una fattura fornitore originale annullata.')
    fingerprint=sha256(serialize([name,expense_account,str(posting_date),str(due_date)]).encode()).hexdigest()
    existing=frappe.db.get_value('Purchase Invoice',{'cc_request_key':key('payable-amend',request_key)},for_update=True)
    if existing:
        native=invoice(existing,True)
        if native.cc_request_hash!=fingerprint:
            frappe.throw('La richiesta è già stata usata con dati diversi.')
        return balance(native,True)
    doc=source(original.cc_incoming_source,True)
    if doc.state!='Cancelled' or doc.purchase_invoice!=name:
        frappe.throw('La fonte ha già una fattura fornitore sostitutiva attiva.')
    expense=frappe.get_doc('Account',expense_account)
    if expense.company!=original.company or expense.is_group or expense.disabled or expense.cc_expense_inactive or expense.root_type!='Expense':
        frappe.throw('Verifica esplicitamente la classificazione della spesa.')
    native=frappe.copy_doc(original)
    native.update({'docstatus':0,'amended_from':name,'posting_date':posting_date,'due_date':due_date,
        'cc_request_key':key('payable-amend',request_key),'cc_request_hash':fingerprint})
    from centrochange_core.finance.receivables import reset_amendment_due
    reset_amendment_due(native,due_date)
    for item in native.items:
        item.expense_account=expense_account
    with internal_write('cc_accounting_write'):
        native.insert(ignore_permissions=True)
    with internal_write('cc_incoming_write'):
        doc.purchase_invoice=native.name;doc.state='Drafted';doc.reviewed_by=frappe.session.user;doc.save(ignore_permissions=True)
    append('PAYABLE_AMENDED',native.doctype,native.name,{'amended_from':name},{'source':doc.name,'expense_account':expense_account},reason)
    return balance(native)


@frappe.whitelist(methods=['GET'])
def workspace(center,start=0,search=None,company_view=0,from_date=None,to_date=None,
              settlement=None,undated=0,download=None):
    """Scoped purchase review queue. All masters and balances are read from native sources."""
    require_finance(center)
    company=frappe.db.get_value('Branch',center,'cc_company')
    scope = ['in', administration_centers(center)] if frappe.utils.cint(company_view) else center
    filters={'center':scope,'state':['!=','Duplicate']}
    offset=max(0,frappe.utils.cint(start))
    term=str(search or '').strip()[:100]
    from centrochange_core.finance import invoice_register as register
    period = bool(from_date or to_date or settlement or download or frappe.utils.cint(undated))
    matches = None
    if period:
        filters['company'] = company
        filters['invoice_date'] = (['is', 'not set'] if frappe.utils.cint(undated)
                                   else register.interval(from_date, to_date))
    elif term:
        matches={key:['like','%'+term+'%'] for key in ('invoice_number','issuer_name','supplier','purchase_invoice')}
    rows=frappe.get_all('CC Incoming Invoice',filters=filters,or_filters=matches,fields=[
        'name','center','entry_channel','invoice_number','invoice_date','due_date','issuer_id','issuer_name','supplier',
        'currency','total','purchase_invoice','state','problem'],
        order_by='invoice_date desc, name desc' if period else 'creation desc,name desc',
        start=0 if period else offset,page_length=register.MAX_ROWS+1 if period else 51)
    register.check_limit(rows)
    native_ids=[r.purchase_invoice for r in rows if r.purchase_invoice]
    invoices={r.name:r for r in frappe.get_list('Purchase Invoice',
        filters={'cc_center':scope,'company':company,'name':['in',native_ids]},
        fields=['name','cc_center','cc_cost_scope','outstanding_amount','grand_total','docstatus','status',
                'due_date','currency','is_return'],page_length=len(native_ids))} if native_ids else {}
    for row in rows:
        native = invoices.get(row.purchase_invoice)
        row.native = native if native and native.cc_center == row.center else None
    summary = None
    if period:
        rows, summary = register.select(rows, term, settlement, incoming=True)
        if download == 'xlsx':
            return register.excel(rows, incoming=True)
        rows = rows[offset:offset+51]
        invoices = {r.native.name:r.native for r in rows[:50] if r.native}
    from centrochange_core.finance.bridge import practitioner_supplier_names
    linked_suppliers = practitioner_supplier_names(row.supplier for row in rows[:50])
    comparisons = frappe.get_all('CC Professional Comparison', filters={
        'center': scope, 'purchase_invoice': ['in', list(invoices)]},
        fields=['purchase_invoice', 'statement']) if invoices else []
    matched = {entry.purchase_invoice for entry in comparisons if entry.statement}
    historical = {entry.purchase_invoice for entry in comparisons if not entry.statement}
    for row in rows[:50]:
        if row.supplier in linked_suppliers or row.purchase_invoice in matched:
            kind = 'practitioner'
        elif row.purchase_invoice in historical:
            from centrochange_core.finance.compensation import legacy_invoice_practitioner
            kind = 'practitioner' if legacy_invoice_practitioner(row.purchase_invoice) else 'unassigned'
        else:
            kind = 'external' if row.supplier else 'unassigned'
        row['issuer_kind'] = kind
    costs=frappe.get_all('Cost Center',filters={'company':company,'disabled':0,'is_group':0},pluck='name',order_by='name')
    occupied=set(frappe.get_all('Branch',filters={'cc_company':company},pluck='cc_cost_center'))
    groups=frappe.get_all('Supplier Group',filters={'is_group':0},pluck='name',order_by='name')
    from centrochange_core.finance.catalog import public_methods
    options = public_methods(company)
    methods = [m['name'] for m in options]
    return {'rows':rows[:50],'has_more':len(rows)>50,'summary':summary,'supplier_groups':groups,'shared_cost_centers':[v for v in costs if v not in occupied],
        'payment_modes':methods, 'payment_labels':{m['name']:m['label'] for m in options}}


@frappe.whitelist(methods=['GET'])
def review_detail(name):
    doc=source(name)
    payment_history=[]
    if doc.purchase_invoice:
        linked=frappe.get_all('Payment Entry Reference',filters={'reference_doctype':'Purchase Invoice','reference_name':doc.purchase_invoice},
            fields=['parent','allocated_amount'])
        allocations={row.parent:row.allocated_amount for row in linked}
        if allocations:
            payment_history=frappe.get_all('Payment Entry',filters={'cc_center':doc.center,'name':['in',list(allocations)]},
                fields=['name','posting_date','mode_of_payment','docstatus'],order_by='posting_date desc, creation desc')
            for row in payment_history:
                row['allocated_amount']=allocations[row.name]
    return {'lines':frappe.parse_json(doc.lines_json or '[]'),'tax_total':doc.tax_total,'payments':payment_history,
        'originals':frappe.get_all('File',filters={'attached_to_doctype':doc.doctype,'attached_to_name':doc.name,'is_private':1},
                                   fields=['file_name','file_url'],order_by='creation asc')}
