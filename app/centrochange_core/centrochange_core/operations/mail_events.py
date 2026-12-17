"""Transactional rehearsal of operational mail. Never resolve a real transport or bearer."""
from datetime import timedelta
from hashlib import sha256
from html import escape
import re

import frappe
from frappe.utils import getdate, get_time

from centrochange_core.operations import mail_templates
from centrochange_core.operations.lifecycle import ROME, start_utc
from centrochange_core.security.audit import append, atomic, serialize
from centrochange_core.security.guards import require_manager
from centrochange_core.security.lifecycle import lock

HOURS_KEY = 'cc_simulated_reminder_hours'
HOURS = ('0', '24', '48', '72')
DEFAULT_HOURS = '0'
EVENTS = {
    'change': 'Quando viene spostato un appuntamento.',
    'cancel': 'Quando viene cancellato un appuntamento.',
    'activate': 'Quando viene creato un account personale.',
    'reset': 'Quando la direzione rigenera il link di accesso del professionista.',
    'admin': 'Su richiesta dal dettaglio di una fattura emessa.',
    'reminder': 'Per appuntamenti futuri con un recapito di prova.',
}


def enabled():
    return (frappe.conf.get('cc_synthetic_dev') == 1 and frappe.conf.get('mute_emails') == 1
            and not frappe.conf.get('cc_email_booking_confirmation_enabled')
            and not frappe.db.exists('Email Account', {}))


def hours(write=False):
    # Never read a per-user override for a Site-wide control.
    value = frappe.db.get_value('DefaultValue', {'parent':'__default', 'defkey':HOURS_KEY},
                                'defvalue', for_update=write)
    return DEFAULT_HOURS if value is None else value if value in HOURS else '0'


def _event(kind):
    return 'MAIL_REHEARSAL_' + kind.upper()


def describe(kind):
    if kind not in EVENTS:
        return {}
    last = frappe.db.get_value('CC Audit Event', {'event_type':_event(kind)},
                               'event_time', order_by='event_time desc')
    return dict(trigger=EVENTS[kind], last_simulation=str(last) if last else '',
                reminder_hours=hours() if kind == 'reminder' and enabled() else None)


@frappe.whitelist(methods=['POST'])
@atomic
def configure_reminder(value, previous):
    from frappe.defaults import set_global_default
    require_manager()
    lock()
    require_manager()
    if not enabled():
        frappe.throw('Disponibile solo nella prova senza invio.', frappe.PermissionError)
    if not isinstance(value, str) or value not in HOURS:
        frappe.throw('Scegli quando preparare il promemoria.')
    current = hours(write=True)
    if current == value:
        return current
    if current != previous:
        frappe.throw('Orario modificato da un altro utente. Riapri i modelli.')
    set_global_default(HOURS_KEY, value)
    append('MAIL_REMINDER_HOURS', 'DocType', 'Email Template',
           {'hours':current}, {'hours':value}, 'Anticipo del promemoria di prova')
    return value


def _record(kind, doctype, name, revision, values):
    """Call inside the source transaction, after acquiring the lifecycle lock."""
    key = {'event':sha256(serialize([kind, doctype, name, revision]).encode()).hexdigest()}
    if frappe.db.get_value('CC Audit Event', {'event_type':_event(kind), 'reference_doctype':doctype,
            'reference_name':name, 'before_state':serialize(key)}, 'name', for_update=True):
        return False
    model = mail_templates._read(kind, True)
    body = mail_templates.TOKEN.sub(lambda match: values[match[1]], model['body'])
    # The only recipient is a sink. A real login URL never enters this function.
    message = frappe.get_doc(dict(doctype='Communication', communication_type='Communication',
        communication_medium='Email', sent_or_received='Sent', subject='Simulazione · ' + model['title'],
        content='<p>' + escape(body).replace('\n','<br>') + '</p>', recipients='test@example.invalid',
        sender='centro@example.invalid')).insert(ignore_permissions=True)
    append(_event(kind), doctype, name, key, {'communication':message.name, 'version':model['version']},
           model['title'] + ' · prova senza invio')
    return True


def access(kind, user, event_id):
    if not enabled():
        return
    if kind not in ('activate','reset'):
        raise ValueError('Invalid account event')
    lock()
    return _record(kind, 'User', user, event_id, dict(nome='Utente di prova', link=mail_templates.SAMPLES['link']))


def appointment(kind, doc, event_id):
    if not enabled():
        return False
    if kind not in ('reminder','change','cancel'):
        raise ValueError('Invalid appointment event')
    email = frappe.db.get_value('Patient', doc.patient, 'email', for_update=True) or ''
    if not re.fullmatch(r'[^@,;<>\s]+@(?:presentation\.)?example\.invalid', email, re.I):
        return False
    return _record(kind, 'Patient Appointment', doc.name, event_id, {
        'data':getdate(doc.appointment_date).strftime('%d/%m/%Y'),
        'ora':get_time(doc.appointment_time).strftime('%H:%M')})


def reminders(at):
    """Called under the scheduled catch-up lock. Compare instants, including DST changes."""
    if not enabled() or not (lead := int(hours(write=True))):
        return 0
    until = at + timedelta(hours=lead)
    days = [at.astimezone(ROME).date(), until.astimezone(ROME).date()]
    rows = frappe.db.get_values('Patient Appointment', {
        'appointment_date':['between', days], 'cc_closure_state':'Pending',
        'status':['not in', ['Cancelled','Closed','No Show']], 'docstatus':['!=',2]},
        fieldname=['name','patient','appointment_date','appointment_time'], as_dict=True, for_update=True)
    count = 0
    for doc in rows:
        try:
            when = start_utc(doc)
        except frappe.ValidationError:
            continue
        if at < when <= until:
            count += int(appointment('reminder', doc, when.isoformat()))
    return count


@frappe.whitelist(methods=['POST'])
@atomic
def invoice(center, name):
    """Simulate once per issued document, without attachments or patient lookups."""
    from centrochange_core.finance.documents import _document
    from centrochange_core.finance.guards import require_finance

    lock()
    require_finance(center, write=True)
    if not enabled():
        frappe.throw('Disponibile solo nella prova senza invio.', frappe.PermissionError)
    doc = _document(center, 'Sales Invoice', name)
    status = frappe.db.get_value('Sales Invoice', doc.name, ['docstatus','cc_center','is_return'],
                                 as_dict=True, for_update=True)
    if not status or status.cc_center != center or status.docstatus != 1 or status.is_return:
        frappe.throw('Seleziona una fattura emessa e confermata.')
    created = _record('admin', doc.doctype, doc.name, 'issued', {'riferimento':doc.name})
    return dict(replay=not created)
