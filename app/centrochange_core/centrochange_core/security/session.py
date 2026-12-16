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
