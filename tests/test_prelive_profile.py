"""Accounting scope tests independent of the Frappe database."""
import importlib.util
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

SOURCE = Path(__file__).resolve().parents[1] / 'app/centrochange_core/centrochange_core/finance/guards.py'


class LocalAccountingTests(unittest.TestCase):
    def setUp(self):
        self.settings = SimpleNamespace(company='TEST', fiscal_configuration_verified=1,
                                        simulation_only=1, sales_tax_template='T')
        self.conf = {'cc_synthetic_dev': 0, 'cc_operational_company': 'TEST'}
        self.db = Mock()
        self.db.get_single_value.return_value = 'TEST'
        self.db.get_value.side_effect = lambda dt, center, field: {
            'cc_company': 'TEST', 'cc_cost_center': 'C'
        }[field] if center == 'A' else None
        self.db.exists.return_value = True
        frappe = SimpleNamespace(conf=self.conf, db=self.db, PermissionError=PermissionError,
                                 get_doc=lambda _: self.settings, throw=Mock(side_effect=PermissionError))
        modules = {'frappe': frappe, 'centrochange_core.dev_bootstrap': SimpleNamespace(COMPANY='DEMO'),
                   'centrochange_core.security.guards': Mock()}
        self.enterContext(patch.dict(sys.modules, modules))
        spec = importlib.util.spec_from_file_location('prelive_guards', SOURCE)
        self.guards = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.guards)

    def test_explicit_local_scope_does_not_open_demo_or_provider_apis(self):
        self.assertEqual(self.guards.require_receivables('A'), 'TEST')
        self.assertEqual(self.guards.receivable_profile(), 'LOCAL_ONLY')
        self.assertRaises(PermissionError, self.guards.require_synthetic)
        self.assertRaises(PermissionError, self.guards.require_receivables, 'B')
        for value in ('DEMO', 'OTHER', '', None):
            with patch.dict(self.conf, cc_operational_company=value):
                self.assertRaises(PermissionError, self.guards.require_receivables, 'A')
        self.conf.clear()
        self.assertRaises(PermissionError, self.guards.require_receivables, 'A')

    def test_missing_validation_or_wrong_context_is_rejected(self):
        for key, value in [('simulation_only', 0), ('fiscal_configuration_verified', 0),
                           ('sales_tax_template', ''), ('company', 'OTHER')]:
            with patch.object(self.settings, key, value):
                self.assertRaises(PermissionError, self.guards.require_receivables, 'A')
        self.db.exists.side_effect = lambda dt, filters: dt != 'Cost Center'
        self.assertRaises(PermissionError, self.guards.require_receivables, 'A')

    def test_demo_cannot_select_an_operational_company(self):
        self.conf['cc_synthetic_dev'] = 1
        self.assertEqual(self.guards.require_receivables('A'), 'DEMO')
        self.assertEqual(self.guards.receivable_profile(), 'SYNTHETIC_UNVERIFIED')

    def test_posting_requires_every_original_session_in_scope(self):
        check = self.guards.require_session_scope
        self.db.get_values.return_value = ['A']
        self.assertRaises(PermissionError, check, 'S', 'TEST', ['A', 'B'], patient='P')
        self.db.get_values.assert_called_with('Patient Appointment', filters={
            'name': ['in', ['A', 'B']], 'company': 'TEST', 'cc_center': 'S',
            'cc_currency_snapshot': 'EUR', 'patient': 'P',
        }, fieldname='name', pluck=True, for_update=True)
        self.assertRaises(PermissionError, check, 'S', 'TEST', [], practitioner='DR')
        check('S', 'TEST', ['A'], practitioner='DR')
        self.assertEqual(self.db.get_values.call_args.kwargs['filters']['practitioner'], 'DR')

    def test_payables_need_a_separate_opt_in_and_the_stored_context(self):
        check = self.guards.require_payable_context
        for flag in (None, '1', 0):
            with patch.dict(self.conf, cc_operational_payables=flag):
                self.assertRaises(PermissionError, check, 'A', 'TEST', 'LOCAL_ONLY')
        self.conf['cc_operational_payables'] = 1
        check('A', 'TEST', 'LOCAL_ONLY')
        for args in [('B','TEST','LOCAL_ONLY'), ('A','OTHER','LOCAL_ONLY'),
                     ('A','TEST','SYNTHETIC_UNVERIFIED'), ('A','TEST','')]:
            self.assertRaises(PermissionError, check, *args)
        self.settings.simulation_only = 0
        self.assertRaises(PermissionError, check, 'A', 'TEST', 'LOCAL_ONLY')
