"""Compatibility URL for the single Premium Finance workspace."""
import frappe
from centrochange_core.finance.guards import allowed

no_cache = True


def get_context(context):
    if frappe.session.user == 'Guest':
        frappe.local.flags.redirect_location = '/login?redirect-to=/finanza'
        raise frappe.Redirect
    if not allowed():
        frappe.throw('Non hai accesso alla Finanza.', frappe.PermissionError)
    frappe.local.flags.redirect_location = '/premium#Finanza'
    raise frappe.Redirect
