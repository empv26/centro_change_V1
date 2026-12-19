"""Pure period and settlement cases. See v1_role_acceptance for database and permission tests."""
from datetime import date
from decimal import Decimal
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch


class Record(dict):
    __getattr__ = dict.get


def invalid(message):
    raise ValueError(message)


def invoice(number, due, **extra):
    return Record(dict(name=number, currency='EUR', docstatus=1, grand_total=44,
                       outstanding_amount=due, party_label='Fittizio') | extra)


class RegisterTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        path = Path(__file__).parents[1]/'app/centrochange_core/centrochange_core/finance/invoice_register.py'
        spec = spec_from_file_location('invoice_register', path)
        cls.register = module_from_spec(spec)
        with patch.dict('sys.modules', {
            'frappe': SimpleNamespace(throw=invalid),
            'centrochange_core.finance.economics': SimpleNamespace(amount=lambda n: Decimal(str(n))),
            'centrochange_core.finance.native_reports': SimpleNamespace(MAX_ROWS=2000),
            'centrochange_core.operations.reporting': SimpleNamespace(safe_cell=str)
        }):
            spec.loader.exec_module(cls.register)

    def test_calendar_boundaries(self):
        self.assertEqual(self.register.interval('2024-02-01','2024-02-29')[1][-1],date(2024,2,29))
        for first,last in [('2026-02-29','2026-03-01'),('2026-02-15','2026-02-14'),
                           ('2026-01-01','2027-01-04'),('',None)]:
            with self.assertRaises(ValueError):
                self.register.interval(first,last)
        with self.assertRaises(ValueError):
            self.register.check_limit([None]*2001)

    def test_only_confirmed_invoices_count_towards_totals(self):
        rows = [invoice('1',0),invoice('2',24),invoice('3',44),invoice('4',0,docstatus=0),
                invoice('5',0,docstatus=2),invoice('6',-44,is_return=1),invoice('7',None),
                invoice('8',60),invoice('9',0,currency='USD')]
        selected, info = self.register.select(rows, '', 'all')
        self.assertEqual([r.settlement for r in selected],
                         ['paid','partial','open','draft','cancelled','credit','review','review','review'])
        self.assertEqual((info['count'],info['matches'],info['total'],info['due'],info['settled']),
                         (3,9,132,68,64))
        self.assertEqual(self.register.select(rows,'','due')[1]['count'],2)
        with self.assertRaises(ValueError):
            self.register.select(rows,'','unknown')

    def test_incoming_review_and_cancelled_have_no_due(self):
        rows = [Record(name='a',state='Cancelled'),Record(name='b',state='Needs Classification'),
                Record(name='c',state='Submitted',native=invoice('3','22.55'))]
        selected, info = self.register.select(rows,'','all',incoming=True)
        self.assertEqual([r.settlement for r in selected],['cancelled','review','partial'])
        self.assertEqual((info['count'],info['due'],info['settled']),(1,Decimal('22.55'),Decimal('21.45')))

    def test_only_authorized_patient_matches_augment_the_search(self):
        rows = [invoice('1',0),invoice('2',44)]
        self.assertEqual(self.register.select(rows,'alfa','all')[0],[])
        self.assertEqual(self.register.select(rows,'ALFA','all',patients={'2':['Alfa']})[0],[rows[1]])
        self.assertEqual(self.register.select(rows,'ittizio','all')[1]['matches'],2)
