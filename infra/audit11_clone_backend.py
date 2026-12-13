"""AUDIT-11 Frappe/MariaDB integration acceptance on a disposable CI-only site.

This file runs inside the single-use clone only. All records have synthetic
identities and live in a savepoint; no client site/configuration is accessed.
It checks the real Frappe services, but not HTTP CSRF or browser visual UAT.
"""
import json
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
import frappe

frappe.init("centrochange.local", sites_path="sites")
frappe.connect()
frappe.in_test = True
frappe.set_user("Administrator")

from centrochange_core.uat import demo
from centrochange_core.scheduling.public_booking import available_slots, first_meeting

assert frappe.conf.get("cc_synthetic_dev") == 1 and frappe.conf.get("cc_uat_demo") == 1
seed = demo.read()["fixture"]
assert seed["tag"] == "CC-HTTP-UAT0000001"
assert len(seed["catalog"]["CC Public Booking Route"]) == 1
assert len(seed["practitioners"]) == 2

center = seed["centers"][0]
original_route = seed["catalog"]["CC Public Booking Route"][0]
other_route = "Francesca" if original_route == "Marco" else "Marco"
assert original_route in ("Marco", "Francesca")
assert frappe.db.exists("CC Public Booking Route", other_route), "Expected other route to be seeded on disposable site"
assert frappe.db.get_value("Branch", center, "cc_operational")
price_list = frappe.db.get_value("Branch", center, "cc_price_list")
assert price_list and frappe.db.get_value("Price List", price_list, "currency") == "EUR"
assert frappe.db.get_value("CC Public Booking Route", original_route, "practitioner") not in seed["practitioners"]

baseline_email_queue = frappe.db.count("Email Queue")
checks = []
try:
    cfg = frappe.get_site_config()
    types = cfg.get("cc_public_first_meeting_types")
    assert len(set(types.values())) == 2
    frappe.conf.cc_public_first_meeting_types = types

    now = datetime.now(ZoneInfo("Europe/Rome")).date()
    next_monday = now + timedelta(days=(7 - now.weekday()) % 7 or 7)
    day = next_monday.isoformat()
    assert 0 < (next_monday - now).days <= 7

    bookings = {}
    for director in ("Marco", "Francesca"):
        for mode in ("sede", "online"):
            frappe.set_user("Guest")
            projection = available_slots(director, day, mode)
            assert projection["mode"] == mode and projection["route"] == director
            assert projection["duration"] == 20 and projection["price"] == 0 and projection["currency"] == "EUR"
            assert projection["slots"], f"No free slot for {director}/{mode} on synthetic next Monday"
            slot = projection["slots"][0]
            email = f"cc11-{director.lower()}-{mode}@example.invalid"
            address = {}
            if director == "Marco":
                address = {"street": "Via Sintetica", "house_number": "12/B", "postal_code": "00100",
                           "city": "Comune di prova", "province": "bg"} if mode == "sede" else {"city": "Comune di prova"}
            payload = {
                "route": director, "mode": mode,
                "first_name": "CC11 Synthetic", "last_name": "Guest",
                "email": email, **address,
                "appointment_date": slot["date"],
                "appointment_time": slot["time"],
                "request_key": f"cc11-{director}-{mode}",
            }
            result = first_meeting(**payload)
            assert result["replay"] is False
            assert result["confirmation"]["state"] == "Simulated Sent"
            if director == "Marco" and mode == "sede":
                replay = first_meeting(**payload)
                assert replay["name"] == result["name"] and replay["replay"] is True
                assert replay["confirmation"]["replay"] is True
                checks.append("replay_one_appointment_one_confirmation")
            frappe.set_user("Administrator")
            doc = frappe.get_doc("Patient Appointment", result["name"])
            patient = frappe.get_doc("Patient", doc.patient)
            assert not patient.sex
            for field in ("street", "house_number", "postal_code", "city", "province"):
                expected = address.get(field, "")
                assert (patient.get("cc_address_" + field) or "") == (expected.upper() if field == "province" else expected)
            assert "cc_address" not in json.dumps(result) and "Via Sintetica" not in json.dumps(result)
            assert doc.appointment_type == types[mode]
            assert int(float(doc.duration)) == 20 and float(doc.cc_price_snapshot) == 0
            assert mode in doc.cc_service_label.casefold()
            assert doc.practitioner == frappe.db.get_value("CC Public Booking Route", director, "practitioner")
            assert frappe.db.count("Patient Appointment", {"patient": doc.patient}) == 1
            assert frappe.db.count("CC Booking Confirmation", {"appointment": doc.name}) == 1
            bookings[(director, mode)] = {"name": result["name"], "slot": slot}
            checks.append(f"real_frappe_booking_{director.lower()}_{mode}_free_20m")

    # Same Director must not be double-booked across the two public modes.
    booked = bookings[("Marco", "sede")]["slot"]
    frappe.set_user("Guest")
    after = available_slots("Marco", day, "online")
    assert booked not in after["slots"], "Cross-mode slot conflict leaked"

    # A request key is scoped to its original mode, route and user payload.
    original = bookings[("Marco", "sede")]
    wrong_replay = {
        "route": "Marco", "mode": "online",
        "first_name": "CC11 Synthetic", "last_name": "Guest",
        "email": "cc11-marco-sede@example.invalid", "sex": "Other",
        "appointment_date": original["slot"]["date"],
        "appointment_time": original["slot"]["time"],
        "request_key": "cc11-Marco-sede",
    }
    try:
        first_meeting(**wrong_replay)
    except Exception:
        checks.append("mode_changed_replay_denied")
    else:
        raise AssertionError("Replay with changed mode did not fail")
    for illegal_mode in ("group", "other", ""):
        try:
            available_slots("Marco", day, illegal_mode)
        except frappe.PermissionError:
            checks.append("unapproved_mode_denied")
        else:
            raise AssertionError("Unapproved guest mode accepted")

    # Guest mode selection cannot silently become on-site through omitted args.
    try:
        available_slots("Marco", day)
    except TypeError:
        checks.append("missing_mode_rejected")
    else:
        raise AssertionError("Missing mode unexpectedly accepted")

    frappe.conf.cc_public_first_meeting_types = {}
    try:
        available_slots("Marco", day, "sede")
    except frappe.PermissionError:
        checks.append("unconfigured_catalog_fails_closed")
    else:
        raise AssertionError("Missing private catalog mapping accepted")
    frappe.conf.cc_public_first_meeting_types = types

    # Date boundary and negative security checks for available_slots and first_meeting
    frappe.set_user("Guest")
    past_date = (now - timedelta(days=1)).isoformat()
    too_far_date = (now + timedelta(days=121)).isoformat()
    at_horizon_date = (now + timedelta(days=120)).isoformat()

    try:
        available_slots("Marco", past_date, "sede")
    except frappe.ValidationError:
        checks.append("slots_past_date_rejected")
    else:
        raise AssertionError("available_slots accepted past date")

    try:
        available_slots("Marco", too_far_date, "sede")
    except frappe.ValidationError:
        checks.append("slots_121_days_rejected")
    else:
        raise AssertionError("available_slots accepted date beyond 120 days")

    try:
        slots_120 = available_slots("Marco", at_horizon_date, "sede")
        assert isinstance(slots_120.get("slots"), list)
        for s in slots_120["slots"]:
            assert s["date"] <= at_horizon_date, f"Slot {s['date']} leaked beyond 120 days horizon"
        checks.append("slots_120_days_boundary_accepted")
    except frappe.ValidationError:
        raise AssertionError("available_slots rejected 120 days boundary")

    day_119 = (now + timedelta(days=119)).isoformat()
    slots_119 = available_slots("Marco", day_119, "sede")
    assert isinstance(slots_119.get("slots"), list)
    for s in slots_119["slots"]:
        assert s["date"] <= at_horizon_date, f"Slot {s['date']} leaked beyond 120 days horizon from day 119"
    checks.append("slots_119_days_boundary_accepted")

    try:
        first_meeting(
            route="Marco", mode="sede",
            first_name="CC11 Synthetic", last_name="Boundary",
            email="cc11-past@example.invalid", sex="Other",
            appointment_date=past_date, appointment_time="10:00:00",
            request_key="cc11-boundary-past",
        )
    except frappe.ValidationError:
        checks.append("booking_past_date_rejected")
    else:
        raise AssertionError("first_meeting accepted past date")

    try:
        first_meeting(
            route="Marco", mode="sede",
            first_name="CC11 Synthetic", last_name="Boundary",
            email="cc11-too-far@example.invalid", sex="Other",
            appointment_date=too_far_date, appointment_time="10:00:00",
            request_key="cc11-boundary-too-far",
        )
    except frappe.ValidationError:
        checks.append("booking_121_days_rejected")
    else:
        raise AssertionError("first_meeting accepted date beyond 120 days")

    try:
        first_meeting(
            route="Marco", mode="sede",
            first_name="CC11 Synthetic", last_name="Boundary",
            email="cc11-unavailable@example.invalid", sex="Other",
            appointment_date=day, appointment_time="03:00:00",
            request_key="cc11-boundary-unavailable",
        )
    except Exception:
        checks.append("booking_unavailable_slot_rejected")
    else:
        raise AssertionError("first_meeting accepted unavailable slot at 03:00")

    already_booked = bookings[("Marco", "sede")]["slot"]
    try:
        first_meeting(
            route="Marco", mode="sede",
            first_name="CC11 Synthetic", last_name="Colliding",
            email="cc11-colliding@example.invalid", sex="Other",
            appointment_date=already_booked["date"], appointment_time=already_booked["time"],
            request_key="cc11-different-request-collision",
        )
    except Exception:
        checks.append("booking_conflicting_slot_rejected")
    else:
        raise AssertionError("first_meeting accepted already booked slot")

    # Email privacy & anti-enumeration test (P1):
    # Booking with an email that already belongs to an existing Patient must NOT disclose its existence,
    # must NOT link or mutate the existing Patient, must create an isolated Patient record,
    # must record PUBLIC_FIRST_MEETING_POTENTIAL_DUPLICATE in audit log, and must return 200/indistinguishable confirmation.
    frappe.set_user("Administrator")
    first_appt = frappe.get_doc("Patient Appointment", bookings[("Marco", "sede")]["name"])
    existing_patient = first_appt.patient
    existing_patient_doc = frappe.get_doc("Patient", existing_patient)
    existing_modified = existing_patient_doc.modified

    frappe.set_user("Guest")
    f_proj = available_slots("Francesca", day, "online")
    used_slots = {(b["slot"]["date"], b["slot"]["time"]) for b in bookings.values()}
    free_slot = next(s for s in f_proj["slots"] if (s["date"], s["time"]) not in used_slots)
    dup_payload = {
        "route": "Francesca", "mode": "online",
        "first_name": "Different Guest", "last_name": "Different Family",
        "email": "cc11-marco-sede@example.invalid",
        "sex": "Female",
        "appointment_date": free_slot["date"],
        "appointment_time": free_slot["time"],
        "request_key": "cc11-privacy-dup-native-test",
    }
    dup_result = first_meeting(**dup_payload)
    assert dup_result["replay"] is False
    assert dup_result["confirmation"]["state"] == "Simulated Sent"

    frappe.set_user("Administrator")
    dup_appt = frappe.get_doc("Patient Appointment", dup_result["name"])
    assert dup_appt.patient != existing_patient, "Security violation: guest booking hijacked existing patient"
    after_patient_doc = frappe.get_doc("Patient", existing_patient)
    assert after_patient_doc.modified == existing_modified
    assert after_patient_doc.first_name == "CC11 Synthetic"
    dup_audit = frappe.get_all("CC Audit Event", filters={"event_type": "PUBLIC_FIRST_MEETING_POTENTIAL_DUPLICATE", "reference_name": dup_appt.patient}, fields=["after_state"])
    assert len(dup_audit) == 1, "Expected PUBLIC_FIRST_MEETING_POTENTIAL_DUPLICATE audit event"
    dup_audit_data = json.loads(dup_audit[0].after_state)
    assert dup_audit_data["existing_patient"] == existing_patient
    assert dup_audit_data["email"] == "cc11-marco-sede@example.invalid"
    checks.append("email_privacy_anti_enumeration_verified")

    frappe.set_user("Administrator")
    assert frappe.db.count("Email Queue") == baseline_email_queue
    checks.append("no_real_email_queue")
    frappe.db.commit()
    assert len(bookings) == 4
    print(json.dumps({"status": "PASS", "scope": "isolated_native_frappe_only",
                      "count": len(bookings), "checks": checks}), flush=True)
finally:
    frappe.set_user("Administrator")
    frappe.destroy()
