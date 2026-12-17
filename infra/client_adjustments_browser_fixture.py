"""Private in-memory inputs for the browser on the disposable presentation CI Site."""
import json
import logging
import secrets
from calendar import day_name
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import frappe
from frappe.utils.password import update_password
from centrochange_core.scheduling.availability import set_schedule
from centrochange_core.scheduling.booking import book
from centrochange_core.security.lifecycle import set_assignment
from centrochange_core.service_settings import GREEN, PINK, save_center, settings


def finance_fixture():
    from centrochange_core.finance import bridge, professional_economics
    from centrochange_core.finance.patient_billing_acceptance import _prepare, _session
    center, practitioner, family, services, mode, start = _prepare()
    run = frappe.db.count('Patient', {'uid':['like','CC-SYN-FIN-WEB-%']}) + 1
    tag = 'CC-SYN-FIN-WEB-' + str(run)
    start += timedelta(weeks=120+run*5)
    reason = 'Collaudo browser Finance sintetico'
    patient = frappe.get_doc({'doctype':'Patient','first_name':'Finanza browser','last_name':'Sintetico '+str(run),
                              'uid':tag,'sex':'Female'}).insert(ignore_permissions=True)
    set_assignment(patient.name,center,practitioner,1,reason)
    customer = frappe.db.get_value('Patient',family[0],'customer')
    bridge._seed_patient(patient.name,center,reason,customer)
    bridge.map_center(center,reason)
    bridge.map_practitioner(practitioner,center,reason)
    professional_economics.configure_rule(center,practitioner,None,str(start),'Fixed Amount',25,'EUR',
        tag+'-rate',reason,valid_to=str(start+timedelta(weeks=3)),unpaid_policy='Paid Only')
    company = frappe.db.get_value('Branch', center, 'cc_company')
    cash_account = frappe.db.get_value('Mode of Payment Account', {'parent': mode, 'company': company}, 'default_account')
    assert cash_account, 'The fixture requires a configured cash account'
    cash_methods = frappe.get_all('Mode of Payment Account',
        filters={'company': company, 'default_account': cash_account}, pluck='parent')
    bookings=[_session(patient.name,practitioner,center,services[rate],start+timedelta(weeks=i),tag+'-'+str(i))
              for i,rate in enumerate((44,39,44,39))]
    return dict(center=center,patient=patient.name,label=patient.patient_name,practitioner=practitioner,
                sessions=bookings,cash_methods=cash_methods,start=str(start),end=str(start+timedelta(weeks=3)))

def prepare():
    center = frappe.db.get_value("CC Public Booking Route", "Marco", "center")
    users = {}
    for role, local in (("director", "marco.direzione"), ("professional", "giulia.moretti")):
        user = local + "@presentation.example.invalid"
        assert frappe.db.get_value("User", user, "enabled") == 1
        assert ("CC Manager" in frappe.get_roles(user)) == (role == "director")
        password = secrets.token_urlsafe(30)
        update_password(user, password)
        users[role] = {"user": user, "password": password}

    practitioner = frappe.db.get_value("Healthcare Practitioner", {"user_id": users["professional"]["user"]}, "name")
    patient = frappe.db.get_value("CC Patient Assignment", {"practitioner": practitioner, "center": center, "active": 1}, "patient")
    assert practitioner and patient
    prices = {int(s["price"]): s for s in settings()["services"]
              if not s["first_meeting"] and s["internal_visible"] and s["price"] in (39, 44)}
    assert set(prices) == {39, 44}
    assert prices[44]["color"].upper() == GREEN and prices[39]["color"].upper() == PINK
    label = "Sede sintetica browser"
    address = "Indirizzo dimostrativo CI"
    site = frappe.db.get_value("Branch", {"branch": label}, "name")
    if site:
        assert frappe.db.get_value("Branch", site, "cc_location_address") == address
    else:
        site = save_center(label, address, [
            {"weekday": i, "start": "09:00", "end": "13:00"} for i in range(7)
        ], True, [practitioner], [row["name"] for row in prices.values()])["name"]
    assert not frappe.db.exists("CC Public Booking Route", {"center": site})
    set_schedule(practitioner, site, [
        {"day": day, "from_time": "09:00", "to_time": "13:00"} for day in day_name
    ], "Collaudo browser isolato")
    # Reuse the same synthetic context when a local Finance-only run preceded the full browser.
    day = datetime.now(ZoneInfo("Europe/Rome")).date() + timedelta(days=7)
    existing = frappe.db.get_value("Patient Appointment", {"cc_center": site, "practitioner": practitioner,
        "appointment_date":day, "appointment_time":"11:00:00", "appointment_type":prices[44]["name"]}, "patient")
    patient = existing or patient
    set_assignment(patient, site, practitioner, 1, "Collaudo browser isolato")
    regular = book(patient, practitioner, site, prices[44]["name"], day, "11:00",
                   "qa211-green-browser", "Tariffa ordinaria sintetica")
    rate = frappe.db.get_value("Patient Appointment", regular["name"], "cc_price_snapshot")
    assert float(rate) == 44
    finance = finance_fixture()
    frappe.db.commit()
    return {"users": users, "finance":finance, "site": site, "practitioner": practitioner,
            "patient": patient, "service": prices[39]["name"], "date": day.isoformat(),
            "colors": [prices[39]["color"], prices[44]["color"]]}


def verify_guest():
    patient = frappe.db.get_value("Patient", {"email": "browser.guest@example.invalid"}, "name")
    assert patient
    expected = {"street": "Via Sintetica", "house_number": "12/B", "postal_code": "00100",
                "city": "Comune Sintetico", "province": "RM"}
    doc = frappe.get_doc("Patient", patient)
    assert not doc.sex and all(doc.get("cc_address_" + k) == v for k, v in expected.items())
    appointments = frappe.get_all("Patient Appointment", filters={"patient": patient},
                                  fields=["name", "practitioner", "duration", "cc_price_snapshot", "cc_service_label"])
    assert len(appointments) == 1
    booking = appointments[0]
    assert booking.practitioner == frappe.db.get_value("CC Public Booking Route", "Marco", "practitioner")
    assert float(booking.duration) == 20 and booking.cc_price_snapshot == 0 and "sede" in booking.cc_service_label.casefold()
    assert frappe.db.count("CC Booking Confirmation", {"appointment": booking.name}) == 1


frappe.logger = lambda *a, **k: logging.getLogger("presentation_browser_clone")
frappe.init("centrochange.local", sites_path="/home/frappe/frappe-bench/sites")
frappe.connect()
try:
    if (frappe.conf.get("cc_presentation_site") != frappe.local.site
            or not all(str(frappe.conf.get(flag)) == "1" for flag in
                       ("cc_synthetic_dev", "cc_director_clone_ci", "cc_director_clone_test", "mute_emails"))):
        raise RuntimeError("Browser fixture requires the disposable synthetic CI site")
    frappe.set_user("Administrator")
    if BROWSER_PHASE == "prepare":
        print("CC_BROWSER_INPUT=" + json.dumps(prepare()))
    elif BROWSER_PHASE == "verify":
        verify_guest()
    else:
        raise RuntimeError("Unexpected browser fixture phase")
finally:
    frappe.destroy()
