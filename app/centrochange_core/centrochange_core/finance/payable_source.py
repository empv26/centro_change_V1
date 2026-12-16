"""One reviewed bill source across manual entry, file upload and the PEC adapter."""
import base64
import binascii
from datetime import date
from decimal import Decimal
from hashlib import sha256
from pathlib import PurePath
from xml.etree import ElementTree

import frappe

from centrochange_core.finance.guards import require_finance, require_payables
from centrochange_core.finance.incoming import _money, parse, projection, source, valid_issuer
from centrochange_core.security.audit import append, internal_write, serialize

MAX_FILE = 5 * 1024 * 1024


def digest(raw):
    return sha256(raw).hexdigest()


def decode(value):
    if not isinstance(value, str) or not value or len(value) > ((MAX_FILE + 2) // 3) * 4:
        frappe.throw('Carica un documento di massimo 5 MB.')
    try:
        raw = base64.b64decode(value, validate=True)
    except (ValueError, binascii.Error):
        frappe.throw('Il file ricevuto non è leggibile.')
    if len(raw) > MAX_FILE:
        frappe.throw('Carica un documento di massimo 5 MB.')
    return raw


def clean_name(filename):
    name = str(filename or '')
    if not name or len(name) > 140 or name != PurePath(name.replace('\\', '/')).name or any(ord(c) < 32 for c in name):
        frappe.throw('Il nome del documento non è valido.')
    return name


def required_text(value, label, limit):
    if not isinstance(value, str) or not value.strip() or len(value.strip()) > limit:
        frappe.throw('Verifica il campo ' + label + '.')
    return value.strip()


def facts(details):
    try:
        return _manual_facts(details)
    except (ValueError,TypeError):
        frappe.throw('Verifica date, quantità, prezzo e importi del documento.')


def _manual_facts(details):
    """Treat manual transcription of a PDF exactly like a manually received bill."""
    if isinstance(details, str):
        details = frappe.parse_json(details)
    if not isinstance(details, dict):
        frappe.throw('Inserisci i dati e le righe della fattura.')
    issuer = required_text(details.get('issuer_id'), 'identificativo fiscale', 140)
    if not valid_issuer(issuer, frappe.conf.get('cc_synthetic_dev') == 0) or details.get('currency', 'EUR') != 'EUR':
        frappe.throw('Verifica l’identificativo fiscale del fornitore e la valuta EUR. In demo usa il prefisso SYNTHETIC.')
    invoice_date = date.fromisoformat(required_text(details.get('invoice_date'), 'data documento', 10))
    due = details.get('due_date')
    if due and date.fromisoformat(due) < invoice_date:
        frappe.throw('La scadenza precede il documento.')
    rows = details.get('lines')
    if not isinstance(rows, list) or not 1 <= len(rows) <= 100:
        frappe.throw('Inserisci da una a cento righe di spesa.')
    lines = []
    net = Decimal('0')
    for row in rows:
        if not isinstance(row, dict):
            frappe.throw('Verifica la riga di spesa.')
        qty, rate = _money(row.get('qty')), _money(row.get('rate'))
        if qty <= 0 or rate < 0:
            frappe.throw('Quantità e prezzo devono essere validi.')
        amount = (qty * rate).quantize(Decimal('0.01'))
        lines.append(dict(description=required_text(row.get('description'), 'descrizione', 500),
                          qty=str(qty), rate=str(rate), amount=str(amount), vat_rate=str(_money(row.get('vat_rate', 0)))))
        net += amount
    tax = _money(details.get('tax_total', 0))
    total = _money(details.get('total'))
    if tax < 0 or total <= 0 or net + tax != total:
        frappe.throw('Il totale deve corrispondere alla somma di righe e imposte dichiarate.')
    return dict(issuer_id=issuer, issuer_name=required_text(details.get('issuer_name'), 'nome fornitore', 140),
                invoice_number=required_text(details.get('invoice_number'), 'numero documento', 140), invoice_date=str(invoice_date),
                due_date=due or None, document_type='TD01', currency='EUR', net_total=float(net), tax_total=float(tax),
                total=float(total), lines_json=serialize(lines))


def identity(company, data):
    if not data:
        return None
    return digest(serialize([company, data.get('issuer_id'), data.get('invoice_number'), str(data.get('invoice_date')), data.get('document_type')]).encode())


def check_same(source_doc, data):
    if not data:
        return
    original = frappe.parse_json(source_doc.lines_json or '[]')
    received = frappe.parse_json(data['lines_json'])
    def economic_lines(rows):
        return [(row['description'], _money(row['qty']), _money(row['rate']), _money(row['amount'])) for row in rows]
    if (identity(source_doc.company, source_doc) != identity(source_doc.company, data)
            or source_doc.issuer_name != data['issuer_name'] or source_doc.currency != data['currency']
            or _money(source_doc.total) != _money(data['total']) or _money(source_doc.tax_total) != _money(data['tax_total'])
            or economic_lines(original) != economic_lines(received)):
        frappe.throw('Documento già ricevuto con dati differenti. Verifica gli originali e la rettifica.')


def retain(doc, channel, raw, filename, message_reference, fingerprint):
    arrivals = doc.get('arrivals') or []
    if any((row.channel, row.message_reference or '', row.payload_digest) == (channel, message_reference, fingerprint)
           for row in arrivals):
        return False
    if len(arrivals) >= 100:
        frappe.throw('Troppi originali associati allo stesso documento.')
    original = next((row.private_file for row in arrivals if row.payload_digest == fingerprint and row.private_file), None)
    if not original and doc.payload_file and doc.payload_sha == fingerprint:
        original = doc.payload_file
    with internal_write('cc_incoming_write'):
        if raw is not None and not original:
            extension = '.pdf' if filename.lower().endswith('.pdf') else '.payload'
            with internal_write('cc_finance_attachment_write'):
                file = frappe.get_doc(dict(doctype='File', file_name='CC-INCOMING-'+fingerprint+extension,
                    is_private=1, attached_to_doctype=doc.doctype, attached_to_name=doc.name, content=raw))
                file.insert(ignore_permissions=True)
            original = file.name
        if original and not doc.payload_file:
            doc.payload_file = original
        doc.append('arrivals', dict(channel=channel, message_reference=message_reference or None, payload_digest=fingerprint,
                                  original_name=filename, private_file=original))
        doc.save(ignore_permissions=True)
    return True


def receive(center, channel, reason, raw=None, filename=None, details=None, message_reference='', extracted_xml=None):
    """Caller owns the request transaction and the product serialization lock."""
    require_finance(center, True)
    company = require_payables(center)
    if frappe.db.get_value('Branch', center, 'cc_company') != company:
        frappe.throw('La sede non è configurata per la società abilitata.')
    if raw is not None:
        filename = clean_name(filename)
        if not raw or len(raw) > MAX_FILE:
            frappe.throw('File vuoto o troppo grande.')
    data = {}
    state, problem = 'Needs Supplier Mapping', None
    if raw is not None and (extracted_xml is not None or filename.lower().endswith('.xml')):
        xml = extracted_xml if extracted_xml is not None else raw
        try:
            if len(xml) > 1048576:
                raise ValueError('XML too large')
            receiver = None
            if frappe.conf.get('cc_synthetic_dev') == 0:
                receiver = frappe.db.get_value('Company', company, 'tax_id') or ''
            data = parse(xml.decode('utf-8-sig'), company_tax_id=receiver)
            if data['document_type'] != 'TD01':
                state, problem = 'Unsupported Document', 'Tipo di documento da verificare.'
        except (ValueError, ElementTree.ParseError):
            state, problem = 'Invalid Source', 'XML non valido, non supportato o con dati fiscali non coerenti.'
    else:
        if raw is not None and (not filename.lower().endswith('.pdf') or not raw.startswith(b'%PDF-')):
            frappe.throw('Il contenuto deve essere un PDF valido.')
        if details:
            data = facts(details)
        else:
            if raw is None:
                frappe.throw('La registrazione manuale richiede i dati del documento.')
            state = 'Needs Document Details'
    fingerprint = digest(raw if raw is not None else serialize(data).encode())
    semantic_key = identity(company, data)
    by_hash = frappe.db.get_value('CC Incoming Invoice', {'payload_sha':fingerprint}, for_update=True)
    if not by_hash:
        by_hash = frappe.db.get_value('CC Incoming Arrival', {'payload_digest':fingerprint,'parenttype':'CC Incoming Invoice'}, 'parent', for_update=True)
    by_identity = frappe.db.get_value('CC Incoming Invoice', {'semantic_key':semantic_key}, for_update=True) if semantic_key else None
    existing = by_hash or by_identity
    if existing:
        doc = source(existing, True)
        if doc.state == 'Duplicate':
            doc = source(doc.duplicate_of, True)
        if doc.center != center:
            frappe.throw('Il documento è già associato a un diverso contesto amministrativo.')
        if data and not doc.semantic_key and doc.state == 'Needs Document Details':
            return complete(doc, data, reason, channel, raw, filename, message_reference, fingerprint)
        check_same(doc, data)
        if retain(doc, channel, raw, filename, message_reference, fingerprint):
            append('INCOMING_ORIGINAL_LINKED', doc.doctype, doc.name, None, {'channel':channel,'payload_digest':fingerprint}, reason)
        return projection(doc, True)
    with internal_write('cc_incoming_write'):
        doc = frappe.get_doc(dict(doctype='CC Incoming Invoice', center=center, company=company, entry_channel=channel,
            payload_sha=fingerprint, semantic_key=semantic_key, state=state, problem=problem, **data)).insert(ignore_permissions=True)
    doc.reload()  # Read native Currency defaults before comparing retained facts.
    retain(doc, channel, raw, filename, message_reference, fingerprint)
    append('INCOMING_SOURCE_RETAINED', doc.doctype, doc.name, None, {'channel':channel,'state':state,'payload_digest':fingerprint}, reason)
    return projection(doc)


def complete(doc, data, reason, channel=None, raw=None, filename=None, message_reference='', fingerprint=None):
    semantic_key = identity(doc.company, data)
    target = frappe.db.get_value('CC Incoming Invoice', {'semantic_key':semantic_key}, for_update=True)
    if target and target != doc.name:
        canonical = source(target, True)
        if canonical.center != doc.center:
            frappe.throw('La fattura è già stata acquisita in una sede diversa.')
        check_same(canonical, data)
        with internal_write('cc_incoming_write'):
            doc.state = 'Duplicate'
            doc.duplicate_of = canonical.name
            doc.save(ignore_permissions=True)
        for arrival in doc.arrivals:
            original = frappe.get_doc('File', arrival.private_file).get_content() if arrival.private_file else None
            if isinstance(original, str):
                original = original.encode()
            retain(canonical, arrival.channel, original, arrival.original_name, arrival.message_reference or '', arrival.payload_digest)
        append('INCOMING_DUPLICATE_LINKED', doc.doctype, doc.name, None, {'canonical':canonical.name}, reason)
        return projection(canonical, True)
    if doc.state != 'Needs Document Details':
        check_same(doc, data)
        return projection(doc, True)
    with internal_write('cc_incoming_write'), internal_write('cc_incoming_complete'):
        doc.update(data)
        doc.semantic_key = semantic_key
        doc.state = 'Needs Supplier Mapping'
        doc.save(ignore_permissions=True)
    if channel:
        retain(doc, channel, raw, filename, message_reference, fingerprint)
    append('INCOMING_DETAILS_REVIEWED', doc.doctype, doc.name, None, {'semantic_key':semantic_key}, reason)
    return projection(doc)
