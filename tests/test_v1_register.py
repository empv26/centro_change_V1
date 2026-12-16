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
                    continue
                self.assertIn(state,{'🟡 Da configurare','🟠 Da confermare',
                    '🔵 Integrazione esterna','🔴 Da completare'})
                for key in ('Responsabile','Informazione_richiesta','Conseguenza','Attivita_necessaria'):
                    self.assertTrue(row[key].strip(),key)
