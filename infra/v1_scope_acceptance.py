"""Role and diagnostic checks in a disposable, isolated synthetic Frappe process."""
import logging
from types import SimpleNamespace
from unittest.mock import patch

import frappe
from centrochange_core.finance.guards import require_synthetic
from centrochange_core.operations.workspace import patient_history
from centrochange_core.scheduling.booking import book
from centrochange_core.security import diagnostics
from centrochange_core.security.dev_acceptance import synthetic_test
from centrochange_core.security.lifecycle import set_assignment
from centrochange_core.uat.demo import HistoricalClock


def _diagnostics():
    marker = 'SYNTHETIC CONFIDENTIAL TEST'
    for method in ('operations.directors.provision','operations.mail_templates.save','finance.documents.readiness'):
        name = 'centrochange_core.'+method
        for path,command in [('/api/method/'+name,None),('/',name)]:
            with patch.object(frappe.local,'request',SimpleNamespace(path=path),create=True), patch.dict(
                    frappe.local.form_dict,cmd=command):
                assert diagnostics.sensitive_request()
                doc = frappe.get_doc(dict(doctype='Error Log',method=marker,error=marker,
                                          metadata=marker,fingerprint='synthetic'))
                doc.insert(ignore_permissions=True)
                assert marker not in str(frappe.get_doc('Error Log',doc.name).as_dict())
                record = logging.LogRecord('frappe',logging.ERROR,'',0,marker,(),None)
                diagnostics.ConfidentialLogFilter().filter(record)
                assert marker not in record.getMessage()


def _shared():
    import csv
    from datetime import timedelta
    from decimal import Decimal
    from io import StringIO
    from centrochange_core.finance import bridge, patient_billing, patient_reporting
    from centrochange_core.operations import lifecycle

    reason = 'Verifica intestatario condiviso sintetico'
    primary = frappe.db.get_value('Patient',{'uid':'V1-SYNTH-0'},'name')
    doc = frappe.get_doc('Patient Appointment',{'patient':primary})
    center = doc.cc_center
    customer = frappe.db.get_value('Patient',primary,'customer')
    second = frappe.get_doc(dict(doctype='Patient',first_name='Test cointestatario',
                               uid='V1-SHARED',sex='Female',invite_user=0)).insert().name
    set_assignment(second,center,doc.practitioner,1,reason)
    bridge.map_patient(second,center,reason,customer)
    selected = []
    with patch('centrochange_core.scheduling.booking.datetime',HistoricalClock):
        for i, patient in enumerate((primary,second)):
            selected.append(book(patient,doc.practitioner,center,doc.appointment_type,'2026-11-26',
                f'{14+i}:00:00',f'shared-synth-{i}',reason)['name'])
    frappe.flags.cc_test_clock = lifecycle.start_utc(frappe.get_doc('Patient Appointment',selected[-1]))+timedelta(hours=1)
    lifecycle.close_day(center,'2026-11-26',[dict(appointment=n,performed=1,paid=0) for n in selected],reason)
    mode = frappe.db.get_single_value('CC Finance Settings','receipt_mode')
    args = (primary,center,'payment_and_invoice',selected,'shared-synth-ar',reason,'2026-11-26',mode,
            [dict(appointment=n,amount=v) for n,v in zip(selected,(20,24))])
    invoice = patient_billing.process(*args)['invoice']
    assert patient_billing.process(*args)['replay']
    window = (center,'2026-11-01','2026-11-30')
    for patient in (primary,second):
        view = patient_reporting.patient_view(*window,patient=patient)
        assert view['shared'] and view['counts']['sessions']==3
        assert view['totals']['invoiced']==132 and view['totals']['collected']==44
        assert view['totals']['outstanding']==88
        patient_reporting.patient_export(*window,patient=patient)
        rows = list(csv.reader(StringIO(frappe.response.filecontent)))[1:]
        assert len([r for r in rows if r[:2]==['Fatturato',invoice]])==1
        for kind, expected in [('Fatturato',132),('Incasso',44),('Residuo',88)]:
            assert sum(Decimal(r[4]) for r in rows if r[0]==kind)==expected, kind


def _history():
    a = frappe.get_all('Patient Appointment',filters={'cc_price_snapshot':44},
                       fields=['patient','cc_center','practitioner','appointment_type'],page_length=1)[0]
    other = frappe.db.get_value('Patient Appointment',{'cc_center':a.cc_center,
        'practitioner':['!=',a.practitioner],'cc_price_snapshot':44},'practitioner')
    assert other
    set_assignment(a.patient,a.cc_center,other,1,'Verifica storico isolato')
    with patch('centrochange_core.scheduling.booking.datetime',HistoricalClock):
        book(a.patient,other,a.cc_center,a.appointment_type,'2026-11-18','14:00:00',
             'scope-hist-synth','Verifica storico isolato')
    manager = frappe.db.get_value('User',{'email':['like','cc-http-%-m@example.invalid']},'name')
    assert manager and manager != 'Administrator' and 'CC Manager' in frappe.get_roles(manager)
    frappe.set_user(manager)
    assert patient_history(a.patient,a.cc_center,page=1,page_length=1)['total_pages']==2
    for hp in [other,a.practitioner]:
        frappe.set_user(frappe.db.get_value('Healthcare Practitioner',hp,'user_id'))
        data=patient_history(a.patient,a.cc_center,page=2,page_length=1)
        assert data['total_appointments']==data['total_pages']==data['page']==1
        assert data['appointments'][0].practitioner==hp


@synthetic_test
def run():
    require_synthetic()
    if (frappe.session.user != 'Administrator' or frappe.conf.get('mute_emails') != 1
            or frappe.db.count('Email Account') or frappe.conf.get('cc_email_booking_confirmation_enabled')
            or frappe.db.count('Branch')!=2 or frappe.db.count('Patient Appointment')!=25
            or not frappe.db.exists('Patient',{'uid':'V1-SYNTH-0'})):
        raise RuntimeError('Isolated synthetic monthly fixture required')
    previous = frappe.flags.get('cc_test_clock')
    try:
        frappe.db.savepoint("shared_synth")
        _shared()
        frappe.db.rollback(save_point="shared_synth")
        frappe.flags.cc_test_clock=previous
        _history()
        frappe.set_user("Administrator")
        _diagnostics()
    finally:
        frappe.flags.cc_test_clock=previous
        frappe.set_user('Administrator')
        frappe.db.rollback()
    return dict(redactions=6,shared_outstanding=88,manager=2,each_professional=1,rollback=True)
