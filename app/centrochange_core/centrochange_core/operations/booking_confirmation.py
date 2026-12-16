"""Public first-meeting booking confirmation supporting synthetic simulation and production dispatch."""
from html import escape
import re
import frappe
from centrochange_core.security.audit import atomic, append, internal_write
from centrochange_core.security.guards import require_manager
from centrochange_core.security.lifecycle import lock
from centrochange_core.finance.guards import require_synthetic


def _simulate(doc):
    # No sendmail/SMTP/provider/Email Queue invocation. Only an example.invalid sink.
    if not doc.recipient.endswith('@example.invalid'):
        frappe.throw('Indica un destinatario demo per la conferma.')
    return frappe.get_doc({'doctype':'Communication','communication_type':'Communication',
        'communication_medium':'Email','sent_or_received':'Sent','subject':'Centro Change — Conferma primo incontro',
        'content':doc.message,'recipients':doc.recipient,'sender':'cc-public-booking-service@example.invalid',
        'reference_doctype':'Patient Appointment','reference_name':doc.appointment}).insert(ignore_permissions=True).name


def _meeting_details(route, mode, center):
    if mode == 'sede':
        address = frappe.db.get_value('Branch', center, 'cc_location_address')
        if address and address.strip():
            return f'<p>Indirizzo: {escape(address.strip())}</p>'
    else:
        links = frappe.conf.get('cc_public_meet_links')
        link = links.get(route) if isinstance(links, dict) else None
        if isinstance(link, str) and re.fullmatch(r'https://meet[.]google[.]com/[a-z]{3}-[a-z]{4}-[a-z]{3}', link):
            return f'<p><a href="{link}">Partecipa con Google Meet</a></p>'
    if frappe.conf.get('cc_synthetic_dev') == 1:
        return '<p>Dettagli non configurati nella simulazione.</p>'
    frappe.throw('I dettagli del primo incontro non sono disponibili. Contatta la segreteria.')


def _reconcile(doc):
    # A queue entry owns all subsequent retries, including terminal SMTP errors.
    # A missing/purged queue cannot prove delivery and must never cause a resend.
    status = frappe.db.get_value('Email Queue', {
        'name': doc.email_queue_id, 'reference_doctype': 'Patient Appointment',
        'reference_name': doc.appointment,
    }, 'status', for_update=True)
    state = 'Sent' if status == 'Sent' else 'Failed' if status in ('Error', None) else 'Pending'
    if state != doc.state:
        with internal_write('cc_confirmation_write'):
            doc.update({'state': state, 'last_error': (
                'Verifica la coda email prima di riprovare.' if state == 'Failed' else None
            )}).save(ignore_permissions=True)
        append('BOOKING_CONFIRMATION_RECONCILED', doc.doctype, doc.name, None,
               {'state': state}, 'Reconciliation with Email Queue')
    return {'state': state, 'replay': True}


def reconcile_pending():
    if frappe.conf.get('cc_synthetic_dev') == 1:
        return
    # Only lock rows whose state may have changed. Recheck under the row lock.
    rows = frappe.db.sql("""
        select c.name from `tabCC Booking Confirmation` c
        left join `tabEmail Queue` q on q.name=c.email_queue_id
            and q.reference_doctype='Patient Appointment' and q.reference_name=c.appointment
        where coalesce(c.email_queue_id, '') <> '' and (
            (c.state='Pending' and (q.status in ('Error','Sent') or q.name is null))
            or (c.state='Failed' and q.status <> 'Error'))
        order by c.creation limit 100
    """)
    for (name,) in rows:
        doc = frappe.get_doc('CC Booking Confirmation', name, for_update=True)
        if doc.state in ('Pending', 'Failed') and doc.email_queue_id:
            _reconcile(doc)


def deliver(name):
    lock()
    doc = frappe.get_doc('CC Booking Confirmation', name, for_update=True)
    if doc.state in ('Simulated Sent', 'Sent'):
        return {'state': doc.state, 'replay': True}

    if frappe.conf.get('cc_synthetic_dev') == 1:
        require_synthetic()
        frappe.db.savepoint('cc_confirmation_delivery')
        try:
            communication = _simulate(doc)
        except frappe.QueryDeadlockError:
            raise
        except Exception:
            frappe.db.rollback(save_point='cc_confirmation_delivery')
            with internal_write('cc_confirmation_write'):
                doc.update({'state': 'Failed', 'attempts': doc.attempts + 1, 'last_error': 'Simulated confirmation failed; management retry required'}).save(ignore_permissions=True)
            append('BOOKING_CONFIRMATION_FAILED', doc.doctype, doc.name, None, {'appointment': doc.appointment, 'state': 'Failed'}, 'First-meeting confirmation')
            return {'state': 'Failed', 'replay': False}
        with internal_write('cc_confirmation_write'):
            doc.update({'state': 'Simulated Sent', 'attempts': doc.attempts + 1, 'communication': communication, 'last_error': None}).save(ignore_permissions=True)
        append('BOOKING_CONFIRMATION_SIMULATED', doc.doctype, doc.name, None, {'appointment': doc.appointment, 'state': doc.state}, 'First-meeting confirmation')
        return {'state': doc.state, 'replay': False}

    if getattr(doc, 'email_queue_id', None):
        return _reconcile(doc)
    # Legacy rows have no queue identifier. Never guess which message was sent.
    # Pending with a successful enqueue must not create another Email Queue
    # entry on retry.
    if doc.state == 'Pending' and int(doc.attempts or 0) > 0:
        return {'state': doc.state, 'replay': True}
    # Check if real email delivery is enabled in site config
    if frappe.conf.get('cc_email_booking_confirmation_enabled') != 1:
        append('BOOKING_CONFIRMATION_QUEUED', doc.doctype, doc.name, None, {'appointment': doc.appointment, 'state': 'Pending'}, 'First-meeting confirmation stored without dispatch')
        return {'state': doc.state, 'replay': False}

    frappe.db.savepoint('cc_confirmation_delivery')
    try:
        queued = frappe.sendmail(
            recipients=[doc.recipient],
            subject='Centro Change — Conferma primo incontro',
            message=doc.message,
            reference_doctype='Patient Appointment',
            reference_name=doc.appointment,
            now=False
        )
        if not queued or not getattr(queued, 'name', None):
            raise RuntimeError('Email queue entry was not created')
    except Exception as exc:
        if isinstance(exc, frappe.QueryDeadlockError):
            raise
        frappe.db.rollback(save_point='cc_confirmation_delivery')
        with internal_write('cc_confirmation_write'):
            doc.update({'state': 'Failed', 'attempts': doc.attempts + 1, 'last_error': 'Accodamento email non riuscito.'}).save(ignore_permissions=True)
        append('BOOKING_CONFIRMATION_FAILED', doc.doctype, doc.name, None, {'appointment': doc.appointment, 'state': 'Failed'}, 'First-meeting confirmation')
        return {'state': 'Failed', 'replay': False}

    # Asynchronously enqueued: state remains Pending until physical SMTP delivery
    with internal_write('cc_confirmation_write'):
        doc.update({'state': 'Pending', 'email_queue_id': queued.name, 'attempts': doc.attempts + 1, 'last_error': None}).save(ignore_permissions=True)
    append('BOOKING_CONFIRMATION_QUEUED', doc.doctype, doc.name, None, {'appointment': doc.appointment, 'state': 'Pending'}, 'First-meeting confirmation enqueued for dispatch')
    return {'state': 'Pending', 'replay': False}


def confirm(appointment, route, email, mode):
    lock()
    from centrochange_core.scheduling.public_booking import SERVICE_USER
    if frappe.session.user != SERVICE_USER:
        frappe.throw('La conferma pubblica richiede il servizio autorizzato.', frappe.PermissionError)
    doc = frappe.get_doc('Patient Appointment', appointment)
    if float(doc.duration) != 20 or float(doc.cc_price_snapshot) != 0:
        frappe.throw('La conferma non corrisponde a un colloquio gratuito.', frappe.PermissionError)
    old = frappe.db.get_value('CC Booking Confirmation', {'appointment': appointment}, 'name', for_update=True)
    if old:
        return {'state': frappe.db.get_value('CC Booking Confirmation', old, 'state'), 'replay': True}
    if route not in ('Marco', 'Francesca') or mode not in ('sede', 'online'):
        frappe.throw('Seleziona una conferma valida del primo incontro.')
    if frappe.conf.get('cc_synthetic_dev') == 1 and not email.endswith('@example.invalid'):
        frappe.throw('Seleziona una conferma sintetica del primo incontro.')

    date = frappe.utils.getdate(doc.appointment_date).strftime('%d/%m/%Y')
    time = str(frappe.utils.get_time(doc.appointment_time))[:5]
    mode_text = 'in sede' if mode == 'sede' else 'online'
    sim_note = '<p>Conferma registrata in simulazione: nessuna email reale inviata.</p>' if frappe.conf.get('cc_synthetic_dev') == 1 else ''
    message = (
        f'<p>Colloquio conoscitivo gratuito di 20 minuti confermato {mode_text} per il {date} alle {time} con {escape(route)}.</p>'
        f'<p><strong>Importo dovuto per la prenotazione online: 0 €.</strong></p>'
        f'<p>Le eventuali sedute successive vengono concordate con la segreteria.</p>'
        f'{_meeting_details(route, mode, doc.cc_center)}{sim_note}'
    )
    with internal_write('cc_confirmation_write'):
        outbox = frappe.get_doc({
            'doctype': 'CC Booking Confirmation',
            'appointment': doc.name,
            'center': doc.cc_center,
            'recipient': email,
            'message': message,
            'state': 'Pending'
        }).insert(ignore_permissions=True)
    return deliver(outbox.name)


@frappe.whitelist(methods=['GET'])
def records(center):
    require_manager()
    return frappe.get_list('CC Booking Confirmation', filters={'center': center}, fields=['name', 'appointment', 'recipient', 'state', 'attempts', 'last_error', 'message'], page_length=100, order_by='creation desc')


@frappe.whitelist(methods=['POST'])
@atomic
def retry(name, reason):
    require_manager(); lock()
    if not reason or not reason.strip():
        frappe.throw('Indica il motivo del nuovo tentativo.')
    doc = frappe.get_doc('CC Booking Confirmation', name)
    result = deliver(name)
    append('BOOKING_CONFIRMATION_RETRIED', doc.doctype, name, None, {'state': result['state']}, reason)
    return result
