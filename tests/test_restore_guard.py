"""Regression cases for disconnected checkpoint rehearsals."""
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "infra"))
import verify_isolated_restore as restore


class RestoreGuardTests(unittest.TestCase):
    def test_image_tag_refused_before_docker(self):
        with patch.object(restore, "command", side_effect=AssertionError("unexpected Docker call")):
            with self.assertRaisesRegex(ValueError, "immutable"):
                with restore.disconnected("mariadb:latest", {}, ([], [])):
                    self.fail("container should never be created")

    def test_reject_partial_backup(self):
        with self.assertRaisesRegex(ValueError, "Partial"):
            restore.dump_evidence(b"-- Partial Backup of Frappe Site")

    def test_detect_row_or_schema_drift(self):
        baseline = (b"CREATE TABLE `t` (\n  `x` int(11)\n) ENGINE=InnoDB;\n"
                    b"INSERT INTO `t` VALUES (1),(2);\n")
        original = restore.dump_evidence(baseline)
        self.assertNotEqual(original, restore.dump_evidence(baseline.replace(b"(2)", b"(3)")))
        self.assertNotEqual(original, restore.dump_evidence(baseline.replace(b"int(", b"bigint(")))
