"""Offline failure checks for the complete image/source parity gate."""
import json
import importlib.util
from pathlib import Path
import tempfile
import unittest

ROOT = Path(__file__).resolve().parent.parent
SPEC = importlib.util.spec_from_file_location('full_stack_gate', ROOT / 'infra/verify_full_single_stack.py')
gate = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(gate)


class FullStackPackageTests(unittest.TestCase):
    def test_approved_backend_and_premium_files_are_exact(self):
        manifest = json.loads((ROOT / gate.MANIFEST).read_text())
        gate.check_source(ROOT, manifest)
        self.assertIn('centrochange_core/finance/receivables.py', manifest['files'])
        self.assertIn('centrochange_core/catalog.py', manifest['files'])
        self.assertIn('centrochange_core/uat/display.py', manifest['files'])
        self.assertIn('centrochange_core/hooks.py', manifest['files'])

    def test_changed_manifest_is_rejected(self):
        manifest = gate.source_manifest(ROOT)
        manifest['files']['centrochange_core/catalog.py'] = '0' * 64
        with self.assertRaisesRegex(RuntimeError, 'mismatch'):
            gate.check_source(ROOT, manifest)

    def test_source_inventory_rejects_added_removed_and_linked_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name in ('frontend/premium/package-lock.json', 'infra/install_site.sh'):
                target = root / name
                target.parent.mkdir(parents=True)
                target.write_bytes((ROOT / name).read_bytes())
            app = root / gate.APP
            app.mkdir(parents=True)
            original = app / 'original.py'
            original.write_text("answer = 42\n")
            manifest = gate.source_manifest(root)
            extra = app / 'extra.py'
            extra.write_text("answer = 7\n")
            with self.assertRaisesRegex(RuntimeError, 'mismatch'):
                gate.check_source(root, manifest)
            extra.unlink()
            original.unlink()
            with self.assertRaisesRegex(RuntimeError, 'mismatch'):
                gate.check_source(root, manifest)
            original.symlink_to(root / 'infra/install_site.sh')
            with self.assertRaisesRegex(RuntimeError, 'Unexpected link'):
                gate.source_manifest(root)

    def test_missing_image_file_is_rejected(self):
        manifest = gate.source_manifest(ROOT)
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaisesRegex(RuntimeError, 'missing/drifted'):
                gate.check_image(Path(tmp), manifest)


if __name__ == '__main__':
    unittest.main()
