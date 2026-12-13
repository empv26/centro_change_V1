"""Synthetic fixture transport for the shared purchase intake. No mailbox connection."""
from dataclasses import dataclass
from email import policy
from email.parser import BytesParser
from email.utils import getaddresses
from hashlib import sha256
import re
import subprocess
from xml.etree import ElementTree

import frappe

from centrochange_core.finance.guards import require_finance_manager, require_synthetic
from centrochange_core.finance.payable_source import MAX_FILE, clean_name, receive
from centrochange_core.security.audit import append, atomic
from centrochange_core.security.lifecycle import lock

INVOICE_NAME = re.compile(r'(fattura|invoice|^[A-Z]{2}[A-Z0-9]{5,16}_[A-Z0-9]+\.)', re.I)


@dataclass(frozen=True)
class Envelope:
    reference: str
    sender: str
    recipients: tuple
    subject: str


@dataclass(frozen=True)
class Attachment:
    name: str
    load: object


class FixtureMailbox:
    """Transport contract: inspect headers/filenames, read only selected parts, ack after commit."""

    def __init__(self, messages):
        self.messages = messages
        self.acknowledged = []

    def messages_pending(self):
        for raw in self.messages:
            if not isinstance(raw,bytes) or len(raw)>8*1024*1024:
                raise ValueError('Messaggio sintetico oltre il limite.')
            message = BytesParser(policy=policy.default).parsebytes(raw)
            reference = str(message.get('Message-ID', ''))
            sender = tuple(addr.lower() for _, addr in getaddresses(message.get_all('From', [])))
            recipients = tuple(addr.lower() for _, addr in getaddresses(message.get_all('To', [])))
            header = Envelope(reference, sender[0] if len(sender)==1 else '', recipients, str(message.get('Subject','')))
            parts = [Attachment(part.get_filename() or '',lambda p=part:p.get_payload(decode=True))
                     for part in message.iter_attachments() if part.get_content_disposition()=='attachment' and not part.is_multipart()]
            yield header, parts

    def acknowledge(self, reference):
        self.acknowledged.append(reference)


def config(settings):
    # No host, port, password or user-selectable connection is accepted.
    if not isinstance(settings,dict) or set(settings)!={'mode','recipients','senders'} or settings.get('mode')!='synthetic':
        frappe.throw('Adapter PEC sintetico non configurato.')
    recipients = settings.get('recipients')
    senders = settings.get('senders')
    for values in (recipients, senders):
        if not isinstance(values,list) or not values or len(values)>25 or any(
            not isinstance(v,str) or not re.fullmatch(r'[^@<>\s]+@(?:[a-z0-9.-]+\.)?invalid',v,re.I) for v in values):
            frappe.throw('Configura solo indirizzi sintetici .invalid.')
    return {v.lower() for v in recipients}, {v.lower() for v in senders}


def signed_xml(raw):
    """Check CMS content signature, without claiming public-chain or legal validation."""
    process = subprocess.run(['/usr/bin/openssl','cms','-verify','-binary','-noverify','-inform','DER'],
                             input=raw,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=5,check=False)
    if process.returncode or not 0<len(process.stdout)<=1048576:
        raise ValueError('Busta CMS non leggibile o firma del contenuto non valida.')
    return process.stdout


@atomic
def process_part(center,header,name,payload,reason):
    if not isinstance(payload,bytes) or not 0<len(payload)<=MAX_FILE:
        raise ValueError('Dimensione allegato non valida.')
    suffix=name.lower()
    xml=None
    if suffix.endswith('.xml.p7m'):
        try:
            xml=signed_xml(payload)
        except (ValueError,subprocess.TimeoutExpired):
            # Keep the original in the intake queue while the transport retries.
            reference=sha256(header.reference.encode()).hexdigest()
            result=receive(center,'PEC',reason,raw=payload,filename=name,message_reference=reference,extracted_xml=b'')
            return {'retry_source':result['name']}
    if xml is not None or suffix.endswith('.xml'):
        raw=xml if xml is not None else payload
        if len(raw)>1048576 or re.search(br'<!\s*(DOCTYPE|ENTITY)',raw,re.I):
            raise ValueError('Formato XML non accettato.')
        if ElementTree.fromstring(raw).tag.rsplit('}',1)[-1]!='FatturaElettronica':
            return None
    # Message-ID may contain account names. Store a stable provider lookup reference.
    reference=sha256(header.reference.encode()).hexdigest()
    return receive(center,'PEC',reason,raw=payload,filename=name,message_reference=reference,extracted_xml=xml)


def poll(center,adapter,settings=None,reason='Acquisizione PEC sintetica'):
    """An adapter retries unacknowledged messages; successful attachments replay by digest."""
    lock()
    require_synthetic()
    require_finance_manager()
    from centrochange_core.finance.guards import require_finance
    require_finance(center,True)
    recipients,senders=config(settings if settings is not None else frappe.conf.get('cc_invoice_pec'))
    result={'received':[],'retry':[],'ignored':0}
    for header,parts in adapter.messages_pending():
        if (len(header.reference)>240 or not re.fullmatch(r'<[^<>\s]+@[^<>\s]+>',header.reference)
            or header.sender not in senders or not recipients.intersection(header.recipients)
            or not re.search(r'\b(fattur[ae]|invoice)\b',header.subject,re.I)):
            result['ignored']+=1
            continue
        failed=False
        for part in parts:
            if not INVOICE_NAME.search(part.name) or not part.name.lower().endswith(('.xml','.xml.p7m','.pdf')):
                continue
            try:
                name=clean_name(part.name)
                received=process_part(center,header,name,part.load(),reason)
                if received and received.get('retry_source'):
                    failed=True
                    key=sha256((header.reference+'|'+part.name).encode()).hexdigest()
                    append('PEC_INVOICE_RETRY','CC Incoming Invoice',received['retry_source'],None,{'attempt_reference':key},reason)
                    result['retry'].append(key)
                elif received:
                    result['received'].append(received['name'])
            except (ValueError,ElementTree.ParseError,subprocess.TimeoutExpired,frappe.ValidationError):
                # No unrelated mail text, attachment content or address enters the error queue.
                failed=True
                key=sha256((header.reference+'|'+part.name).encode()).hexdigest()
                append('PEC_INVOICE_RETRY','Branch',center,None,{'attempt_reference':key},reason)
                result['retry'].append(key)
        if not failed:
            frappe.db.after_commit.add(lambda reference=header.reference:adapter.acknowledge(reference))
    return result
