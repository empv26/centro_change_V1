"""The V1 operational layer never replaces scope, technical evidence or Owner gates."""
import csv
from pathlib import Path
import unittest


class OperationalRegister(unittest.TestCase):
    def test_scoped_actions_and_ownership(self):
        path = Path(__file__).resolve().parents[1] / 'docs/qa/FUNCTIONAL-COVERAGE-DETAIL.csv'
        with path.open(encoding='utf-8', newline='') as stream:
            rows = list(csv.DictReader(stream))
        self.assertEqual(len(rows),110)
        self.assertEqual(len({r['ID'] for r in rows}),110)
        for row in rows:
            with self.subTest(requirement=row['ID']):
                self.assertNotIn(None,row)
                self.assertTrue(all(row.get(k) for k in ('ID','Scope','Stato','Stato_consolidamento')))
                state=row['Stato_operativo']
                if 'APPROVATO' not in row['Scope'] and row['Scope']!='DA_VALIDARE':
                    if state=='🔵 Integrazione esterna':
                        self.assertIn(row['ID'],{'CC-CAP-048','CC-CAP-049','CC-ACT-028','CC-ACT-029'})
                    else:
                        self.assertEqual(state,'— Fuori perimetro')
                        continue
                self.assertTrue(row['Evidenza_V1'])
                if state=='🟢 Completato':
                    self.assertTrue(row['Prova_puntuale'])
                    for key in ('Responsabile','Informazione_richiesta','Conseguenza','Attivita_necessaria'):
                        self.assertFalse(row[key].strip(),key)
                    continue
                self.assertIn(state,{'🟡 Da configurare','🟠 Da confermare',
                    '🔵 Integrazione esterna','🔴 Da completare'})
                for key in ('Responsabile','Informazione_richiesta','Conseguenza','Attivita_necessaria'):
                    self.assertTrue(row[key].strip(),key)

    def test_configuration_review(self):
        path = Path(__file__).resolve().parents[1] / "docs/qa/FUNCTIONAL-COVERAGE-DETAIL.csv"
        with path.open(encoding="utf-8", newline="") as stream:
            rows = list(csv.DictReader(stream))
        # The 19 yellow and 16 orange rows at d55bab3, independent of today's color.
        groups = {
            "CAP": "002 003 006.a 007 009 011 012 029 035 036 041 042 044 045 047",
            "EXT": "008 009 010 012 022",
            "ACT": "008 009 010 011 012 013 018 019 020 021 022 023 024 027 030",
        }
        reviewed = {f"CC-{group}-{i}" for group, ids in groups.items() for i in ids.split()}
        for row in rows:
            with self.subTest(requirement=row["ID"]):
                fields = [row[k].strip() for k in (
                    "Dati_disponibili", "Applicazione_verificata", "Fonte_configurazione")]
                if row["ID"] in reviewed:
                    self.assertTrue(all(fields))
                self.assertNotRegex(" ".join(fields), r"(?i)@|https?://|meet\.google|docs\.google")
