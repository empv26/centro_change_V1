"""Offline checks for the disposable rehearsal contract."""
import importlib.util
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

INFRA = Path(__file__).resolve().parents[1] / 'infra'
with patch.object(sys, 'path', [str(INFRA), *sys.path]):
    spec = importlib.util.spec_from_file_location('demo', INFRA / 'v1_demo.py')
    demo = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(demo)


class DemoProfile(unittest.TestCase):
    def test_defaults_and_split_sites(self):
        for shifts in ({}, {'0':{'0':[[0,'08:00','13:00'],[2,'09:00','17:00']],
                                '1':[[1,'14:00','17:00']]}}):
            profile = dict(percentage=50, shifts=shifts)
            self.assertEqual(demo.validate(profile),profile)

    def test_rejects_personal_fields_and_invalid_slots(self):
        for profile in (dict(percentage=50,shifts={},email='dummy'),
                        dict(percentage=True,shifts={}),dict(percentage=101,shifts={}),
                        dict(percentage=50,shifts={'23':{}}),
                        dict(percentage=50,shifts={'2':{'1':[[1,'09:00','12:00']]}}),
                        dict(percentage=50,shifts={'1':{'1':[[0,'10:00','13:00'],[5,'08:00','11:00']]}}),
                        dict(percentage=50,shifts={'0':{'0':[[0,'08:00','16:00'],[2,'09:00','16:00']],
                                                        '1':[[0,'10:00','11:00']]}})):
            with self.assertRaises(ValueError):
                demo.validate(profile)
        for slot in ([6,'09:00','15:00'],[1,'13:00','13:30'],[1,'11:00','10:00'],
                     [1,'08:60','12:00'],[1,'05:00','13:00'],[1,'08:00','22:00']):
            with self.assertRaises(ValueError):
                demo.validate(dict(percentage=50,shifts={'2':{'0':[slot]}}))

    def test_subprocess_failure_does_not_log_private_input(self):
        with patch.object(demo.subprocess,'run') as command:
            command.return_value.stderr=b'private synthetic contents'
            command.return_value.returncode=1
            with self.assertRaises(RuntimeError) as outcome:
                demo.docker('exec','synthetic',data=b'private synthetic contents')
            self.assertNotIn('private',str(outcome.exception))
