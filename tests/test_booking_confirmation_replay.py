import importlib.util
from pathlib import Path
import sys
import types
import unittest
from contextlib import nullcontext
from unittest.mock import patch

SOURCE = Path(__file__).resolve().parents[1] / 'app/centrochange_core/centrochange_core/operations/booking_confirmation.py'

class ConfirmationReplayTests(unittest.TestCase):
    def test_successful_enqueue_followed_by_retry_is_enqueued_once(self):
        doc = types.SimpleNamespace(state='Pending', attempts=0, recipient='test@example.invalid', message='demo', appointment='A', doctype='CC Booking Confirmation', name='C')
        def update(values):
            for key, value in values.items():
                setattr(doc, key, value)
            return doc
        doc.update = update
        doc.save = lambda **kwargs: doc
        calls = []
        frappe = types.ModuleType('frappe')
        frappe.QueryDeadlockError = type('QueryDeadlockError', (Exception,), {})
        frappe.whitelist = lambda **kwargs: lambda f: f
        frappe.conf = {'cc_email_booking_confirmation_enabled': 1}
        frappe.get_doc = lambda *args, **kwargs: doc
        frappe.sendmail = lambda **kwargs: calls.append(kwargs) or types.SimpleNamespace(name='Q')
        frappe.db = types.SimpleNamespace(savepoint=lambda *a: None, rollback=lambda **k: None, get_value=lambda *a, **k: 'Not Sent')
        audit = types.ModuleType('centrochange_core.security.audit')
        audit.atomic = lambda f: f
        audit.append = lambda *a, **k: None
        audit.internal_write = lambda *a, **k: nullcontext()
        guards = types.ModuleType('centrochange_core.security.guards')
        guards.require_manager = lambda: None
        lifecycle = types.ModuleType('centrochange_core.security.lifecycle')
        lifecycle.lock = lambda: None
        finance = types.ModuleType('centrochange_core.finance.guards')
        finance.require_synthetic = lambda: None
        modules = {'frappe': frappe, 'centrochange_core.security.audit': audit,
                   'centrochange_core.security.guards': guards, 'centrochange_core.security.lifecycle': lifecycle,
                   'centrochange_core.finance.guards': finance}
        with patch.dict(sys.modules, modules):
            spec = importlib.util.spec_from_file_location('confirmation_queue_replay_under_test', SOURCE)
            module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)
        self.assertEqual(module.deliver('C'), {'state': 'Pending', 'replay': False})
        self.assertEqual(module.deliver('C'), {'state': 'Pending', 'replay': True})
        self.assertEqual(doc.email_queue_id, 'Q')
        for status, expected in [('Error', 'Failed'), (None, 'Failed'), ('Not Sent', 'Pending'), ('Sent', 'Sent')]:
            frappe.db.get_value = lambda *a, **k: status
            self.assertEqual(module.deliver('C'), {'state': expected, 'replay': True})
        self.assertEqual(len(calls), 1)

    def test_empty_sendmail_result_is_not_recorded_as_successful_enqueue(self):
        doc = types.SimpleNamespace(state='Pending', attempts=0, recipient='test@example.invalid', message='demo', appointment='A', doctype='CC Booking Confirmation', name='C')
        def update(values):
            for key, value in values.items():
                setattr(doc, key, value)
            return doc
        doc.update = update
        doc.save = lambda **kwargs: doc
        frappe = types.ModuleType('frappe')
        frappe.QueryDeadlockError = type('QueryDeadlockError', (Exception,), {})
        frappe.whitelist = lambda **kwargs: lambda f: f
        frappe.conf = {'cc_email_booking_confirmation_enabled': 1}
        frappe.get_doc = lambda *args, **kwargs: doc
        frappe.sendmail = lambda **kwargs: None
        frappe.db = types.SimpleNamespace(savepoint=lambda *a: None, rollback=lambda **k: None)
        audit = types.ModuleType('centrochange_core.security.audit')
        audit.atomic = lambda f: f
        audit.append = lambda *a, **k: None
        audit.internal_write = lambda *a, **k: nullcontext()
        guards = types.ModuleType('centrochange_core.security.guards')
        guards.require_manager = lambda: None
        lifecycle = types.ModuleType('centrochange_core.security.lifecycle')
        lifecycle.lock = lambda: None
        finance = types.ModuleType('centrochange_core.finance.guards')
        finance.require_synthetic = lambda: None
        modules = {'frappe': frappe, 'centrochange_core.security.audit': audit,
                   'centrochange_core.security.guards': guards, 'centrochange_core.security.lifecycle': lifecycle,
                   'centrochange_core.finance.guards': finance}
        with patch.dict(sys.modules, modules):
            spec = importlib.util.spec_from_file_location('confirmation_empty_queue_under_test', SOURCE)
            module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)
        self.assertEqual(module.deliver('C')['state'], 'Failed')
        self.assertEqual(doc.state, 'Failed')

    def test_pending_already_queued_confirmation_does_not_enqueue_again(self):
        doc = types.SimpleNamespace(state='Pending', attempts=1, recipient='test@example.invalid', message='demo', appointment='A', doctype='CC Booking Confirmation', name='C')
        doc.update = lambda values: doc
        doc.save = lambda **kwargs: doc
        calls = []
        frappe = types.ModuleType('frappe')
        frappe.QueryDeadlockError = type('QueryDeadlockError', (Exception,), {})
        frappe.whitelist = lambda **kwargs: lambda f: f
        frappe.conf = {'cc_email_booking_confirmation_enabled': 1}
        frappe.get_doc = lambda *args, **kwargs: doc
        frappe.sendmail = lambda **kwargs: calls.append(kwargs)
        frappe.db = types.SimpleNamespace(savepoint=lambda *a: None)
        audit = types.ModuleType('centrochange_core.security.audit')
        audit.atomic = lambda f: f
        audit.append = lambda *a, **k: None
        audit.internal_write = lambda *a, **k: nullcontext()
        guards = types.ModuleType('centrochange_core.security.guards')
        guards.require_manager = lambda: None
        lifecycle = types.ModuleType('centrochange_core.security.lifecycle')
        lifecycle.lock = lambda: None
        finance = types.ModuleType('centrochange_core.finance.guards')
        finance.require_synthetic = lambda: None
        modules = {'frappe': frappe, 'centrochange_core.security.audit': audit,
                   'centrochange_core.security.guards': guards, 'centrochange_core.security.lifecycle': lifecycle,
                   'centrochange_core.finance.guards': finance}
        with patch.dict(sys.modules, modules):
            spec = importlib.util.spec_from_file_location('confirmation_under_test', SOURCE)
            module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)
        result = module.deliver('C')
        self.assertEqual(result, {'state': 'Pending', 'replay': True})
        self.assertEqual(calls, [])

if __name__ == '__main__':
    unittest.main()
