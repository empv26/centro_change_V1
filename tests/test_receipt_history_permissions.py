import importlib.util
import json
from pathlib import Path
import sys
import types
import unittest
from unittest.mock import patch

SOURCE = Path(__file__).resolve().parents[1] / 'app/centrochange_core/centrochange_core/finance/operational_receipts.py'

class Row(dict):
    __getattr__ = dict.__getitem__

class ReceiptHistoryPermissions(unittest.TestCase):
    def setUp(self):
        frappe = types.ModuleType('frappe')
        frappe.whitelist = lambda **kwargs: lambda f: f
        frappe.PermissionError = PermissionError
        frappe.throw = lambda message, exc=Exception: (_ for _ in ()).throw(exc(message))
        frappe.db = types.SimpleNamespace(get_value=lambda doctype, name, fields, as_dict=False: Row(
            patient='P', cc_center='C', appointment_date='2026-01-01', appointment_time='09:00',
            practitioner='D', practitioner_name='D', cc_closure_state='Closed', cc_service_label='Service'))
        frappe.has_permission = lambda doctype, permission, name: name == 'allowed'
        guards = types.ModuleType('centrochange_core.finance.guards')
        guards.patient_context = lambda *a, **k: None
        guards.require_receivables = lambda center=None: None
        audit = types.ModuleType('centrochange_core.security.audit')
        audit.atomic = lambda f: f
        audit.append = audit.internal_write = audit.serialize = lambda *a, **k: None
        security = types.ModuleType('centrochange_core.security.guards')
        security.current_rows = lambda *a, **k: []
        lifecycle = types.ModuleType('centrochange_core.security.lifecycle')
        lifecycle.lock = lambda: None
        modules = {'frappe': frappe, 'centrochange_core.finance.guards': guards,
                   'centrochange_core.security.audit': audit, 'centrochange_core.security.guards': security,
                   'centrochange_core.security.lifecycle': lifecycle}
        with patch.dict(sys.modules, modules):
            spec = importlib.util.spec_from_file_location('receipt_history_under_test', SOURCE)
            self.module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(self.module)
        self.module._rows = lambda *args: [Row(name='R', reason='sensitive', allocations=json.dumps([
            {'appointment': 'allowed', 'cents': 100}, {'appointment': 'denied', 'cents': 200}]))]

    def test_receipt_with_inaccessible_allocation_is_not_disclosed(self):
        self.assertEqual(self.module.history('P', 'C'), [])

    def test_receipt_with_only_accessible_allocations_remains_visible(self):
        self.module._rows = lambda *args: [Row(name='R', reason='ok', allocations=json.dumps([
            {'appointment': 'allowed', 'cents': 100}]))]
        result = self.module.history('P', 'C')
        self.assertEqual(result[0]['allocations'][0]['session']['name'], 'allowed')
        self.assertFalse(result[0]['reversed'])

    def test_center_records_hides_amount_if_any_session_is_inaccessible(self):
        self.module.current_rows = lambda *a, **k: [Row(name='R', patient='P', receipt_date='2026-01-01',
            mode_of_payment='Cash', creation='2026-01-01', allocations=json.dumps([
                {'appointment': 'allowed', 'cents': 100}, {'appointment': 'denied', 'cents': 200}]))]
        guards = types.ModuleType('centrochange_core.finance.guards')
        guards.require_finance = lambda *a, **k: None
        with patch.dict(sys.modules, {'centrochange_core.finance.guards': guards}):
            self.assertEqual(self.module.center_records('C'), [])

    def test_record_denies_session_without_read_permission(self):
        frappe = self.module.frappe
        frappe.session = types.SimpleNamespace(user='finance-user')
        frappe.utils = types.SimpleNamespace(getdate=lambda value=None: value or '2026-01-02')
        frappe.db.get_value = lambda doctype, *a, **k: 1 if doctype == 'Mode of Payment' else None
        frappe.db.sql = lambda *a, **k: self.fail('queried invoice for inaccessible session')
        frappe.get_doc = lambda *a, **k: Row(name='denied', patient='P', cc_center='C',
            cc_economic_state='Due', cc_closure_state='Closed', cc_paid=0, cc_currency_snapshot='EUR')
        self.module.serialize = json.dumps
        self.module.allocated = lambda *a: {}
        with self.assertRaises(PermissionError):
            self.module.record('P', 'C', '2026-01-01', 'Cash', 'Reason', 'record-key',
                               [{'appointment': 'denied', 'amount': 1}])

    def test_record_denies_mixed_access_before_any_write(self):
        frappe = self.module.frappe
        frappe.session = types.SimpleNamespace(user='finance-user')
        frappe.utils = types.SimpleNamespace(getdate=lambda value=None: value or '2026-01-02')
        frappe.db.get_value = lambda doctype, *a, **k: 1 if doctype == 'Mode of Payment' else None
        frappe.get_doc = lambda *a, **k: self.fail('loaded or wrote a document before checking all sessions')
        self.module.serialize = json.dumps
        self.module.allocated = lambda *a: {}
        with self.assertRaises(PermissionError):
            self.module.record('P', 'C', '2026-01-01', 'Cash', 'Reason', 'mixed-key', [
                {'appointment': 'allowed', 'amount': 1}, {'appointment': 'denied', 'amount': 1}])

    def test_reverse_denies_session_without_read_permission(self):
        frappe = self.module.frappe
        frappe.session = types.SimpleNamespace(user='finance-user')
        frappe.db.get_value = lambda *a, **k: None
        frappe.db.sql = lambda *a, **k: self.fail('queried invoice for inaccessible session')
        original = Row(patient='P', center='C', allocations=json.dumps([{'appointment': 'denied', 'cents': 100}]))
        appointment = Row(name='denied', patient='P', cc_center='C')
        frappe.get_doc = lambda doctype, *a, **k: original if doctype == 'CC Operational Receipt' else appointment
        self.module.serialize = json.dumps
        self.module._rows = lambda *a: []
        self.module.allocated = lambda *a: {'denied': 100}
        with self.assertRaises(PermissionError):
            self.module.reverse('P', 'C', 'R', 'Reason', 'reverse-key')

if __name__ == '__main__':
    unittest.main()
