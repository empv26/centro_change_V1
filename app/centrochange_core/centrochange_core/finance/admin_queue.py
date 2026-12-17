"""Condition-driven administrative work items; lifecycle never erases source facts."""
from hashlib import sha256
import frappe
from centrochange_core.security.audit import atomic,append,internal_write,serialize
from centrochange_core.security.lifecycle import lock
from centrochange_core.security.guards import current_rows,is_manager,centers,names_condition,enabled
from centrochange_core.finance.guards import allowed,require_finance,require_receivables,administration_centers
from centrochange_core.operations.lifecycle import now_utc


def protected(doc,method=None):
    if method=='on_trash' or not frappe.flags.get('cc_queue_write'):
        frappe.throw('Le condizioni amministrative richiedono il servizio di coda tracciato.',frappe.PermissionError)
    old=doc.get_doc_before_save()
    if old and any(doc.get(k)!=old.get(k) for k in ('center','condition_key','exception_type','reference_doctype','reference_name','detected_at')):
        frappe.throw('L’identità della condizione amministrativa non può cambiare.',frappe.PermissionError)


RETIRED_CONDITIONS=('Unresolved Bank Movement','Overdue Payment','SDI Fiscal Review','TS Fiscal Review')


def _at():return now_utc().replace(tzinfo=None)

def _conditions(center):
    out={}
    def add(kind,dt,name,value):
        key=sha256(serialize([center,kind,dt,name]).encode()).hexdigest()
        out[key]={'center':center,'exception_type':kind,'reference_doctype':dt,'reference_name':name,
            'condition_key':key,'condition_hash':sha256(serialize(value).encode()).hexdigest(),'condition_details':serialize(value)}
    for row in current_rows('CC Incoming Invoice',{'center':center},fields=['name','state','problem']):
        if row.state not in ('Submitted','Cancelled','Duplicate'):add('Incoming Invoice Review','CC Incoming Invoice',row.name,[row.state,row.problem])
    from centrochange_core.finance.professional_economics import latest_expectations
    for appointment,row in latest_expectations(center).items():
        if row.state in ('REVIEW','SUSPENDED'):
            add('Professional Expectation Review','Patient Appointment',appointment,
                {k:row.get(k) for k in ('name','patient','practitioner','appointment','state','problem','threshold_configured','threshold_snapshot','unpaid_count','unpaid_rank','unpaid_sessions_json','manual_override')})
    latest={}
    for row in sorted(current_rows('CC Professional Comparison',{'center':center},fields=['name','purchase_invoice','state','problem','creation']),key=lambda r:(r.creation,r.name)):
        latest[row.purchase_invoice]=row
    for name,row in latest.items():
        if row.state=='REVIEW' and frappe.db.get_value('Purchase Invoice',name,'docstatus')==1:
            add('Professional Invoice Difference','Purchase Invoice',name,[row.name,row.problem])
    for row in current_rows('CC Economic Source Link',{'center':center},fields=['name','appointment','supplier']):
        if not row.supplier:add('Professional Supplier Mapping','CC Economic Source Link',row.name,'Missing historical supplier mapping')
    return out


@frappe.whitelist(methods=['POST'])
@atomic
def refresh(center,reason,company_view=0):
    lock();require_finance(center,True);require_receivables(center)
    from centrochange_core.finance.professional_economics import _reevaluate
    if frappe.utils.cint(company_view):
        return [refresh(office,reason) for office in administration_centers(center)]
    _reevaluate(center,reason)
    return _refresh(center,reason)


def _save_resolved_condition(doc):
    """Retain an orphaned queue fact while closing its no-longer-current condition."""
    if not frappe.db.exists(doc.reference_doctype, doc.reference_name):
        # Frappe validates Dynamic Link targets on ordinary saves. A deleted
        # synthetic source must not prevent unrelated accounting hooks from
        # refreshing the queue. This exception is limited to auto-closure;
        # preserve the original reference and audit, and verify all other links.
        if not frappe.db.exists('DocType', doc.reference_doctype) or not frappe.db.exists('Branch', doc.center) or (
            doc.assignee and not frappe.db.exists('User', doc.assignee)
        ):
            frappe.throw('La condizione amministrativa ha altri collegamenti non validi.')
        doc.resolution_reason = 'La fonte della condizione non esiste più; riferimento storico conservato'
        doc.flags.ignore_links = True
    doc.save(ignore_permissions=True)


def _refresh(center,reason):
    at=_at();conditions=_conditions(center)
    existing={d.condition_key:d for d in [frappe.get_doc('CC Admin Exception',n,for_update=True) for n in current_rows('CC Admin Exception',{'center':center},pluck='name')]}
    changed=[]
    with internal_write('cc_queue_write'):
        for key,data in conditions.items():
            doc=existing.get(key)
            if not doc:
                doc=frappe.get_doc({'doctype':'CC Admin Exception',**data,'state':'Open','priority':2,'detected_at':at}).insert(ignore_permissions=True)
                append('ADMIN_EXCEPTION_DETECTED',doc.doctype,doc.name,None,{'state':doc.state,'condition_hash':doc.condition_hash},reason);changed.append(doc.name)
            else:
                before={'state':doc.state,'condition_hash':doc.condition_hash}
                if doc.state=='Closed' or doc.state=='Deferred' and (not doc.defer_until or doc.defer_until<=at):
                    doc.state='Assigned' if doc.assignee else 'Open';doc.defer_until=None;doc.resolved_at=None;doc.resolution_reason=None
                doc.condition_hash=data['condition_hash'];doc.condition_details=data['condition_details']
                if before!={'state':doc.state,'condition_hash':doc.condition_hash}:
                    doc.save(ignore_permissions=True);append('ADMIN_EXCEPTION_REFRESHED',doc.doctype,doc.name,before,{'state':doc.state,'condition_hash':doc.condition_hash},reason);changed.append(doc.name)
        for key,doc in existing.items():
            if doc.exception_type not in RETIRED_CONDITIONS and key not in conditions and doc.state!='Closed':
                before={'state':doc.state};doc.state='Closed';doc.resolved_at=at;doc.defer_until=None;doc.resolution_reason='Underlying condition resolved'
                _save_resolved_condition(doc)
                append('ADMIN_EXCEPTION_AUTO_CLOSED',doc.doctype,doc.name,before,
                    {'state':doc.state,'resolution_reason':doc.resolution_reason},reason);changed.append(doc.name)
    return {'changed':changed,'conditions':len(conditions)}


@frappe.whitelist(methods=['POST'])
@atomic
def manage(name,priority,reason,assignee=None,due_at=None,defer_until=None):
    lock();doc=frappe.get_doc('CC Admin Exception',name,for_update=True);require_finance(doc.center,True);require_receivables(doc.center)
    if doc.exception_type in RETIRED_CONDITIONS:frappe.throw('Questa condizione è conservata nello storico.')
    if doc.state=='Closed':frappe.throw('Una condizione risolta non può essere riaperta manualmente.')
    try:priority=int(priority)
    except (ValueError,TypeError):frappe.throw('Seleziona una priorità da 1 a 4.')
    if priority not in (1,2,3,4):frappe.throw('Seleziona una priorità da 1 a 4.')
    if assignee and (not enabled(assignee) or not allowed(assignee,True) or not is_manager(assignee) and doc.center not in centers(assignee)):
        frappe.throw('Il responsabile deve essere attivo e autorizzato ad amministrare la sede.',frappe.PermissionError)
    due=frappe.utils.get_datetime(due_at) if due_at else None
    defer=frappe.utils.get_datetime(defer_until) if defer_until else None
    if defer and defer<=_at():frappe.throw('Per rinviare indica una data e ora futura esplicita in UTC.')
    before={k:doc.get(k) for k in ('priority','assignee','due_at','defer_until','state')}
    after={'priority':priority,'assignee':assignee,'due_at':due,'defer_until':defer,'state':'Deferred' if defer else ('Assigned' if assignee else 'Open')}
    if before==after:return {'name':name,'state':doc.state,'replay':True}
    with internal_write('cc_queue_write'):
        doc.update(after);doc.save(ignore_permissions=True)
    append('ADMIN_EXCEPTION_MANAGED',doc.doctype,doc.name,before,after,reason)
    return {'name':name,'state':doc.state,'replay':False}


def names(user=None):
    if not allowed(user):return []
    return current_rows('CC Admin Exception',{} if is_manager(user) else {'center':['in',centers(user) or ['']]},pluck='name')
def query(user=None):return names_condition('CC Admin Exception',names(user))
def permission(doc,user=None,ptype=None):return bool(ptype in ('read','select') and doc.name in names(user))


@frappe.whitelist(methods=['GET'])
def list_items(center,include_closed=0,company_view=0):
    require_finance(center)
    scope = ['in', administration_centers(center)] if frappe.utils.cint(company_view) else center
    filters={'center':scope,'exception_type':['not in',RETIRED_CONDITIONS]}
    if not frappe.utils.cint(include_closed):filters['state']=['!=','Closed']
    return current_rows('CC Admin Exception',filters,fields=['name','center','exception_type','reference_doctype','reference_name','state','priority','assignee','detected_at','due_at','defer_until','resolved_at','condition_details'])


def catch_up():
    previous=frappe.session.user
    try:
        from centrochange_core.operations.install import AUTOMATION_USER
        if frappe.conf.get('cc_synthetic_dev') != 1 and not frappe.conf.get('cc_operational_company'):
            return
        company = require_receivables()
        frappe.set_user(AUTOMATION_USER);lock()
        for center in current_rows('Branch',{'cc_company':company,'cc_operational':1},pluck='name'):
            from centrochange_core.finance.professional_economics import _reevaluate
            require_receivables(center)
            _reevaluate(center,'Scheduled professional unpaid threshold reconciliation')
            _refresh(center,'Scheduled administrative condition reconciliation')
    finally:frappe.set_user(previous)
