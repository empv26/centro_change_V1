"""Transactional template checks on an isolated synthetic Site with muted email."""
import frappe
from centrochange_core.operations import mail_templates as templates
from centrochange_core.finance.guards import require_synthetic


def run():
    require_synthetic()
    if (frappe.session.user != 'Administrator' or frappe.conf.mute_emails != 1
            or frappe.db.count('Email Account') or frappe.conf.get('cc_email_booking_confirmation_enabled')):
        raise RuntimeError('Isolated synthetic site required')
    messages = frappe.db.count('Communication')
    queue = frappe.db.count('Email Queue')
    try:
        models = templates.catalog()
        assert len(models) == 8
        for model in models:
            kind = model['kind']
            assert not model['version']
            body = 'Test & prova. ' + model['body']
            assert '[[' not in templates.preview(kind, body)
            saved = templates.save(kind,body,'','Prova modello')
            assert saved['version'] and saved['body'] == body
            assert templates.save(kind,body,'','Prova modello') == saved
            assert len(templates.history(kind)) == 1
            for invalid in [body+' {{ secret }}', '<em>'+body, '[[non_valida]]', '']:
                try:
                    templates.preview(kind,invalid)
                except frappe.ValidationError:
                    pass
                else:
                    raise AssertionError('Unexpected template accepted')
            try:
                templates.save(kind,body+' A','','Scrittura obsoleta')
            except frappe.ValidationError:
                pass
            else:
                raise AssertionError('Stale write accepted')
            updated = templates.save(kind,body+' B',saved['version'],'Seconda prova')
            assert updated['version'] != saved['version'] and len(templates.history(kind)) == 2
            assert not templates.simulate(kind,updated['version'])['replay']
            assert templates.simulate(kind,updated['version'])['replay']
            assert len(templates.history(kind)) == 3
        assert frappe.db.count('Communication')==messages+8
        assert '19/12/2026' in templates.confirmation('online','19/12/2026','14:00','Direzione')
        frappe.set_user('Guest')
        for action,args in [(templates.catalog,()),(templates.simulate,('reset','')),(templates.save,('reset','non valido','','motivo')),
                            (templates.preview,('admin','test')),(templates.history,('online',))]:
            try:
                action(*args)
            except frappe.PermissionError:
                pass
            else:
                raise AssertionError('Guest access')
        assert frappe.db.count('Email Queue') == queue
    finally:
        frappe.set_user('Administrator')
        frappe.db.rollback()
    assert frappe.db.count('Communication')==messages
    assert all(not m['version'] for m in templates.catalog())
    return {'models':len(models),'queue_delta':0,'rollback':True}
