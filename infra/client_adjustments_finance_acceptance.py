"""Financial boundary regressions on the seeded presentation clone. Roll back all fixture writes."""
import json
import logging

import frappe
from centrochange_core.finance import operational_receipts, receivables
from centrochange_core.operations import packages
from centrochange_core.operations.workspace import patient_history


def check():
    receipts = frappe.get_all("CC Operational Receipt", fields=["name", "patient", "center", "allocations"])
    assert len(receipts) == 10
    receipt = receipts[0]
    appointment = json.loads(receipt.allocations)[0]["appointment"]
    source = frappe.db.get_value("CC Economic Source Link", {"appointment": appointment}, "name")
    assert source and operational_receipts.has_allocation(appointment)
    accounting = ("Sales Invoice", "Sales Invoice Item", "GL Entry", "Payment Entry")
    before = [frappe.db.count(dt) for dt in accounting]
    frappe.set_user("marco.direzione@presentation.example.invalid")
    assert receipt.name in {r["name"] for r in operational_receipts.history(receipt.patient, receipt.center)}
    # Billing now supports a previously collected appointment via the native receipt bridge.
    # This read-only history regression must still have no ledger side effects.
    from centrochange_core.finance.patient_billing import session_balances
    row = next(r for r in session_balances(receipt.patient, receipt.center) if r['appointment'] == appointment)
    assert row['paid'] > 0 and row['remaining'] >= 0
    assert [frappe.db.count(dt) for dt in accounting] == before
    item = frappe.db.get_value("Patient Appointment", appointment, "cc_service_item")
    template = frappe.get_doc({"doctype": "CC Package Template", "title": "Pacchetto sintetico QA",
                               "service_item": item, "units": 2, "enabled": 1}).insert()
    arguments = (template.name, receipt.patient, [receipt.center], "qa211-package", "Collaudo sintetico")
    issued = packages.issue(*arguments)
    assert packages.issue(*arguments) == issued
    assert {k: issued[k] for k in ("remaining", "available", "reserved")} == {
        "remaining": 2, "available": 2, "reserved": 0}
    assert frappe.db.count("CC Package Ledger", {"package": issued["name"]}) == 1
    assert any(p["name"] == issued["name"] and p["available"] == 2
               for p in patient_history(receipt.patient, receipt.center)["packages"])
    assert [frappe.db.count(dt) for dt in accounting] == before
    print("PASS receipt history, settled balance and no posting from reads; package grant, replay, balance, patient history")


frappe.logger = lambda *a, **k: logging.getLogger("presentation_finance_clone")
frappe.init("centrochange.local", sites_path="/home/frappe/frappe-bench/sites")
frappe.connect()
try:
    if (frappe.conf.get("cc_presentation_site") != frappe.local.site
            or not all(str(frappe.conf.get(flag)) == "1" for flag in
                       ("cc_synthetic_dev", "cc_director_clone_ci", "cc_director_clone_test", "mute_emails"))):
        raise RuntimeError("Only the disposable presentation CI clone may run this acceptance")
    frappe.set_user("Administrator")
    frappe.db.savepoint("cc211_finance")
    try:
        check()
    finally:
        frappe.set_user("Administrator")
        frappe.db.rollback(save_point="cc211_finance")
finally:
    frappe.destroy()
