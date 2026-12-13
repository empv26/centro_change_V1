"""Manage the single native Branch / Appointment Type / Item Price catalogue."""

from datetime import datetime, timedelta
from decimal import Decimal
from hashlib import sha256
from zoneinfo import ZoneInfo

import frappe
from frappe.utils import get_time, getdate

from centrochange_core.scoped_api import bounded
from centrochange_core.security.audit import append, atomic, internal_write, serialize
from centrochange_core.security.guards import current_rows, require_manager
from centrochange_core.security.lifecycle import lock, set_membership
from centrochange_core.service_rules import check, opening_hours, service_values

PINK = "#DB76AA"
GREEN = "#3C9570"
ALTERNATE = "Seduta interna"
SEED_EVENT = "INTERNAL_SESSION_TARIFFS_CONFIGURED"
REASON = "Configurazione dalla gestione sedi e servizi"


def _validated(function, *values):
    try:
        return function(*values)
    except ValueError as exc:
        frappe.throw(str(exc))


def _array(value):
    rows = frappe.parse_json(value) if isinstance(value, str) else value
    if not isinstance(rows, list) or len(rows) > 500:
        frappe.throw("Selezione non valida.")
    return rows


def _ids(value):
    rows = _array(value)
    if any(not isinstance(row, str) or not row.strip() or len(row) > 140 for row in rows):
        frappe.throw("Identificativo non valido.")
    return set(rows)


def _require_selection(kind, keys, filters=None):
    if keys:
        existing = current_rows(kind, {**(filters or {}), "name": ["in", sorted(keys)]}, pluck="name")
        if keys != set(existing):
            frappe.throw("La selezione contiene elementi non disponibili.")


def _get(kind, name):
    return frappe.get_doc(kind, name, for_update=bool(frappe.flags.get("cc_permission_current_read")))


def _revision(values):
    values["modified"] = sha256(serialize(values).encode()).hexdigest()
    return values


def _version(data, expected):
    if not expected or data["modified"] != expected:
        frappe.throw("La configurazione è cambiata. Riapri la scheda prima di salvare.", frappe.TimestampMismatchError)


def _links(appointment_type):
    return current_rows("CC Center Service", {"appointment_type": appointment_type}, fields=["name", "center", "enabled"])


def service_available(appointment_type, center, practitioner=None, public=False):
    """Callers separately enforce patient, session, practitioner and public route permissions."""
    if not frappe.db.get_value("CC Center Service", {"center": center, "appointment_type": appointment_type}, "enabled"):
        return False
    profile = _get("Appointment Type", appointment_type)
    if profile.cc_service_inactive or (not public and profile.cc_internal_hidden) or (public and not profile.cc_first_meeting):
        return False
    item = frappe.db.get_value("Item", profile.cc_service_item, ["disabled", "is_stock_item", "is_sales_item"], as_dict=True)
    if not item or item.disabled or item.is_stock_item or not item.is_sales_item:
        return False
    allowed = {row.practitioner for row in profile.cc_allowed_practitioners}
    return not practitioner or not allowed or practitioner in allowed


def opening_intervals(center, date):
    """An unconfigured legacy Branch continues to use its real practitioner schedules."""
    branch = _get("Branch", center)
    if not branch.cc_operational:
        return []
    if not branch.cc_hours_configured:
        return None
    weekday = getdate(date).weekday()
    return [(get_time(row.start_time), get_time(row.end_time)) for row in branch.cc_opening_hours
            if int(row.weekday_index) == weekday]


def _price_row(item, price_list):
    if not price_list:
        return None
    today = datetime.now(ZoneInfo("Europe/Rome")).date()
    rows = current_rows("Item Price", {"item_code": item.name, "price_list": price_list},
                        fields=["name", "customer", "supplier", "batch_no", "uom", "currency",
                                "valid_from", "valid_upto", "price_list_rate"])
    valid = [row for row in rows if not row.customer and not row.supplier and not row.batch_no
             and (not row.uom or row.uom == item.stock_uom)
             and (not row.valid_from or getdate(row.valid_from) <= today)
             and (not row.valid_upto or getdate(row.valid_upto) >= today)]
    valid.sort(key=lambda row: str(row.valid_from or ""), reverse=True)
    if len(valid) > 1 and valid[0].valid_from == valid[1].valid_from:
        frappe.throw("La tariffa in vigore non è univoca.")
    return valid[0] if valid else None


def _list_for(center):
    return frappe.db.get_value("Branch", center, "cc_price_list", for_update=bool(frappe.flags.get("cc_permission_current_read")))


def _eur_list(name):
    if not name or not frappe.db.get_value("Price List", {"name": name, "selling": 1, "currency": "EUR", "enabled": 1}):
        frappe.throw("Configura un listino di vendita attivo in EUR per la sede.")
    return name


def _set_price(item, price_list, amount):
    _eur_list(price_list)
    current = _price_row(item, price_list)
    if current and Decimal(str(current.price_list_rate)) == amount:
        return
    today = datetime.now(ZoneInfo("Europe/Rome")).date()
    if current and current.valid_from and getdate(current.valid_from) == today:
        doc = _get("Item Price", current.name)
    else:
        doc = frappe.new_doc("Item Price")
        doc.item_code = item.name
        doc.price_list = price_list
        doc.uom = item.stock_uom
        doc.valid_from = today
        if current:
            previous = _get("Item Price", current.name)
            doc.valid_upto = previous.valid_upto
            previous.valid_upto = today - timedelta(days=1)
            previous.save(ignore_permissions=True)
    doc.price_list_rate = amount
    doc.save(ignore_permissions=True)


def _profile_names():
    return set(current_rows("CC Center Service", pluck="appointment_type"))


def _service(profile):
    item = _get("Item", profile.cc_service_item)
    links = _links(profile.name)
    centers = sorted(row.center for row in links if row.enabled)
    prices = set()
    for catalog in {_list_for(center) for center in centers or [row.center for row in links]}:
        row = _price_row(item, catalog)
        if row and row.currency == "EUR":
            prices.add(row.price_list_rate)
    return _revision(dict(name=profile.name, label=item.item_name, duration=profile.default_duration,
                          price=next(iter(prices)) if len(prices) == 1 else None, color=profile.color,
                          active=not bool(profile.cc_service_inactive), internal_visible=not bool(profile.cc_internal_hidden),
                          centers=centers, practitioners=sorted(row.practitioner for row in profile.cc_allowed_practitioners),
                          first_meeting=bool(profile.cc_first_meeting)))


def _practitioners():
    profiles = current_rows("Healthcare Practitioner", {"status": "Active"},
                            fields=["name", "practitioner_name", "cc_profile_center", "user_id"])
    memberships = {}
    for row in current_rows("CC Center Membership", {"active": 1}, fields=["user", "center"]):
        memberships.setdefault(row.user, []).append(row.center)
    return [dict(name=p.name, label=p.practitioner_name or p.name, center=p.cc_profile_center or None,
                 centers=sorted(memberships.get(p.user_id, []))) for p in profiles]


def _branch(branch, practitioners):
    center_services = current_rows("CC Center Service", {"center": branch.name, "enabled": 1}, pluck="appointment_type")
    return _revision(dict(name=branch.name, label=branch.branch, address=branch.cc_location_address or "",
                          active=bool(branch.cc_operational),
                          hours=[dict(weekday=int(row.weekday_index), start=get_time(row.start_time).strftime("%H:%M"),
                                      end=get_time(row.end_time).strftime("%H:%M")) for row in branch.cc_opening_hours],
                          practitioners=sorted(p["name"] for p in practitioners if branch.name in p["centers"]),
                          services=sorted(center_services)))


@frappe.whitelist(methods=["GET"])
def settings():
    require_manager()
    practitioners = _practitioners()
    services = [_service(_get("Appointment Type", key)) for key in sorted(_profile_names())
                if frappe.db.get_value("Appointment Type", key, "cc_service_item")]
    branches = [_branch(_get("Branch", key), practitioners) for key in sorted(current_rows("Branch", pluck="name"))]
    return {"centers": branches, "services": services, "practitioners": practitioners}


def _mapping(center, appointment_type, active):
    key = frappe.db.get_value("CC Center Service", {"center": center, "appointment_type": appointment_type}, for_update=True)
    if key:
        link = _get("CC Center Service", key)
        if bool(link.enabled) == active:
            return
    elif active:
        link = frappe.get_doc({"doctype": "CC Center Service", "center": center, "appointment_type": appointment_type})
    else:
        return
    link.enabled = int(active)
    link.save(ignore_permissions=True)


def _new_item(label, group="Services", uom="Nos"):
    code = "CC-SRV-" + sha256(label.casefold().encode()).hexdigest()[:16].upper()
    if frappe.db.exists("Item", code) or frappe.db.exists("Appointment Type", label):
        frappe.throw("Esiste già un servizio con questo nome.")
    return frappe.get_doc({"doctype": "Item", "item_code": code, "item_name": label, "item_group": group,
                           "stock_uom": uom, "is_stock_item": 0, "is_sales_item": 1,
                           "is_purchase_item": 0}).insert(ignore_permissions=True)


@frappe.whitelist(methods=["POST"])
@atomic
def save_service(label, duration, price, color, active, internal_visible, centers, practitioners,
                 name=None, expected_version=None):
    lock()
    require_manager()
    label = bounded(label, "Nome servizio")
    duration, amount, color = _validated(service_values, duration, price, color)
    active, internal_visible = _validated(check, active), _validated(check, internal_visible)
    centers, practitioners = _ids(centers), _ids(practitioners)
    _require_selection("Branch", centers)
    _require_selection("Healthcare Practitioner", practitioners, {"status": "Active"})
    if not centers:
        frappe.throw("Seleziona almeno una sede per la tariffa.")
    before = None
    if name:
        if name not in _profile_names():
            frappe.throw("Servizio fuori catalogo.")
        profile = _get("Appointment Type", name)
        if profile.cc_first_meeting:
            frappe.throw("Il primo incontro pubblico ha una configurazione dedicata.")
        before = _service(profile)
        _version(before, expected_version)
        item = _get("Item", profile.cc_service_item)
        if frappe.db.exists("Appointment Type", {"cc_service_item": item.name, "name": ["!=", name]}):
            frappe.throw("L’articolo è collegato a più tipi di appuntamento. Verifica prima il catalogo.")
        if item.disabled or item.is_stock_item or not item.is_sales_item:
            frappe.throw("L’articolo deve essere un servizio di vendita attivo.")
        if item.item_name != label:
            item.item_name = label
            item.save(ignore_permissions=True)
    else:
        if expected_version:
            frappe.throw("Versione non valida per un nuovo servizio.")
        item = _new_item(label)
        profile = frappe.get_doc({"doctype": "Appointment Type", "appointment_type": label,
                                  "cc_service_item": item.name, "allow_booking_for": "Practitioner"})
    profile.default_duration = duration
    profile.color = color
    profile.cc_service_inactive = 1 - active
    profile.cc_internal_hidden = 1 - internal_visible
    profile.set("cc_allowed_practitioners", [{"practitioner": key} for key in sorted(practitioners)])
    profile.save(ignore_permissions=True)
    for price_list in {_list_for(center) for center in centers}:
        _set_price(item, price_list, amount)
    for center in centers | {row.center for row in _links(profile.name)}:
        _mapping(center, profile.name, center in centers)
    append("SERVICE_CONFIGURED", "Appointment Type", profile.name, before, _service(profile), REASON)
    return {"name": profile.name}


def _set_home(profile, center):
    previous = profile.cc_profile_center
    if previous != center:
        with internal_write("cc_practitioner_center_write"):
            profile.cc_profile_center = center
            profile.save(ignore_permissions=True)
        append("PRACTITIONER_HOME_CENTER", profile.doctype, profile.name,
               {"center": previous}, {"center": center}, REASON)


@frappe.whitelist(methods=["POST"])
@atomic
def set_home(practitioner, center):
    lock()
    require_manager()
    profile = _get("Healthcare Practitioner", practitioner)
    if not profile.user_id or profile.status != "Active":
        frappe.throw("Seleziona un professionista attivo con account personale.")
    if not frappe.db.get_value("Branch", center, "cc_operational"):
        frappe.throw("Seleziona una sede operativa.")
    set_membership(profile.user_id, center, 1, REASON)
    _set_home(profile, center)
    return {"name": profile.name}


def _default_list():
    choices = set(current_rows("Branch", {"cc_operational": 1}, pluck="cc_price_list"))
    choices.discard(None)
    choices.discard("")
    if len(choices) == 1:
        return choices.pop()
    enabled = current_rows("Price List", {"selling": 1, "currency": "EUR", "enabled": 1}, pluck="name")
    return enabled[0] if len(enabled) == 1 else None


def _change_center_services(center, desired, previous):
    for name in sorted(previous ^ desired):
        profile = _get("Appointment Type", name)
        if profile.cc_first_meeting:
            frappe.throw("Le sedi del primo incontro pubblico sono gestite dalla configurazione dedicata.")
        if name in desired:
            item = _get("Item", profile.cc_service_item)
            price_list = _eur_list(_list_for(center))
            if not _price_row(item, price_list):
                reference = _service(profile)["price"]
                if reference is None:
                    frappe.throw("Imposta prima una tariffa univoca dalla scheda del servizio.")
                _set_price(item, price_list, Decimal(str(reference)))
        elif not any(row.enabled and row.center != center for row in _links(name)):
            frappe.throw("Questa è l'unica sede del servizio. Disattiva il servizio o assegnalo prima a un'altra sede.")
        _mapping(center, name, name in desired)


def _change_center_members(center, desired, previous):
    for name in sorted(previous ^ desired):
        profile = _get("Healthcare Practitioner", name)
        if not profile.user_id:
            frappe.throw("Solo i professionisti con account personale possono essere assegnati alla sede.")
        if name not in desired and profile.cc_profile_center == center:
            frappe.throw("Sposta prima la sede di riferimento del professionista.")
        set_membership(profile.user_id, center, int(name in desired), REASON)
        if name in desired and not profile.cc_profile_center:
            _set_home(profile, center)


@frappe.whitelist(methods=["POST"])
@atomic
def save_center(label, address, hours, active, practitioners, services, name=None, expected_version=None):
    lock()
    require_manager()
    label = bounded(label, "Nome sede")
    address = bounded(address, "Indirizzo", 400, required=False)
    hours = _validated(opening_hours, _array(hours))
    active = _validated(check, active)
    practitioners, services = _ids(practitioners), _ids(services)
    _require_selection("Healthcare Practitioner", practitioners, {"status": "Active"})
    if not services <= _profile_names():
        frappe.throw("Seleziona servizi del catalogo del centro.")
    if not name and (expected_version or frappe.db.exists("Branch", label)):
        frappe.throw("Esiste già una sede con questo nome o la versione non è valida.")
    branch = _get("Branch", name) if name else frappe.new_doc("Branch")
    before = _branch(branch, _practitioners()) if name else None
    if before:
        _version(before, expected_version)
    if frappe.db.exists("Branch", {"branch": label, "name": ["!=", name or ""]}):
        frappe.throw("Esiste già una sede con questo nome.")
    if active and not branch.cc_operational and not (address and hours):
        frappe.throw("Per aprire una sede indica indirizzo e orari effettivi.")
    if not active and branch.cc_operational and not frappe.db.exists("Branch", {"name": ["!=", name], "cc_operational": 1}):
        frappe.throw("Deve restare almeno una sede operativa.")
    if not branch.cc_price_list:
        branch.cc_price_list = _default_list()
    prev_members = set(before["practitioners"]) if before else set()
    if not active and practitioners - prev_members:
        frappe.throw("Attiva la sede prima di assegnare nuovi professionisti.")
    branch.branch = label
    branch.cc_location_address = address
    branch.cc_operational = active
    branch.cc_hours_configured = int(bool(hours or branch.cc_hours_configured or not name))
    branch.set("cc_opening_hours", [{"weekday_index": str(day), "start_time": start, "end_time": end}
                                    for day, start, end in hours])
    with internal_write("cc_center_state_write"):
        branch.save(ignore_permissions=True)
    _change_center_services(branch.name, services, set(before["services"]) if before else set())
    _change_center_members(branch.name, practitioners, prev_members)
    append("CENTER_CONFIGURED", "Branch", branch.name, before, _branch(branch, _practitioners()), REASON)
    return {"name": branch.name}


def _seed_tariffs():
    """Adopt only the verified ordinary service. Never reset later manager edits."""
    if frappe.db.exists("CC Audit Event", {"event_type": SEED_EVENT}):
        return
    profiles = current_rows("Appointment Type", {"cc_first_meeting": 0, "default_duration": 45},
                            fields=["name", "cc_service_item"])
    matches = {}
    for profile in profiles:
        if not profile.cc_service_item:
            continue
        item = _get("Item", profile.cc_service_item)
        if (item.item_name or "").strip().casefold() != "seduta" or item.disabled or item.is_stock_item or not item.is_sales_item:
            continue
        for row in _links(profile.name):
            if row.enabled:
                price = _price_row(item, _list_for(row.center))
                if price and price.currency == "EUR" and Decimal(str(price.price_list_rate)) == 44:
                    matches.setdefault(profile.name, []).append(row.center)
    if not matches:
        # A fresh Frappe Site can be installed before Healthcare is configured.
        return
    if len(matches) != 1:
        frappe.throw("La configurazione del catalogo richiede l'identificazione univoca della seduta ordinaria.")
    name, centers = next(iter(matches.items()))
    regular = _get("Appointment Type", name)
    item = _get("Item", regular.cc_service_item)
    # The second type / its ledger item are distinct. Their price, duration and
    # colour can be changed independently after this one-time configuration.
    alternate_item = _new_item(ALTERNATE, item.item_group, item.stock_uom)
    alternate = frappe.get_doc({"doctype": "Appointment Type", "appointment_type": ALTERNATE,
                                "cc_service_item": alternate_item.name, "default_duration": 45, "color": PINK,
                                "allow_booking_for": "Practitioner", "cc_first_meeting": 0}).insert(ignore_permissions=True)
    for center in centers:
        _set_price(alternate_item, _list_for(center), Decimal("39"))
        _mapping(center, alternate.name, True)
    regular.color = GREEN
    regular.save(ignore_permissions=True)
    append(SEED_EVENT, "Appointment Type", alternate.name, None,
           {"ordinary": name, "internal": alternate.name, "centers": sorted(centers)}, "Configurazione iniziale tariffe interne")


def configure():
    from frappe.custom.doctype.custom_field.custom_field import create_custom_fields

    create_custom_fields({
        "Appointment Type": [
            {"fieldname": "cc_service_inactive", "label": "Servizio disattivato", "fieldtype": "Check", "default": "0", "read_only": 1},
            {"fieldname": "cc_internal_hidden", "label": "Nascosto in agenda interna", "fieldtype": "Check", "default": "0", "read_only": 1},
            {"fieldname": "cc_allowed_practitioners", "label": "Professionisti abilitati", "fieldtype": "Table",
             "options": "CC Service Practitioner", "read_only": 1},
        ],
        "Branch": [
            {"fieldname": "cc_location_address", "label": "Indirizzo sede", "fieldtype": "Small Text", "read_only": 1},
            {"fieldname": "cc_hours_configured", "label": "Orari di sede configurati", "fieldtype": "Check", "default": "0", "hidden": 1},
            {"fieldname": "cc_opening_hours", "label": "Orari di apertura", "fieldtype": "Table",
             "options": "CC Branch Opening", "read_only": 1},
        ],
    })
    configure_existing_catalogue()


@atomic
def configure_existing_catalogue():
    lock()
    for practitioner in _practitioners():
        if not practitioner["center"] and len(practitioner["centers"]) == 1:
            _set_home(_get("Healthcare Practitioner", practitioner["name"]), practitioner["centers"][0])
    _seed_tariffs()
