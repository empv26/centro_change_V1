"""Contract of the Centro Change before_request hook, after Frappe login."""
import importlib.util
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

MODULE = Path(__file__).resolve().parents[1] / "app/centrochange_core/centrochange_core/security/session.py"


class LoginSession(unittest.TestCase):
    def setUp(self):
        self.generate = Mock()
        self.session = SimpleNamespace(user="test@example.invalid", data={})
        self.request = SimpleNamespace(path="/api/method/login", method="POST")
        self.form = {}
        frappe = SimpleNamespace(session=self.session, request=self.request, form_dict=self.form,
            throw=Mock(side_effect=PermissionError), CSRFTokenError=PermissionError)
        modules = {"frappe": frappe, "frappe.sessions": SimpleNamespace(get_csrf_token=self.generate)}
        ctx = patch.dict(sys.modules, modules)
        ctx.start()
        self.addCleanup(ctx.stop)
        spec = importlib.util.spec_from_file_location("cc_session_test", MODULE)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        self.guard = module.before_request

    def test_native_token_on_cookie_login(self):
        self.guard()
        self.generate.assert_called_once_with()

    def test_guest_login_and_existing_token_are_untouched(self):
        self.session.user = "Guest"
        self.guard()
        self.session.user = "test@example.invalid"
        self.session.data["csrf_token"] = "already-initialized"
        self.request.path = "/api/method/centrochange_core.operations.notes.add_note"
        self.guard()
        self.generate.assert_not_called()

    def test_old_session_needs_refresh_before_writing(self):
        self.request.path = "/api/method/centrochange_core.operations.notes.add_note"
        for verb in ("POST", "PUT", "DELETE", "PATCH"):
            self.request.method = verb
            with self.assertRaises(PermissionError):
                self.guard()
        self.generate.assert_not_called()
        self.request.method = "GET"
        self.guard()
        self.generate.assert_called_once_with()

    def test_form_login(self):
        self.request.path = "/"
        self.form["cmd"] = "login"
        self.guard()
        self.generate.assert_called_once_with()


class SyntheticClient(unittest.TestCase):
    def test_scoped_header_not_forwarded_on_redirect(self):
        import urllib.request
        helper = MODULE.parents[4] / "infra/security_acceptance.py"
        spec = importlib.util.spec_from_file_location("cc_http_session", helper)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        base = "http://centrochange.local"
        handler = module._CsrfHeader(base, "fixture")
        for url, method, expected in (
                (base+"/api/resource/Patient", "POST", True),
                (base+"/api/resource/Patient", "GET", False),
                (base+"/premium", "POST", False),
                (base+".invalid/api/resource/Patient", "POST", False)):
            with self.subTest(method=method, url=url):
                request = handler.http_request(urllib.request.Request(url,method=method))
                self.assertEqual(request.has_header("X-frappe-csrf-token"), expected)
                self.assertNotIn("X-frappe-csrf-token",request.headers)
