"""Manager-edited native Email Templates. Plain text, closed variables and no delivery."""
from hashlib import sha256
import re

import frappe
from centrochange_core.security.audit import append, atomic
from centrochange_core.security.guards import require_manager
from centrochange_core.security.lifecycle import lock

SAMPLES = {
    'data':'18/12/2026', 'ora':'15:30', 'direttore':'Direzione di prova',
    'riferimento':'DOC-001', 'nome':'Andrea', 'link':'[collegamento personale di prova]',
}
MODELS = {
    'sede': ('Primo incontro in sede', 'Colloquio conoscitivo gratuito di 20 minuti confermato in sede per il [[data]] alle [[ora]] con [[direttore]].'),
    'online': ('Primo incontro online', 'Colloquio conoscitivo gratuito di 20 minuti confermato online per il [[data]] alle [[ora]] con [[direttore]].'),
    'reminder': ('Promemoria appuntamento', 'Ti ricordiamo l’appuntamento del [[data]] alle [[ora]].'),
    'change': ('Modifica appuntamento', 'L’appuntamento è stato spostato al [[data]] alle [[ora]].'),
    'cancel': ('Cancellazione appuntamento', 'L’appuntamento del [[data]] alle [[ora]] è stato cancellato.'),
    'admin': ('Comunicazione amministrativa', 'Per informazioni sul documento [[riferimento]] contatta la segreteria.'),
    'activate': ('Attivazione account', 'Ciao [[nome]], usa il collegamento personale per il primo accesso.\n[[link]]'),
    'reset': ('Recupero password', 'Ciao [[nome]], usa il collegamento per reimpostare la password.\n[[link]]'),
}
TOKEN = re.compile(r'\[\[([a-z]+)\]\]')
DOCTYPE = 'Email Template'


def _key(kind):
    if not isinstance(kind, str) or kind not in MODELS:
        frappe.throw('Modello di comunicazione non disponibile.', frappe.PermissionError)
    return 'CC-V1-' + kind


def _validate(kind, body):
    _key(kind)
    if not isinstance(body, str) or not body.strip() or len(body) > 4000:
        frappe.throw('Inserisci un testo di massimo 4.000 caratteri.')
    if (re.search(r'[<>{}\[\]\x00-\x09\x0b-\x1f]|://|www\.', TOKEN.sub('',body), re.I)
            or sorted(TOKEN.findall(body)) != sorted(TOKEN.findall(MODELS[kind][1]))):
        frappe.throw('Usa solo testo, senza codice o collegamenti. Inserisci ogni variabile indicata una volta.')
    return body.strip()


def _read(kind, write=False):
    key = _key(kind)
    row = frappe.db.get_value(DOCTYPE, key, ['response_html','modified','use_html'], as_dict=True, for_update=write)
    title, default = MODELS[kind]
    if row and not row.use_html:
        frappe.throw('Il modello nativo è incompatibile. Richiedi una verifica.')
    return dict(kind=kind, title=title, body=_validate(kind, row.response_html if row else default),
                version=str(row.modified) if row else '', variables=TOKEN.findall(default))


def confirmation(mode, day, time, director):
    if mode not in ('sede','online'):
        frappe.throw('Modalità del primo incontro non valida.')
    values = dict(data=day, ora=time, direttore=director)
    return TOKEN.sub(lambda match: values[match[1]], _read(mode)['body'])


@frappe.whitelist(methods=['GET'])
def catalog():
    require_manager()
    simulate_allowed = (frappe.conf.get('cc_synthetic_dev') == 1
        and not frappe.conf.get('cc_email_booking_confirmation_enabled') and not frappe.db.count('Email Account'))
    from centrochange_core.operations.mail_events import describe
    return [dict(_read(kind), can_simulate=simulate_allowed, **describe(kind)) for kind in MODELS]


@frappe.whitelist(methods=['POST'])
def preview(kind, body):
    require_manager()
    text = TOKEN.sub(lambda match: SAMPLES[match[1]], _validate(kind, body))
    if kind in ('sede','online'):
        text += ('\nImporto dovuto per la prenotazione online: 0 €.\n'
                 'Le eventuali sedute successive vengono concordate con la segreteria.\n')
        text += '[indirizzo della sede]' if kind == 'sede' else '[collegamento Meet del direttore]'
    return text


@frappe.whitelist(methods=['GET'])
def history(kind):
    require_manager()
    changes = frappe.get_all('CC Audit Event', filters={'event_type':['in',['MAIL_TEMPLATE_UPDATED','MAIL_TEMPLATE_SIMULATED']],
        'reference_doctype':DOCTYPE, 'reference_name':_key(kind)}, fields=['event_time','reason'],
        order_by='event_time desc', page_length=20)
    # A default template has no Email Template document until its first edit.
    samples = frappe.get_all('CC Audit Event', filters={'event_type':'MAIL_DEFAULT_' + kind.upper(),
        'reference_doctype':'DocType', 'reference_name':DOCTYPE}, fields=['event_time','reason'],
        order_by='event_time desc', page_length=20)
    return sorted(changes + samples, key=lambda row: row.event_time, reverse=True)[:20]


@frappe.whitelist(methods=['POST'])
@atomic
def save(kind, body, version, reason):
    require_manager()
    body = _validate(kind, body)
    if not isinstance(reason, str) or not reason.strip() or len(reason) > 500:
        frappe.throw('Indica un motivo di massimo 500 caratteri.')
    lock()
    current = _read(kind, True)
    if current['body'] == body:
        return current
    if current['version'] != version:
        frappe.throw('Modello modificato da un altro utente. Ricarica prima di salvare.')
    name = _key(kind)
    if version:
        doc = frappe.get_doc(DOCTYPE,name,for_update=True)
        doc.response_html = body
        doc.save(ignore_permissions=True)
    else:
        frappe.get_doc(dict(doctype=DOCTYPE, use_html=1, subject=current['title'],
                             response_html=body)).insert(set_name=name, ignore_permissions=True)
    append('MAIL_TEMPLATE_UPDATED', DOCTYPE, name,
           {'digest':sha256(current['body'].encode()).hexdigest()},
           {'digest':sha256(body.encode()).hexdigest()}, reason.strip())
    return _read(kind, True)


@frappe.whitelist(methods=['POST'])
@atomic
def simulate(kind, version):
    """Exercise a saved revision once in DEV without creating a deliverable message."""
    from html import escape
    from centrochange_core.finance.guards import require_synthetic
    from centrochange_core.security.audit import serialize

    require_manager()
    require_synthetic()
    if frappe.conf.get('cc_email_booking_confirmation_enabled') or frappe.db.count('Email Account'):
        frappe.throw('Simulazione disponibile solo senza account e canali di invio.', frappe.PermissionError)
    lock()
    model = _read(kind, True)
    if version != model['version']:
        frappe.throw('Modello modificato. Ricarica prima di simulare.')
    text = preview(kind, model['body'])
    marker = {'version':version,'digest':sha256(text.encode()).hexdigest()}
    event, dt, ref = (('MAIL_TEMPLATE_SIMULATED', DOCTYPE, _key(kind)) if version else
                      ('MAIL_DEFAULT_' + kind.upper(), 'DocType', DOCTYPE))
    if frappe.db.get_value('CC Audit Event', {'event_type':event,
            'reference_doctype':dt,'reference_name':ref,'before_state':serialize(marker)},
            'name',for_update=True):
        return dict(replay=True)
    message = frappe.get_doc(dict(doctype='Communication',communication_type='Communication',
        communication_medium='Email',sent_or_received='Sent',subject='Simulazione · '+model['title'],
        content='<p>'+escape(text).replace('\n','<br>')+'</p>',recipients='test@example.invalid',
        sender='centro@example.invalid')).insert(ignore_permissions=True)
    append(event,dt,ref,marker,{'communication':message.name},
           'Esempio registrato senza invio')
    return dict(replay=False)
