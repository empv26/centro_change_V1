"""Existing operational identities, scoped to an authorized center context."""
import re
import frappe
from centrochange_core.security.audit import atomic, retry_deadlock_once
from centrochange_core.scoped_api import bounded, create, deny_extra, manager, mutate, page
from centrochange_core.security.guards import is_manager, patient_contexts, practitioner_for, require_center, require_operational_center, roles


def validate_patient_email(email, presentation, previous=None):
    if not email:
        return
    if (len(email)>140 or not re.fullmatch(r'[^@,;<>\s]+@[^@,;<>\s]+', email)
            or not frappe.utils.validate_email_address(email)):
        frappe.throw('Indica un solo indirizzo email valido.')
    if frappe.conf.get('cc_synthetic_dev') == 1:
        domain = 'presentation.example.invalid' if presentation else 'example.invalid'
        actual = email.rsplit('@', 1)[1]
        unchanged = email == (previous or '').strip().lower() and actual in ('example.invalid', 'presentation.example.invalid')
        if actual != domain and not unchanged:
            frappe.throw(f'Usa un indirizzo di prova del dominio {domain}.')


def _atomic_provision(function):
    """Rollback Frappe 16 savepoint callbacks as well as database writes."""
    from functools import wraps
    secured = atomic(function)
    @wraps(function)
    def wrapped(*args, **kwargs):
        hooks = [getattr(frappe.db, name) for name in ('before_commit', 'after_commit', 'before_rollback', 'after_rollback')]
        counts = [len(hook._functions) for hook in hooks]
        try:
            return secured(*args, **kwargs)
        except Exception:
            for hook, count in zip(hooks, counts):
                while len(hook._functions) > count:
                    hook._functions.pop()
            raise
    return wrapped


def _patient(center, doc, allow_historical=False):
    require_center(center)
    active=bool(frappe.db.exists('CC Patient Assignment', {'patient': doc.name, 'center': center, 'active': 1}))
    if not active and not (allow_historical and is_manager()):
        frappe.throw('Paziente non disponibile per questo centro', frappe.PermissionError)
    if not is_manager() and (doc.name, center) not in patient_contexts():
        frappe.throw('Paziente non disponibile per questo centro', frappe.PermissionError)
    return active


def _practitioner(center, doc):
    require_center(center)
    require_operational_center(center)
    if doc.get('cc_profile_center') != center and (not doc.user_id or not frappe.db.exists('CC Center Membership', {'user': doc.user_id, 'center': center, 'active': 1})):
        frappe.throw('Professionista non disponibile per questo centro', frappe.PermissionError)
    if not is_manager() and (doc.name != practitioner_for() or 'CC Professional' not in roles()):
        frappe.throw('Professionista non disponibile per questo centro', frappe.PermissionError)


@frappe.whitelist(methods=['GET'])
def patients(center, limit=50, offset=0, search=''):
    limit, offset = page(limit, offset)
    if center == '*':
        from centrochange_core.security.guards import operational_centers
        selected_centers = [row.name for row in operational_centers()]
        for site in selected_centers:
            require_center(site)
    else:
        require_center(center)
        selected_centers = [center]
    search = bounded(search, 'Ricerca', 100, required=False)
    filters = {}
    if not is_manager():
        allowed = sorted({patient for patient, assigned_center in patient_contexts() if assigned_center in selected_centers})
        filters['name'] = ['in', allowed or ['']]
    options = {}
    if search:
        needle = '%' + search.replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_') + '%'
        options['or_filters'] = {field: ['like', needle] for field in ('patient_name', 'first_name', 'last_name', 'email', 'name')}
    # Secretariat/Professional have document-scoped hooks, not a broad native list grant.
    lookup = frappe.get_list if is_manager() else frappe.get_all
    rows = lookup('Patient', filters=filters,
                  fields=['name', 'patient_name', 'first_name', 'last_name', 'email', 'modified'],
                  order_by='patient_name,name', start=offset, page_length=limit + 1, **options)
    row_names = [row.name if hasattr(row, 'name') else row['name'] for row in rows[:limit]]
    patient_centers = {}
    if center == '*':
        assign_rows = frappe.get_all('CC Patient Assignment',
            filters={'center': ['in', selected_centers or ['']], 'active': 1, 'patient': ['in', row_names or ['']]},
            fields=['patient', 'center'])
        for a in assign_rows:
            p_id = a.get('patient') if isinstance(a, dict) else getattr(a, 'patient', None)
            c_id = a.get('center') if isinstance(a, dict) else getattr(a, 'center', None)
            if p_id and c_id:
                patient_centers.setdefault(p_id, [])
                if c_id not in patient_centers[p_id]:
                    patient_centers[p_id].append(c_id)
        active = set(patient_centers)
    else:
        active = set(frappe.get_all('CC Patient Assignment',
            filters={'center': center, 'active': 1, 'patient': ['in', row_names or ['']]},
            pluck='patient'))
        for p_id in active:
            patient_centers[p_id] = [center]
    default_center = selected_centers[0] if selected_centers else ''
    return {'rows': [{**(row if isinstance(row, dict) else vars(row)),
                      'active_assignment': (row.name if hasattr(row, 'name') else row['name']) in active,
                      'centers': patient_centers.get(row.name if hasattr(row, 'name') else row['name'], []),
                      'primary_center': (patient_centers.get(row.name if hasattr(row, 'name') else row['name']) or [default_center])[0]}
                     for row in rows[:limit]],
            'has_more': len(rows) > limit}


@frappe.whitelist(methods=['GET'])
def patient_detail(center, name):
    doc = frappe.get_doc('Patient', bounded(name, 'Paziente'))
    doc.check_permission('read')
    active=_patient(center, doc, allow_historical=True)
    fiscal = {}
    if is_manager():
        customer = doc.get('customer')
        fiscal = {'demo_billing': frappe.conf.get('cc_synthetic_dev') == 1, 'fiscal_customer': customer, 'fiscal_payer_external': bool(doc.get('cc_external_payer')),
                  'fiscal_customer_label': frappe.db.get_value('Customer',customer,'customer_name') if customer else None}
        if active and customer:
            from centrochange_core.finance import billing_data
            fiscal['billing'] = billing_data.status(frappe.get_doc('Customer', customer))
    return {**{field: doc.get(field) for field in ('name', 'patient_name', 'first_name', 'last_name', 'email', 'mobile', 'phone', 'modified',
                        'cc_address_street', 'cc_address_house_number', 'cc_address_postal_code', 'cc_address_city', 'cc_address_province')},
            **({'cc_ts_preference': doc.get('cc_ts_preference')} if is_manager() else {}), **fiscal,
            'active_assignment':active}



@frappe.whitelist(methods=['GET'])
def fiscal_payers(center, search=''):
    """Fiscal payer lookup restricted to exact current-center relationships."""
    manager(center)
    needle=bounded(search,'Ricerca intestatario',100,required=False).casefold()
    # Match before limiting. Use literal substring search, including % and _.
    rows=frappe.db.sql("""
        select c.name, c.customer_name, coalesce(nullif(c.fiscal_code,''),c.tax_id) as tax_id from tabCustomer c
        where c.disabled=0 and (exists (select 1 from tabPatient p join `tabCC Patient Assignment` a on a.patient=p.name
                       where a.center=%s and p.customer=c.name)
               or exists (select 1 from `tabCC Economic Source Link` e where e.center=%s and e.customer=c.name))
          and (locate(%s, c.customer_name) or locate(%s, c.name) or locate(%s, coalesce(nullif(c.fiscal_code,''),c.tax_id)))
        order by c.customer_name, c.name limit 50
    """, (center, center, needle, needle, needle), as_dict=True)
    result=[{'name':row.name,'label':row.customer_name or '',
             'tax_hint':('••••'+str(row.tax_id)[-4:]) if row.tax_id else ''} for row in rows]
    return result


def _payer_history_locked(patient):
    """The payer is shared across centers. Only one verified free intake is exempt."""
    if any(frappe.db.get_value(dt, {'patient':patient}, 'name', for_update=True)
           for dt in ('CC Economic Source Link', 'Sales Invoice', 'CC Operational Receipt', 'CC Patient Package')):
        return True
    visits = frappe.db.get_values('Patient Appointment', {'patient':patient},
        ['name','appointment_type','cc_price_snapshot','cc_service_item','cc_package','cc_paid','paid_amount'],
        as_dict=True, for_update=True, limit=2)
    if not visits:
        return False
    visit = visits[0]
    if (len(visits) != 1 or visit.cc_price_snapshot != 0 or not visit.cc_service_item
            or visit.cc_package or visit.cc_paid or visit.paid_amount or not visit.appointment_type):
        return True
    if not frappe.db.get_value('Appointment Type', visit.appointment_type, 'cc_first_meeting', for_update=True):
        return True
    # Closing a free intake creates an unpaid settlement. Any earlier payment still counts.
    return bool(frappe.db.get_value('CC Settlement', {'appointment':visit.name,'paid':1}, 'name', for_update=True))


@frappe.whitelist(methods=['POST'])
@retry_deadlock_once
def patient_fiscal_payer_save(center,name,payer_mode,expected_version,request_key,reason,
                             payer_customer=None,payer_first_name=None,payer_last_name=None,payer_tax_id=None):
    from hashlib import sha256
    import json
    from centrochange_core.security.audit import append,serialize,internal_write
    from centrochange_core.security.lifecycle import lock
    from centrochange_core.finance.guards import require_company
    from centrochange_core.operations.workspace import _fiscal_customer_create,_fiscal_existing_in_center

    def apply():
        lock()
        manager(center)
        require_company(center)
        if not frappe.db.get_value('CC Patient Assignment',
                {'patient': bounded(name, 'Paziente'), 'center': center, 'active': 1}, 'name', for_update=True):
            frappe.throw('Paziente non disponibile per questo centro', frappe.PermissionError)
        bounded(request_key, 'Chiave richiesta', 160)
        mode=bounded(payer_mode,'Tipo intestatario',20)
        if mode not in ('self','existing','new'):
            frappe.throw('Intestatario fiscale non valido.')
        selected=bounded(payer_customer,'Intestatario',140,required=False)
        first=bounded(payer_first_name,'Nome intestatario',140,required=False)
        last=bounded(payer_last_name,'Cognome intestatario',140,required=False)
        tax_id=bounded(payer_tax_id,'Identificativo fiscale',50,required=False)
        if tax_id and frappe.conf.get('cc_synthetic_dev') == 1:
            frappe.throw('Nella demo il sistema genera i dati fiscali. Lascia vuoto il codice fiscale.')
        if mode=='existing' and (not selected or first or last or tax_id):
            frappe.throw('Seleziona un intestatario già registrato.')
        if mode=='new' and (selected or not first or not last or (not tax_id and frappe.conf.get('cc_synthetic_dev') != 1)):
            frappe.throw('Compila i dati del nuovo intestatario fiscale.')
        if mode=='self' and (selected or first or last or tax_id):
            frappe.throw('Il paziente stesso non richiede altri dati.')
        reason_text=bounded(reason,'Motivo',500)
        digest=sha256(serialize([frappe.session.user,center,name,request_key]).encode()).hexdigest()
        fingerprint=sha256(serialize([center,name,mode,selected,first,last,tax_id,expected_version]).encode()).hexdigest()
        events=frappe.db.get_values('CC Audit Event',{'event_type':['in',['PATIENT_FISCAL_PAYER_CHANGED','PATIENT_FISCAL_PAYER_CONFIRMED']],'actor':frappe.session.user,
                 'reference_name':name,'before_state':['like','%'+digest+'%']},
                 fieldname=['before_state','after_state','reason'],as_dict=True,for_update=True)
        for event in events:
            previous=json.loads(event.before_state)
            if previous.get('request_key_hash')==digest:
                if previous.get('fingerprint')!=fingerprint or event.reason != reason_text:
                    frappe.throw('Chiave richiesta già utilizzata con dati diversi.')
                doc=frappe.get_doc('Patient',name)
                _patient(center,doc)
                return {'name':name,'modified':str(doc.modified),'replay':True}
        require_operational_center(center)
        doc=frappe.get_doc('Patient',bounded(name,'Paziente'),for_update=True)
        doc.check_permission('write')
        _patient(center,doc)
        if not expected_version or str(doc.modified)!=str(expected_version):
            frappe.throw('La scheda è stata modificata: ricaricala.')
        if _payer_history_locked(doc.name):
            frappe.throw('Puoi cambiare intestatario solo prima delle sedute a pagamento e senza documenti economici. È ammesso solo il primo colloquio gratuito.')
        before=doc.get('customer')
        if mode=='existing':
            next_customer=_fiscal_existing_in_center(center,selected)
        elif mode=='new':
            next_customer=_fiscal_customer_create(first+' '+last,tax_id)
        else:
            next_customer = _fiscal_customer_create(doc.patient_name) if doc.get('cc_external_payer') or not before else before
        changed = next_customer != before or bool(doc.get('cc_external_payer')) != (mode != 'self')
        if changed:
            with internal_write('cc_finance_mapping_write'):
                # Marley marks Customer set_only_once. Change
                # only the guarded mapping after the locked history check above.
                doc.db_set({'customer': next_customer, 'cc_external_payer': int(mode != 'self'),
                            'cc_fiscal_mapping_confirmed': 1})
                doc.reload()
        append('PATIENT_FISCAL_PAYER_CHANGED' if changed else 'PATIENT_FISCAL_PAYER_CONFIRMED','Patient',doc.name,
               {'request_key_hash':digest,'fingerprint':fingerprint,'customer_hash':sha256(str(before).encode()).hexdigest()},
               {'customer_hash':sha256(str(next_customer).encode()).hexdigest(),'external':mode!='self'},reason_text)
        return {'name':doc.name,'modified':str(doc.modified),'replay':False}
    return _atomic_provision(apply)()


@frappe.whitelist(methods=['POST'])
@retry_deadlock_once
def patient_billing_complete(center, name, expected_customer, version, request_key,
                             code='', street='', city='', cap='', province='', shared=0):
    """Only add missing data to the current payer of an active patient."""
    import json
    from hashlib import sha256
    from centrochange_core.finance import billing_data
    from centrochange_core.finance.guards import require_company
    from centrochange_core.security.audit import append, serialize
    from centrochange_core.security.lifecycle import lock

    def apply():
        lock()
        manager(center)
        require_operational_center(center)
        require_company(center)
        patient = frappe.get_doc('Patient', bounded(name, 'Paziente'), for_update=True)
        patient.check_permission('write')
        if not frappe.db.get_value('CC Patient Assignment',
                {'patient':patient.name,'center':center,'active':1}, 'name', for_update=True):
            frappe.throw('Paziente non disponibile per questo centro', frappe.PermissionError)
        if not patient.customer or patient.customer != expected_customer:
            frappe.throw('Intestatario cambiato. Ricarica la scheda prima di continuare.')
        customer = frappe.get_doc('Customer', patient.customer, for_update=True)
        missing = billing_data.status(customer)
        if not missing:
            frappe.throw('Verifica che l’intestatario sia una persona attiva.')
        key = sha256(bounded(request_key, 'Chiave richiesta', 160).encode()).hexdigest()
        fingerprint = sha256(serialize([center, patient.name, customer.name, version, code, street,
                                        city, cap, province, shared]).encode()).hexdigest()
        event = 'PATIENT_BILLING_DATA_ADDED'
        previous = frappe.db.get_value('CC Audit Event', {'event_type':event, 'actor':frappe.session.user,
            'reference_name':patient.name, 'before_state':['like','%'+key+'%']}, 'before_state', for_update=True)
        if previous:
            if json.loads(previous).get('fingerprint') != fingerprint:
                frappe.throw('Richiesta già usata con dati diversi.')
            return {'name':patient.name,'replay':True}
        if version != missing['version']:
            frappe.throw('Dati cambiati. Ricarica la scheda prima di continuare.')
        if missing['shared'] and str(shared) != '1':
            frappe.throw('Conferma i dati per l’intestatario condiviso.')
        billing_data.complete(customer, missing, code, street, city, cap, province)
        append(event,'Patient',patient.name,{'request_key_hash':key,'fingerprint':fingerprint},
               {'center':center,'code_added':missing['code'],'address_added':missing['address'],
                'shared':missing['shared']},'Completamento dati per la fattura')
        return {'name':patient.name,'replay':False}
    return _atomic_provision(apply)()


@frappe.whitelist(methods=['POST'])
def patient_save(center, name, first_name, last_name, email, expected_version, request_key, reason, mobile=None, phone=None, ts_preference=None, **extra):
    deny_extra(extra)
    email = bounded(email, 'Email', 140, required=False).lower() if email is not None else None
    presentation = False
    if frappe.conf.get('cc_synthetic_dev') == 1:
        from centrochange_core.operations.workspace import presentation_intake_enabled
        presentation = presentation_intake_enabled()
    if presentation and (mobile or phone):
        frappe.throw('La presentazione non prevede numeri di telefono.')
    if ts_preference is not None and ts_preference not in ('', 'No Opposition', 'Opposed'):
        frappe.throw('Preferenza TS non valida')
    values = {'first_name': bounded(first_name, 'Nome'), 'last_name': bounded(last_name, 'Cognome', required=False) if last_name is not None else None, 'email': email,
              **({'mobile': bounded(mobile, 'Cellulare', 140, required=False)} if mobile is not None else {}),
              **({'phone': bounded(phone, 'Telefono', 140, required=False)} if phone is not None else {}),
              **({'cc_ts_preference': ts_preference} if ts_preference is not None else {})}
    def validate_changes(doc):
        _patient(center, doc)
        validate_patient_email(email, presentation, doc.get('email'))

    def audit_preference(doc):
        previous = doc.get_doc_before_save()
        old = (previous.get('cc_ts_preference') or '') if previous else ''
        new = doc.get('cc_ts_preference') or ''
        if ts_preference is not None and old != new:
            from centrochange_core.security.audit import append
            append('PATIENT_TS_PREFERENCE_CHANGED', 'Patient', doc.name, {'preference': old}, {'preference': new}, reason)
    if ts_preference is None:
        return mutate('patient', center, 'Patient', name, values, tuple(values), expected_version, request_key, reason, validate_changes)
    from centrochange_core.security.audit import internal_write
    def validate_preference_write(doc):
        validate_changes(doc)
        # mutate() has already checked manager, center and native document write
        # permission. The scoped whitelist is the only path allowed to update
        # this permlevel-1 field; native APIs must not expose it to other roles.
        doc.flags.ignore_permissions = True
    with internal_write('cc_ts_preference_write'):
        return mutate('patient', center, 'Patient', name, values, tuple(values), expected_version, request_key, reason,
                      validate_preference_write, after_save=audit_preference)


@frappe.whitelist(methods=['GET'])
def patient_ts_history(center, name):
    manager(center)
    doc = frappe.get_doc('Patient', bounded(name, 'Paziente'))
    doc.check_permission('read')
    _patient(center, doc, allow_historical=True)
    events = frappe.get_all('CC Audit Event', filters={'event_type':'PATIENT_TS_PREFERENCE_CHANGED', 'reference_doctype':'Patient', 'reference_name':doc.name},
        fields=['actor', 'event_time', 'before_state', 'after_state'], order_by='event_time desc, name desc', limit_page_length=100)
    return [{'actor': row.actor, 'event_time': row.event_time,
             'before': frappe.parse_json(row.before_state or '{}').get('preference', ''),
             'after': frappe.parse_json(row.after_state or '{}').get('preference', '')} for row in events]


@frappe.whitelist(methods=['GET'])
def patient_creation_options(center):
    manager(center)
    from centrochange_core.operations.workspace import presentation_intake_enabled
    return {'genders': frappe.get_all('Gender', pluck='name', order_by='name'),
            'presentation_intake': bool(presentation_intake_enabled()),
            'operational_intake': frappe.conf.get('cc_synthetic_dev') == 0 and bool(frappe.conf.get('cc_operational_company'))}



@frappe.whitelist(methods=['GET'])
def practitioners(center, limit=50, offset=0, search=''):
    limit, offset = page(limit, offset)
    from centrochange_core.security.guards import practitioner_names_for_center
    if center == '*':
        from centrochange_core.security.guards import operational_centers
        selected_centers = [row.name for row in operational_centers()]
        for site in selected_centers:
            require_center(site)
            require_operational_center(site)
    else:
        require_center(center)
        require_operational_center(center)
        selected_centers = [center]
    search = bounded(search, 'Ricerca', 100, required=False)
    prac_centers = {}
    for site in selected_centers:
        site_names = practitioner_names_for_center(site)
        # Director practitioner links exist for booking and calendar filtering,
        # but director accounts belong to the administrative interface only.
        routes = frappe.get_all('CC Public Booking Route',
            filters={'center': site, 'route': ['in', ['Marco', 'Francesca']]}, pluck='practitioner')
        director_names = {name for name in routes if name in site_names and
            (user := frappe.db.get_value('Healthcare Practitioner', name, 'user_id')) and
            (user == 'Administrator' or 'CC Manager' in roles(user))}
        for name in site_names:
            if name not in director_names:
                prac_centers.setdefault(name, [])
                if site not in prac_centers[name]:
                    prac_centers[name].append(site)
    names = list(prac_centers)
    filters = {'name': ['in', names or ['']]}
    if not is_manager():
        own = practitioner_for()
        filters['name'] = ['in', [own] if own in names else ['']]
    options = {}
    if search:
        # Use the exact UAT-owned manifest for display aliases, but always apply the
        # membership / self-only / DocType predicates from this authorized query.
        # Never alter the native Healthcare Practitioner name or search the bootstrap.
        # The offline guarded API harness deliberately stubs a minimal Frappe
        # module. Missing optional UAT display aliases must safely degrade to
        # canonical search, never to unrestricted practitioner results.
        try:
            from centrochange_core.uat.display import _manifest
            manifest = _manifest()
        except ImportError:
            manifest = None
        alias_names = []
        if manifest:
            for index, name in enumerate(manifest['fixture']['practitioners'], 1):
                if search.casefold() in f'Professionista {index}'.casefold():
                    alias_names.append(name)
        needle = '%' + search.replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_') + '%'
        or_filters = {field: ['like', needle] for field in ('practitioner_name', 'first_name', 'last_name', 'name')}
        if alias_names:
            or_filters['name'] = ['in', alias_names]
        options = {'or_filters': or_filters}
    rows = frappe.get_list('Healthcare Practitioner', filters=filters, **options,
                           fields=['name', 'practitioner_name', 'first_name', 'last_name', 'user_id', 'status', 'modified'],
                           order_by='practitioner_name,name', start=offset, page_length=limit + 1)
    default_center = selected_centers[0] if selected_centers else ''
    enriched = []
    for row in rows[:limit]:
        r_name = row['name'] if isinstance(row, dict) else getattr(row, 'name', None)
        c_list = prac_centers.get(r_name, [default_center] if default_center else [])
        primary = c_list[0] if c_list else default_center
        if isinstance(row, dict):
            row['centers'] = c_list
            row['primary_center'] = primary
        else:
            setattr(row, 'centers', c_list)
            setattr(row, 'primary_center', primary)
        enriched.append(row)
    return {'rows': enriched, 'has_more': len(rows) > limit}


@frappe.whitelist(methods=['POST'])
@_atomic_provision
def practitioner_create(center, first_name, last_name, email, request_key, reason, user=None, account_mode='new', mobile_phone=None, residence_phone=None, office_phone=None,
                        middle_name=None, practitioner_type=None, hospital=None, gender=None, department=None, designation=None, **extra):
    deny_extra(extra)
    from hashlib import sha256
    from centrochange_core.security.audit import internal_write
    require_operational_center(center)
    first_name = bounded(first_name, 'Nome')
    last_name = bounded(last_name, 'Cognome')
    email = bounded(email, 'Email', 140).lower()
    if email and not frappe.utils.validate_email_address(email):
        frappe.throw('Email non valida')
    if account_mode not in ('existing', 'new'):
        frappe.throw('Modalità account non valida')
    if account_mode == 'new' and int(frappe.get_system_settings('reset_password_link_expiry_duration') or 0) <= 0:
        frappe.throw('Configura una scadenza positiva per il link di primo accesso.')
    user = email if account_mode == 'new' else bounded(user, 'Account personale')
    if practitioner_type not in (None, '', 'Internal', 'External'):
        frappe.throw('Tipo professionista non valido')
    for value, doctype in ((gender, 'Gender'), (department, 'Medical Department'), (designation, 'Designation')):
        if value and not frappe.db.exists(doctype, bounded(value, 'Riferimento', 140)):
            frappe.throw('Riferimento professionale non valido')
    values = {'first_name':first_name, 'last_name':last_name, 'status':'Active', 'cc_profile_center':center, 'user_id':user,
              'mobile_phone':bounded(mobile_phone, 'Cellulare', 140, required=False),
              'residence_phone':bounded(residence_phone, 'Telefono', 140, required=False),
              'office_phone':bounded(office_phone, 'Telefono ufficio', 140, required=False),
              'middle_name':bounded(middle_name, 'Secondo nome', 140, required=False),
              'practitioner_type':practitioner_type or '', 'hospital':bounded(hospital, 'Struttura', 140, required=False),
              'gender':gender or None, 'department':department or None, 'designation':designation or None}
    # Contact data participates in the creation fingerprint without becoming a
    # synthetic field on Healthcare Practitioner.
    def after_insert(doc):
        if email:
            # Frappe may already have made the personal User's Contact. Reuse
            # only that exact, otherwise unlinked contact; never merge contacts.
            matches = frappe.get_all('Contact Email', filters={'email_id': email}, pluck='parent')
            if len(matches) == 1:
                contact = frappe.get_doc('Contact', matches[0], for_update=True)
                if contact.user == user and not contact.links:
                    contact.append('links', {'link_doctype':'Healthcare Practitioner', 'link_name':doc.name})
                    # The unlinked native User contact is not yet visible to
                    # the manager. The already-authorized scoped creation is
                    # the only path to attach this exact personal contact.
                    contact.save(ignore_permissions=True)
                    doc.practitioner_primary_contact = contact.name
                    doc.email_id = contact.email_id or ''
                    doc.save()
                    from centrochange_core.security.audit import append
                    append('PRACTITIONER_CONTACT_UPDATED', doc.doctype, doc.name,
                           {'email_hash':None}, {'email_hash':sha256(email.encode()).hexdigest()}, reason)
                    return
            if account_mode == 'new' and not matches:
                contact = frappe.get_doc({'doctype':'Contact', 'first_name':first_name, 'last_name':last_name, 'user':user,
                    'email_ids':[{'email_id':email, 'is_primary':1}],
                    'links':[{'link_doctype':'Healthcare Practitioner', 'link_name':doc.name}]})
                contact.check_permission('create')
                contact.insert()
                doc.practitioner_primary_contact = contact.name
                doc.email_id = contact.email_id or ''
                doc.save()
                from centrochange_core.security.audit import append
                append('PRACTITIONER_CONTACT_UPDATED', doc.doctype, doc.name,
                       {'email_hash':None}, {'email_hash':sha256(email.encode()).hexdigest()}, reason)
                return
            contact_key = sha256(('practitioner-contact:' + request_key).encode()).hexdigest()
            practitioner_save(center, doc.name, first_name, last_name, str(doc.modified), contact_key, reason, email=email, contact_version='')
            doc.reload()
    # Generic create's request fingerprint must cover the contact email too.
    def validate_account(_data):
        from centrochange_core.security.guards import enabled, personal_professional
        if account_mode == 'new':
            if frappe.db.exists('User', user):
                frappe.throw('Esiste già un account con questa email: selezionalo se autorizzato.')
            return
        if (user in ('Administrator', 'Guest') or not enabled(user) or not personal_professional(user)
                or not frappe.db.exists('CC Center Membership', {'user':user, 'center':center, 'active':1})
                or frappe.db.exists('Healthcare Practitioner', {'user_id':user})
                or (frappe.db.get_value('User', user, 'email') or '').strip().lower() != email):
            frappe.throw('Serve un account personale attivo e disponibile, autorizzato per il centro.', frappe.PermissionError)
    def prepare(doc):
        if account_mode == 'new':
            from centrochange_core.security.lifecycle import set_membership
            from centrochange_core.security.audit import append
            with internal_write('cc_user_roles_write'):
                frappe.get_doc({'doctype':'User', 'email':user, 'first_name':first_name, 'last_name':last_name,
                    'enabled':1, 'send_welcome_email':0, 'roles':[{'role':'CC Professional'}]}).insert(ignore_permissions=True)
            set_membership(user, center, 1, reason)
            append('PRACTITIONER_ACCOUNT_PREPARED', 'User', user, None, {'enabled':1, 'center':center}, reason)
        doc.flags.ignore_permissions = True
    with internal_write('cc_practitioner_center_write'):
        result = create('practitioner-create', center, 'Healthcare Practitioner', values, tuple(values), request_key, reason,
                      validate=validate_account, after_insert=after_insert, replay_guard=lambda doc: _practitioner(center, doc),
                      prepare_insert=prepare, fingerprint_extra={'email':email, 'account_mode':account_mode})
        if account_mode == 'new' and not result['replay']:
            # The bearer link is returned once only, never persisted in audit or
            # emitted in logs. A retry can use Frappe's standard password reset.
            from urllib.parse import urlsplit
            reset = urlsplit(frappe.get_doc('User', user)._reset_password(send_email=False))
            if reset.path != '/update-password' or not reset.query.startswith('key='):
                frappe.throw('Impossibile preparare il primo accesso in sicurezza.')
            result['first_access_url'] = '/cc-first-access#' + reset.query
            from centrochange_core.operations import mail_events
            mail_events.access('activate', user, result['name'])
            if getattr(frappe.local, 'request', None):
                frappe.local.response_headers['Cache-Control'] = 'private, no-store, no-cache, max-age=0'
        return result


@frappe.whitelist(methods=['GET'])
def practitioner_detail(center, name):
    doc = frappe.get_doc('Healthcare Practitioner', bounded(name, 'Professionista'))
    doc.check_permission('read')
    _practitioner(center, doc)
    result = {field: doc.get(field) for field in ('name', 'practitioner_name', 'first_name', 'middle_name', 'last_name', 'user_id', 'status', 'gender', 'mobile_phone', 'residence_phone', 'office_phone', 'practitioner_type', 'hospital', 'department', 'designation', 'email_id', 'modified')}
    result['contact_modified'] = str(frappe.db.get_value('Contact', doc.get('practitioner_primary_contact'), 'modified') or '') if doc.get('practitioner_primary_contact') else ''
    result['account_enabled'] = bool(frappe.db.get_value('User', doc.user_id, 'enabled')) if doc.user_id else False
    result['login_email'] = frappe.db.get_value('User', doc.user_id, 'email') if doc.user_id else None
    return result


@frappe.whitelist(methods=['POST'])
@retry_deadlock_once
@_atomic_provision
def practitioner_regenerate_access(center, name, expected_version, request_key, reason):
    """Rotate a personal first-access key; the bearer is returned only once."""
    from hashlib import sha256
    from urllib.parse import urlsplit
    from centrochange_core.security.audit import append, serialize
    from centrochange_core.security.guards import enabled, personal_professional, practitioner_in_center
    from centrochange_core.security.lifecycle import lock
    from centrochange_core.scoped_api import replay_key
    manager(center)
    require_operational_center(center)
    lock()
    doc = frappe.get_doc('Healthcare Practitioner', bounded(name, 'Professionista'), for_update=True)
    doc.check_permission('write')
    _practitioner(center, doc)
    user = doc.user_id
    if not user or doc.status != 'Active' or not enabled(user) or not personal_professional(user) or not practitioner_in_center(doc, center):
        frappe.throw('Serve un account personale attivo e autorizzato per il centro.', frappe.PermissionError)
    if int(frappe.get_system_settings('reset_password_link_expiry_duration') or 0) <= 0:
        frappe.throw('Configura una scadenza positiva per il link di primo accesso.')
    reason = bounded(reason, 'Motivo', 500)
    key = replay_key('practitioner-first-access', request_key)
    fingerprint = sha256(serialize([center, doc.name, user, expected_version]).encode()).hexdigest()
    events = frappe.get_all('CC Audit Event', filters={'event_type':'PRACTITIONER_ACCESS_LINK_ROTATED', 'actor':frappe.session.user, 'before_state':['like','%' + key + '%']}, fields=['actor','before_state'], limit_page_length=0)
    for event in events:
        data = frappe.parse_json(event.before_state or '{}')
        if event.actor == frappe.session.user and data.get('request_key_hash') == key:
            if data.get('fingerprint') != fingerprint:
                frappe.throw('Chiave richiesta già usata con dati diversi.')
            return {'name':doc.name, 'replay':True}
    if not expected_version or str(doc.modified) != str(expected_version):
        frappe.throw('Scheda modificata da un altro utente. Ricarica e riprova.')
    latest = frappe.get_all('CC Audit Event', filters={'event_type':'PRACTITIONER_ACCESS_LINK_ROTATED', 'reference_doctype':'Healthcare Practitioner', 'reference_name':doc.name}, fields=['event_time'], order_by='event_time desc', limit_page_length=1)
    if latest and frappe.utils.get_datetime(latest[0].event_time) > frappe.utils.add_to_date(frappe.utils.now_datetime(), seconds=-60):
        frappe.throw('Attendi un minuto prima di rigenerare un altro link per questo professionista.')
    reset = urlsplit(frappe.get_doc('User', user, for_update=True)._reset_password(send_email=False))
    if reset.path != '/update-password' or not reset.query.startswith('key='):
        frappe.throw('Impossibile preparare il primo accesso in sicurezza.')
    event = append('PRACTITIONER_ACCESS_LINK_ROTATED', doc.doctype, doc.name,
           {'request_key_hash':key, 'fingerprint':fingerprint}, {'center':center}, reason)
    from centrochange_core.operations import mail_events
    mail_events.access('reset', user, event)
    if getattr(frappe.local, 'request', None):
        frappe.local.response_headers['Cache-Control'] = 'private, no-store, no-cache, max-age=0'
    return {'name':doc.name, 'replay':False, 'first_access_url':'/cc-first-access#' + reset.query}


@frappe.whitelist(methods=['POST'])
@retry_deadlock_once
@_atomic_provision
def practitioner_change_login_email(center, name, email, expected_version, request_key, reason):
    """Rename the native User, including Frappe links and credentials, under one transaction."""
    from hashlib import sha256
    from centrochange_core.security.audit import append, serialize
    from centrochange_core.security.guards import enabled, personal_professional, practitioner_in_center
    from centrochange_core.security.lifecycle import lock, reconcile_user
    from centrochange_core.scoped_api import replay_key
    manager(center)
    require_operational_center(center)
    lock()
    doc = frappe.get_doc('Healthcare Practitioner', bounded(name, 'Professionista'), for_update=True)
    doc.check_permission('write')
    _practitioner(center, doc)
    new_email = bounded(email, 'Email di accesso', 140).lower()
    if not frappe.utils.validate_email_address(new_email):
        frappe.throw('Email di accesso non valida.')
    reason = bounded(reason, 'Motivo', 500)
    digest = replay_key('practitioner-login-email', request_key)
    fingerprint = sha256(serialize([center, doc.name, new_email, expected_version]).encode()).hexdigest()
    events = frappe.get_all('CC Audit Event', filters={'event_type':'PRACTITIONER_LOGIN_EMAIL_CHANGED', 'actor':frappe.session.user, 'before_state':['like','%' + digest + '%']}, fields=['before_state'], limit_page_length=0)
    for event in events:
        previous = frappe.parse_json(event.before_state or '{}')
        if previous.get('request_key_hash') == digest:
            if previous.get('fingerprint') != fingerprint:
                frappe.throw('Chiave richiesta già usata con dati diversi.')
            return {'name':doc.name, 'login_email':new_email, 'replay':True}
    if not expected_version or str(doc.modified) != str(expected_version):
        frappe.throw('Scheda modificata da un altro utente. Ricarica e riprova.')
    old = doc.user_id
    if not old or old in ('Administrator', 'Guest') or doc.status != 'Active' or not enabled(old) or not personal_professional(old) or not practitioner_in_center(doc, center):
        frappe.throw('Serve un account personale attivo e autorizzato per il centro.', frappe.PermissionError)
    if old.lower() == new_email:
        frappe.throw('La nuova email di accesso coincide con quella attuale.')
    if frappe.db.exists('User', new_email):
        frappe.throw('Esiste già un account con questa email.')
    other_contacts = frappe.get_all('Contact Email', filters={'email_id':new_email}, pluck='parent')
    if any(contact != doc.practitioner_primary_contact for contact in other_contacts):
        frappe.throw('Questa email appartiene già a un altro contatto.')
    frappe.get_doc('User', old, for_update=True)
    # User.after_rename performs a nested native rename of the user's private
    # Notification Settings without forwarding ignore_permissions. Grant only
    # this manager a transaction-local share, then remove it before commit.
    temporary_share = None
    preserved_share = None
    if frappe.db.exists('Notification Settings', old) and not frappe.has_permission('Notification Settings', 'write', doc=old):
        existing_share = frappe.db.get_value('DocShare', {'user':frappe.session.user, 'share_doctype':'Notification Settings', 'share_name':old}, 'name', for_update=True)
        share = frappe.get_doc('DocShare', existing_share, for_update=True) if existing_share else frappe.get_doc({'doctype':'DocShare', 'user':frappe.session.user,
            'share_doctype':'Notification Settings', 'share_name':old})
        if existing_share:
            preserved_share = {field:share.get(field) for field in ('read','write','submit','share')}
        share.read = 1
        share.write = 1
        share.flags.ignore_share_permission = True
        temporary_share = (share.save(ignore_permissions=True) if existing_share else share.insert(ignore_permissions=True)).name
    # Pinned Frappe 16 User.after_rename clears sessions through a helper that
    # otherwise commits mid-rename. Frappe itself uses this transaction guard
    # for document hooks. Cache invalidation is conservative if rollback occurs.
    frappe.db._disable_transaction_control += 1
    try:
        from frappe.model.rename_doc import rename_doc
        rename_doc('User', old, new_email, force=True, merge=False, ignore_permissions=True,
                   show_alert=False, rebuild_search=False)
    finally:
        frappe.db._disable_transaction_control -= 1
    if temporary_share:
        if preserved_share is None:
            frappe.delete_doc('DocShare', temporary_share, ignore_permissions=True, flags={'ignore_share_permission':True})
        else:
            share = frappe.get_doc('DocShare', temporary_share, for_update=True)
            share.flags.ignore_share_permission = True
            share.update(preserved_share)
            share.save(ignore_permissions=True)
    renamed = frappe.get_doc('User', new_email, for_update=True)
    renamed.reset_password_key = None
    renamed.save(ignore_permissions=True)
    reconcile_user(new_email)
    append('PRACTITIONER_LOGIN_EMAIL_CHANGED', doc.doctype, doc.name,
           {'request_key_hash':digest, 'fingerprint':fingerprint, 'login_email':old}, {'login_email':new_email, 'center':center}, reason)
    frappe.db.after_commit.add(lambda: (frappe.clear_cache(user=old), frappe.clear_cache(user=new_email)))
    return {'name':doc.name, 'login_email':new_email, 'replay':False}


@frappe.whitelist(methods=['POST'])
def practitioner_save(center, name, first_name, last_name, expected_version, request_key, reason,
                      middle_name=None, mobile_phone=None, residence_phone=None, office_phone=None,
                      practitioner_type=None, hospital=None, gender=None, department=None, designation=None, email=None, contact_version=None, **extra):
    deny_extra(extra)
    if email is not None:
        email = bounded(email, 'Email', 140, required=False).lower()
        if email and not frappe.utils.validate_email_address(email):
            frappe.throw('Email non valida')
    values = {'first_name': bounded(first_name, 'Nome'), 'last_name': bounded(last_name, 'Cognome', required=False) if last_name is not None else None}
    for field, label in (('middle_name','Secondo nome'), ('mobile_phone','Cellulare'), ('residence_phone','Telefono'), ('office_phone','Telefono ufficio'), ('hospital','Struttura')):
        value = locals()[field]
        if value is not None:
            values[field] = bounded(value, label, 140, required=False)
    for field, doctype, value in (('gender','Gender',gender), ('department','Medical Department',department), ('designation','Designation',designation)):
        if value is not None:
            value = bounded(value, 'Riferimento', 140, required=False)
            if value and not frappe.db.exists(doctype, value):
                frappe.throw('Riferimento professionale non valido')
            values[field] = value or None
    if practitioner_type is not None:
        if practitioner_type not in ('', 'Internal', 'External'):
            frappe.throw('Tipo professionista non valido')
        values['practitioner_type'] = practitioner_type
    def save_email(doc):
        if email is None:
            return
        from hashlib import sha256
        from centrochange_core.security.audit import append
        linked = frappe.get_all('Dynamic Link', filters={'parenttype':'Contact', 'link_doctype':'Healthcare Practitioner', 'link_name':doc.name}, pluck='parent')
        contact = frappe.get_doc('Contact', doc.practitioner_primary_contact, for_update=True) if doc.practitioner_primary_contact else None
        if contact and str(contact.modified) != str(contact_version or ''):
            frappe.throw('Il contatto è stato modificato da un altro utente. Ricarica la scheda e riprova.')
        if not contact and contact_version:
            frappe.throw('Il contatto è stato modificato da un altro utente. Ricarica la scheda e riprova.')
        old = (contact.email_id or '').strip().lower() if contact else ''
        if old == email:
            return
        if not contact and linked:
            frappe.throw('Esiste già un contatto collegato: verifica il contatto principale prima di modificarlo.')
        if contact:
            contact.check_permission('write')
            if {(row.link_doctype, row.link_name) for row in contact.links} != {('Healthcare Practitioner', doc.name)}:
                frappe.throw('Il contatto è condiviso: non è possibile modificarlo da questa scheda.')
        if email:
            matches = frappe.get_all('Contact Email', filters={'email_id':email}, pluck='parent')
            if any(parent != (contact.name if contact else None) for parent in matches):
                frappe.throw('Questa email è già presente in un altro contatto: verifica prima la possibile duplicazione.')
        if not contact:
            contact = frappe.get_doc({'doctype':'Contact', 'first_name':doc.first_name, 'last_name':doc.last_name,
                                      'links':[{'link_doctype':'Healthcare Practitioner','link_name':doc.name}]})
            contact.check_permission('create')
        # Keep all addresses as secondary where native Contact supports an
        # empty primary; a sole address must be removed or Frappe reselects it.
        if not email:
            if len(contact.email_ids) == 1:
                contact.email_ids = []
            else:
                for row in contact.email_ids:
                    row.is_primary = 0
        else:
            found = False
            for row in contact.email_ids:
                row.is_primary = int(row.email_id.lower() == email)
                found |= bool(row.is_primary)
            if not found:
                contact.append('email_ids', {'email_id':email, 'is_primary':1})
        contact.insert() if contact.is_new() else contact.save()
        doc.practitioner_primary_contact = contact.name
        doc.email_id = contact.email_id or ''
        doc.save()
        digest = lambda value: sha256(value.encode()).hexdigest()
        append('PRACTITIONER_CONTACT_UPDATED', doc.doctype, doc.name, {'email_hash':digest(old)}, {'email_hash':digest(email)}, reason)
    return mutate('practitioner', center, 'Healthcare Practitioner', name, values, tuple(values), expected_version, request_key, reason,
                  lambda doc: _practitioner(center, doc), after_save=save_email if email is not None else None,
                  fingerprint_extra={'email':email, 'contact_version':contact_version or ''} if email is not None else None)


@frappe.whitelist(methods=['GET'])
def practitioner_history(center, name):
    manager(center)
    doc = frappe.get_doc('Healthcare Practitioner', bounded(name, 'Professionista'))
    doc.check_permission('read')
    _practitioner(center, doc)
    events = frappe.get_all('CC Audit Event', filters={'event_type':['in', ['PREMIUM_MASTER_CREATED', 'PREMIUM_MASTER_UPDATED', 'PRACTITIONER_CONTACT_UPDATED', 'PRACTITIONER_STATE', 'PRINCIPAL_REPLACED', 'PRACTITIONER_ACCESS_LINK_ROTATED', 'PRACTITIONER_LOGIN_EMAIL_CHANGED']], 'reference_doctype':'Healthcare Practitioner', 'reference_name':doc.name},
        fields=['event_type','actor','event_time','before_state'], order_by='event_time desc, name desc', limit_page_length=100)
    event_fields = {'PREMIUM_MASTER_CREATED':['creazione'], 'PRACTITIONER_CONTACT_UPDATED':['email'], 'PRACTITIONER_STATE':['stato'], 'PRINCIPAL_REPLACED':['accesso'], 'PRACTITIONER_ACCESS_LINK_ROTATED':['accesso'], 'PRACTITIONER_LOGIN_EMAIL_CHANGED':['email di accesso']}
    return [{'actor':row.actor, 'event_time':row.event_time,
             'fields':event_fields.get(row.event_type, list(frappe.parse_json(row.before_state or '{}').get('before', {}).keys()))} for row in events]


@frappe.whitelist(methods=['POST'])
def practitioner_set_state(center, name, active, expected_version, reason):
    from centrochange_core.security.audit import atomic
    from centrochange_core.security.lifecycle import lock, set_practitioner_state
    @atomic
    def run():
        manager(center)
        lock()
        doc = frappe.get_doc('Healthcare Practitioner', bounded(name, 'Professionista'), for_update=True)
        doc.check_permission('write')
        _practitioner(center, doc)
        if not expected_version or str(doc.modified) != str(expected_version):
            frappe.throw('Scheda modificata da un altro utente. Ricarica e riprova.')
        return set_practitioner_state(doc.name, active, bounded(reason, 'Motivo', 500))
    return run()


@frappe.whitelist(methods=['GET'])
def practitioner_access_candidates(center, name=None):
    manager(center)
    if name:
        doc = frappe.get_doc('Healthcare Practitioner', bounded(name, 'Professionista'))
        doc.check_permission('read')
        _practitioner(center, doc)
    from centrochange_core.security.guards import enabled, personal_professional
    users = frappe.get_all('CC Center Membership', filters={'center':center, 'active':1}, pluck='user')
    return [{'name':user, 'label':frappe.db.get_value('User', user, 'full_name') or user} for user in users
            if user and user not in ('Administrator', 'Guest') and enabled(user) and personal_professional(user)
            and not frappe.db.exists('Healthcare Practitioner', {'user_id':user})]


@frappe.whitelist(methods=['POST'])
def practitioner_link_user(center, name, user, expected_version, reason, confirm_email=None):
    from centrochange_core.security.audit import atomic
    from centrochange_core.security.lifecycle import lock, replace_principal
    @atomic
    def run():
        manager(center)
        lock()
        doc = frappe.get_doc('Healthcare Practitioner', bounded(name, 'Professionista'), for_update=True)
        doc.check_permission('write')
        _practitioner(center, doc)
        if not expected_version or str(doc.modified) != str(expected_version):
            frappe.throw('Scheda modificata da un altro utente. Ricarica e riprova.')
        if not frappe.db.exists('CC Center Membership', {'user':bounded(user, 'Utente'), 'center':center, 'active':1}):
            frappe.throw('L’utente deve avere un’appartenenza attiva a questo centro.', frappe.PermissionError)
        confirmed = bounded(confirm_email, 'Conferma email', 140, required=False) or None
        return replace_principal(doc.name, user, bounded(reason, 'Motivo', 500), confirmed)
    return run()
