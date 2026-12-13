"""Transactional catalogue and Branch acceptance for the hosted presentation clone."""

from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import frappe

from centrochange_core import service_settings as settings
from centrochange_core.scheduling.availability import set_schedule
from centrochange_core.scheduling.booking import book, snapshot


def _save_params(service, **changes):
    values = {key: service[key] for key in ("label", "duration", "price", "color", "active",
                                           "internal_visible", "centers", "practitioners")}
    return {**values, "name": service["name"], "expected_version": service["modified"], **changes}


def run():
    flags = ("cc_synthetic_dev", "cc_presentation_seed", "cc_director_clone_ci", "cc_director_clone_test")
    if frappe.session.user != "Administrator" or any(frappe.conf.get(key) != 1 for key in flags):
        frappe.throw("Richiesto il clone CI sintetico con la fixture di presentazione.", frappe.PermissionError)
    assert frappe.db.count("Patient Appointment") == 39
    point = "cc211_catalogue_acceptance"
    frappe.db.savepoint(point)
    try:
        return _checks()
    finally:
        frappe.set_user("Administrator")
        frappe.db.rollback(save_point=point)


def _checks():
    settings.configure_existing_catalogue()
    state = settings.settings()
    regular = next(s for s in state["services"] if s["label"] == "Seduta")
    alternate = next(s for s in state["services"] if s["name"] == settings.ALTERNATE)
    assert (regular["price"], regular["duration"], regular["color"].upper()) == (44, 45, settings.GREEN)
    assert (alternate["price"], alternate["duration"], alternate["color"].upper()) == (39, 45, settings.PINK)
    center = regular["centers"][0]
    route = frappe.get_doc("CC Public Booking Route", "Marco")
    director = frappe.get_doc("Healthcare Practitioner", route.practitioner)
    other = frappe.db.get_value("CC Public Booking Route", "Francesca", "practitioner")
    assert route.center == center and director.user_id.endswith("@presentation.example.invalid")
    patient = frappe.db.get_value("Patient Appointment", {"practitioner": director.name,
                                  "cc_public_payload_hash": ["is", "set"]}, "patient")
    assert patient
    frappe.set_user(director.user_id)
    day = datetime.now(ZoneInfo("Europe/Rome")).date() + timedelta(days=14)
    set_schedule(director.name, center, [{"day": day.strftime("%A"), "from_time": "10:00", "to_time": "13:00"}],
                 "Collaudo sede e tariffe")
    bookings = []
    for service, start, expected in ((alternate, "10:00", 39), (regular, "11:00", 44)):
        assert settings.service_available(service["name"], center, director.name)
        assert not settings.service_available(service["name"], center, director.name, public=True)
        booking = book(patient, director.name, center, service["name"], str(day), start,
                       "cc211-internal-" + start, "Collaudo sintetico tariffe")
        bookings.append((booking["name"], expected))
    settings.save_service(**_save_params(alternate, price=48, duration=55, practitioners=[director.name]))
    updated = next(s for s in settings.settings()["services"] if s["name"] == alternate["name"])
    assert updated["price"] == 48 and updated["duration"] == 55
    assert settings.service_available(alternate["name"], center, director.name)
    assert not settings.service_available(alternate["name"], center, other)
    settings.configure_existing_catalogue()
    assert snapshot(alternate["name"], center)["cc_price_snapshot"] == 48
    for name, price in bookings:
        doc = frappe.get_doc("Patient Appointment", name)
        assert (doc.cc_center, doc.cc_price_snapshot, doc.duration) == (center, price, 45)

    new = settings.save_service("Servizio clone QA", 35, "38.25", "#5588AA", True, True, [center], [])
    profile = frappe.get_doc("Appointment Type", new["name"])
    assert profile.cc_service_item and not profile.cc_first_meeting
    assert float(snapshot(new["name"], center)["cc_price_snapshot"]) == 38.25
    branch = settings.save_center("Sede clone QA", "Indirizzo sintetico QA", [
        {"weekday": day.weekday(), "start": "10:00", "end": "13:00"}], True, [director.name], [new["name"]])
    assert len(settings.opening_intervals(branch["name"], day)) == 1
    assert not settings.opening_intervals(branch["name"], day + timedelta(days=1))
    settings.set_home(director.name, branch["name"])
    assert frappe.db.get_value("Healthcare Practitioner", director.name, "cc_profile_center") == branch["name"]
    assert frappe.db.exists("CC Center Membership", {"user": director.user_id, "center": center, "active": 1})
    assert all(frappe.db.get_value("Patient Appointment", name, "cc_center") == center for name, _ in bookings)
    assert not frappe.db.exists("CC Public Booking Route", {"center": branch["name"]})

    item_count = frappe.db.count("Item")
    bad_branch = frappe.get_doc({"doctype": "Branch", "branch": "Sede clone senza listino"}).insert(ignore_permissions=True)
    try:
        settings.save_service("Tentativo senza listino", 30, "20", "#ABCDEF", 1, 1, [bad_branch.name], [])
    except frappe.ValidationError:
        pass
    else:
        raise AssertionError("La creazione parziale del servizio è stata accettata")
    assert not frappe.db.exists("Appointment Type", "Tentativo senza listino") and frappe.db.count("Item") == item_count

    settings.save_service(**_save_params(updated, active=False))
    assert not settings.service_available(alternate["name"], center, director.name)
    for user in ("Guest", "giulia.moretti@presentation.example.invalid"):
        frappe.set_user(user)
        try:
            settings.settings()
        except frappe.PermissionError:
            pass
        else:
            raise AssertionError("Accesso al catalogo gestionale da ruolo non autorizzato")
    return {"status": "PASS", "booked_rates": [39, 44], "historical_snapshots": len(bookings),
            "transaction_rollback": True, "home_transfer": True, "public_routes_unchanged": True}
