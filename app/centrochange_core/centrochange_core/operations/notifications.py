"""Idempotent internal delivery via native Notification Log; no external mail provider."""
import frappe
from centrochange_core.security.audit import atomic,internal_write,append
from centrochange_core.security.lifecycle import lock
from centrochange_core.security.guards import current_rows,require_manager
from centrochange_core.operations.install import AUTOMATION_USER


@atomic
def deliver(name):
    previous=frappe.session.user
    try:
        frappe.set_user(AUTOMATION_USER)
        lock()
        doc=frappe.get_doc('CC Notification',name,for_update=True)
        if doc.state=='Sent':
            return {'state':'Sent','replay':True}
        existing=frappe.db.get_value('Notification Log',{'cc_notification':name},for_update=True)
        attempts=doc.attempts+1
        if doc.recipient=='Guest' or not frappe.db.get_value('User',doc.recipient,'enabled',for_update=True):
            with internal_write('cc_notification_write'):
                doc.update({'state':'Failed','attempts':attempts,'last_error':'Recipient disabled'}).save(ignore_permissions=True)
            return {'state':'Failed','replay':False}
        # Native insertion is rolled back if delivery fails; no half-delivered outbox row.
        if not existing:
            frappe.get_doc({'doctype':'Notification Log','for_user':doc.recipient,'type':'Alert',
                'subject':doc.message,'email_content':doc.message,'cc_notification':name}).insert(ignore_permissions=True)
        with internal_write('cc_notification_write'):
            doc.update({'state':'Sent','attempts':attempts,'last_error':None}).save(ignore_permissions=True)
        return {'state':'Sent','replay':bool(existing)}
    finally:
        frappe.set_user(previous)


def dispatch_pending():
    names=[row.name for row in current_rows('CC Notification',{'state':['in',['Pending','Failed']]},fields=['name','attempts','retry_limit']) if row.attempts<(row.retry_limit or 5)][:100]
    results=[]
    for name in names:
        try:
            results.append(deliver(name))
        except Exception:
            # Bound and sanitize operational diagnostics; native transaction rollback preserves retry.
            previous=frappe.session.user
            try:
                frappe.set_user(AUTOMATION_USER)
                lock()
                doc=frappe.get_doc('CC Notification',name,for_update=True)
                with internal_write('cc_notification_write'):
                    doc.update({'state':'Failed','attempts':doc.attempts+1,'last_error':'Internal delivery failed; inspect protected server diagnostics'}).save(ignore_permissions=True)
                results.append({'state':'Failed'})
            finally:
                frappe.set_user(previous)
    return {'sent':sum(row['state']=='Sent' for row in results),'failed':sum(row['state']=='Failed' for row in results)}


@frappe.whitelist(methods=['POST'])
@atomic
def retry(name,reason):
    lock()
    require_manager()
    if not reason or not reason.strip():
        frappe.throw('Indica il motivo del nuovo tentativo.')
    doc=frappe.get_doc('CC Notification',name,for_update=True)
    if doc.state=='Sent':
        return {'name':name,'replay':True}
    with internal_write('cc_notification_write'):
        doc.update({'state':'Pending','retry_limit':doc.attempts+5,'last_error':None}).save(ignore_permissions=True)
    append('NOTIFICATION_RETRY',doc.doctype,name,None,{'state':'Pending'},reason)
    return {'name':name,'replay':False}

def _closure_date(notice):
    from datetime import date
    prefix, _, suffix = (notice.event_key or '').partition(':')
    day, _, practitioner = suffix.partition(':')
    if (notice.kind == 'CLOSURE_REMINDER' and prefix == 'closure-reminder'
            and notice.reference_doctype == 'Healthcare Practitioner' and practitioner):
        try:
            return date.fromisoformat(day).isoformat()
        except ValueError:
            pass
    return None


@frappe.whitelist(methods=['GET'])
def inbox(start=0):
    """Project each authorized event with its original date and recipient context."""
    from centrochange_core.operations.workspace import require_actor
    from centrochange_core.security.guards import is_manager, roles
    require_actor()
    personal = 'CC Professional' in roles() and not is_manager() and 'CC Secretariat' not in roles()
    fields = ['name', 'event_key', 'kind', 'recipient', 'message', 'state', 'creation',
              'reference_doctype', 'reference_name']
    from frappe.utils import cint
    offset = max(0, cint(start))
    limit = 20
    if personal:
        rows = frappe.get_list('Notification Log', filters={'for_user': frappe.session.user},
            fields=['name', 'subject', 'read', 'creation', 'cc_notification'],
            start=offset, page_length=limit+1, order_by='creation desc, name desc')
        names = [r.cc_notification for r in rows if r.cc_notification]
        sources = {r.name: r for r in frappe.get_list('CC Notification',
            filters={'name': ['in', names], 'recipient': frappe.session.user}, fields=fields,
            page_length=len(names))} if names else {}
        for row in rows:
            notice = sources.get(row.cc_notification)
            row.message = row.subject
            row.kind = notice.kind if notice else None
            row.work_date = _closure_date(notice) if notice else None
    else:
        rows = frappe.get_list('CC Notification', fields=fields, start=offset,
            page_length=limit+1, order_by='creation desc, name desc')
        recipients = list({row.recipient for row in rows})
        people = dict(frappe.get_all('User', filters={'name': ['in', recipients]},
            fields=['name', 'full_name'], as_list=True)) if recipients else {}
        for row in rows:
            row.work_date = _closure_date(row)
            row.practitioner = row.reference_name if row.reference_doctype == 'Healthcare Practitioner' else None
            row.recipient_label = people.get(row.recipient)
            for key in ('event_key', 'reference_name', 'reference_doctype'):
                row.pop(key, None)
    return {'rows': rows[:limit], 'more': len(rows) > limit}


@frappe.whitelist(methods=['GET'])
def target(name):
    """Resolve historical payment notices only after checking both records' scope."""
    doc = frappe.get_doc('CC Notification', name)
    doc.check_permission('read')
    if doc.kind == 'CLOSURE_REMINDER':
        day = _closure_date(doc)
        return {'day_closure':day} if day else None
    if doc.reference_doctype != 'CC Payment Notice' or not doc.reference_name:
        return None
    notice = frappe.get_doc('CC Payment Notice', doc.reference_name)
    notice.check_permission('read')
    from centrochange_core.finance.guards import patient_context
    patient_context(notice.patient, notice.center)
    return {'patient':notice.patient, 'center':notice.center}

@frappe.whitelist(methods=['GET'])
def pending_outcomes(center):
    """Live, deduplicated operational alerts; no patient or clinical data."""
    from datetime import timedelta
    from centrochange_core.security.guards import require_center, require_operational_center
    from centrochange_core.operations.lifecycle import now_utc, start_utc
    require_manager()
    if center == '*':
        from centrochange_core.security.guards import operational_centers
        selected_centers = [row.name for row in operational_centers()]
        for site in selected_centers:
            require_center(site)
            require_operational_center(site)
        center_filter = ['in', selected_centers or ['']]
    else:
        require_center(center)
        require_operational_center(center)
        center_filter = center
    now = now_utc()
    from centrochange_core.operations.lifecycle import ROME
    today = now.astimezone(ROME).date()
    rows = current_rows('Patient Appointment', {
        'cc_center': center_filter, 'appointment_date': ['<=', today],
        'cc_closure_state': ['in', ['Pending', 'Auto Locked', 'Reopened']],
        'status': ['!=', 'Cancelled'],
    }, fields=['appointment_date', 'appointment_time', 'duration', 'practitioner', 'practitioner_name', 'cc_center'])
    grouped = {}
    for row in rows:
        if not row.practitioner or start_utc(row) + timedelta(minutes=int(row.duration or 60)) > now:
            continue
        row_center = row.get('cc_center') if isinstance(row, dict) else getattr(row, 'cc_center', None)
        key = (str(row.appointment_date), row.practitioner, row_center or '') if center == '*' else (str(row.appointment_date), row.practitioner)
        if key not in grouped:
            grouped[key] = {'date': key[0], 'practitioner': key[1],
                            'practitioner_name': row.practitioner_name or '',
                            **({'center': row_center} if center == '*' and row_center else {}),
                            'count': 0}
        grouped[key]['count'] += 1
    return sorted(grouped.values(), key=lambda item: (item['date'], item['practitioner']), reverse=True)
