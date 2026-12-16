"""Supported model/logging extensions keep confidential request bodies out of diagnostics."""
import json
import logging
import frappe


def sensitive_request():
    if frappe.flags.get('cc_confidential_request'):
        return True
    request=getattr(frappe.local,'request',None)
    path=getattr(request,'path','')
    confidential_methods = (
        'frappe.core.doctype.user.user.update_password',
        'centrochange_core.operations.profiles.practitioner_create',
        'centrochange_core.operations.profiles.practitioner_regenerate_access',
        'centrochange_core.operations.profiles.practitioner_change_login_email',
        'centrochange_core.operations.directors.provision',
        'centrochange_core.operations.notes.add_note',
        'centrochange_core.operations.mail_templates.',
        'centrochange_core.finance.documents.readiness',
        'centrochange_core.finance.incoming',
        'centrochange_core.finance.sdi',
        'centrochange_core.finance.ts',
        'centrochange_core.finance.fiscal',
    )
    command = (getattr(frappe.local,'form_dict',{}) or {}).get('cmd')
    if any(method in path for method in confidential_methods) or (
            isinstance(command, str) and command.startswith(confidential_methods)):
        return True
    # API payloads can encode native documents as JSON. Do not retain clinical request bodies.
    return 'CC Private Note' in json.dumps(getattr(frappe.local,'form_dict',{}) or {},default=str) or 'CC%20Private%20Note' in path or 'CC Private Note' in path


class ConfidentialLogFilter(logging.Filter):
    def filter(self,record):
        if sensitive_request():
            record.msg='Confidential request diagnostic redacted; inspect sanitized Error Log fingerprint.'
            record.args=()
            record.exc_info=None
            record.exc_text=None
            record.stack_info=None
        return True


def before_request():
    frappe.flags.cc_confidential_request=sensitive_request()
    logger=frappe.logger(with_more_info=True)
    for handler in logger.handlers:
        if not any(isinstance(item,ConfidentialLogFilter) for item in handler.filters):
            # Runs after the native SiteContextFilter which adds Form Dict.
            handler.addFilter(ConfidentialLogFilter())


def redact(doc):
    if sensitive_request():
        doc.error='Confidential operation failed. Request, body and local variables redacted.'
        doc.method='Confidential operation'
        doc.metadata=frappe.as_json({'redacted':True,'fingerprint':doc.fingerprint})
        doc.reference_doctype=None
        doc.reference_name=None


class ErrorLogMixin:
    def deferred_insert(self):
        redact(self)
        return super().deferred_insert()

    def before_insert(self):
        redact(self)
        parent=getattr(super(),'before_insert',None)
        if parent:
            return parent()
