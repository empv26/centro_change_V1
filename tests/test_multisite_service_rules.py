from datetime import time
from decimal import Decimal
import importlib.util
from pathlib import Path
import unittest

PATH = Path(__file__).resolve().parents[1] / "app/centrochange_core/centrochange_core/service_rules.py"
spec = importlib.util.spec_from_file_location("cc_service_rules", PATH)
rules = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rules)


class ServiceRulesTest(unittest.TestCase):
    def test_configurable_duration_price_and_color(self):
        self.assertEqual(rules.service_values("45", "39.00", "#db76aa"), (45, Decimal("39"), "#DB76AA"))
        self.assertEqual(rules.service_values(55, "0.00", "#FFFFFF")[:2], (55, Decimal("0")))

    def test_invalid_tariffs_are_not_rounded_or_coerced(self):
        for price in ("NaN", "Infinity", "", -1, "1.001", "0.001", "1e10"):
            with self.subTest(price=price), self.assertRaises(ValueError):
                rules.service_values(45, price, "#FFFFFF")
        for duration in (0, 1441, 1.5, True):
            with self.subTest(duration=duration), self.assertRaises(ValueError):
                rules.service_values(duration, 44, "#FFFFFF")
        with self.assertRaises(ValueError):
            rules.service_values(45, 44, "red")

    def test_known_bool_states_only(self):
        self.assertEqual([rules.check(x) for x in (False, True, "0", "1")], [0, 1, 0, 1])
        for bad in (None, {}, "", 2):
            with self.assertRaises(ValueError):
                rules.check(bad)

    def test_opening_intervals(self):
        rows = [{"weekday": 6, "start": "14:00", "end": "18:00"},
                {"weekday": "6", "start": "09:00", "end": "13:00"}]
        self.assertEqual(rules.opening_hours(rows), [(6, time(9), time(13)), (6, time(14), time(18))])
        self.assertEqual(rules.opening_hours([]), [])
        for bad in ({**rows[1], "end": "15:00"}, {**rows[1], "weekday": -1},
                    {**rows[1], "start": "8:00"}, {**rows[1], "start": "13:00"}):
            with self.subTest(row=bad), self.assertRaises(ValueError):
                rules.opening_hours([bad, rows[0]])
