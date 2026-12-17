"""Initialize Frappe's own CSRF protection before the first application action."""

import frappe
from frappe.sessions import get_csrf_token


def before_request():
    # Frappe 16 creates the session, then validates the login POST itself.
    # An on_session_creation hook would set the token too early for that POST.
    if frappe.session.user == "Guest" or frappe.session.data.get("csrf_token"):
        return
    request = frappe.request
    login = request.path == "/api/method/login" or (
        request.path in ("/", "/login", "/api/method") and frappe.form_dict.get("cmd") == "login"
    )
    if request.method not in ("GET", "HEAD", "OPTIONS") and not login:
        # A cookie issued before the upgrade must load a page before writing.
        frappe.throw("Ricarica la pagina prima di continuare.", frappe.CSRFTokenError)
    get_csrf_token()


def serialize_login(login_manager):
    """Serialize identical login forms before Frappe reads the user's credentials.

    Under MariaDB snapshot isolation, waiting until on_login is too late. Keep
    authentication, rate limiting, MFA and session creation entirely native.
    """
    from hashlib import sha256

    principal = frappe.form_dict.get("usr")
    if not isinstance(principal, str) or not principal.strip() or len(principal) > 320:
        return
    digest = sha256(principal.strip().casefold().encode()).hexdigest()
    lease = frappe.cache.lock(frappe.cache.make_key("cc-login:" + digest), timeout=30, blocking_timeout=5)
    if not lease.acquire():
        frappe.throw("Accesso già in corso. Riprova tra pochi secondi.", frappe.AuthenticationError)
    frappe.local.cc_login_lease = lease


def release_login(**kwargs):
    """Release on both success and failure. A crashed worker has a bounded lease."""
    from redis.exceptions import LockNotOwnedError

    lease = getattr(frappe.local, "cc_login_lease", None)
    if lease is not None:
        frappe.local.cc_login_lease = None
        try:
            lease.release()
        except LockNotOwnedError:
            pass
