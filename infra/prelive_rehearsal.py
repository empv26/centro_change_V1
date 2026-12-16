"""Transactional rehearsal for a disposable synthetic Site. No external files or commits.

Run in a fresh connected console as Administrator. Supply a test center, professional,
service and two available future slots. Only fabricated records are accepted here.
"""
from datetime import timedelta

import frappe
from centrochange_core.operations import profiles, workspace
from centrochange_core.scheduling.booking import book


def rehearse(center, practitioner, service, day, first='09:00', second='10:00'):
    if (frappe.session.user != 'Administrator' or frappe.conf.get('cc_synthetic_dev') != 1
            or frappe.conf.get('mute_emails') != 1 or frappe.db.count('Email Account')
            or frappe.conf.get('cc_presentation_intake') or not center.startswith('SYNTHETIC ')
            or not service.startswith('SYNTHETIC ')):
        raise RuntimeError('Disposable synthetic fixture required')
    today = frappe.utils.getdate()
    if not today < frappe.utils.getdate(day) <= today + timedelta(days=120):
        raise ValueError('Use an available future day within 120 days')
    reason = 'Prova di migrazione isolata'
    doctypes = ('Patient', 'Customer', 'CC Patient Assignment', 'Patient Appointment',
                'CC Audit Event', 'Sales Invoice', 'Payment Entry', 'Email Queue')

    def counts():
        return {dt: frappe.db.count(dt) for dt in doctypes}

    def reject(fn):
        try:
            fn()
        except (frappe.ValidationError, frappe.PermissionError):
            return
        raise AssertionError('Invalid import accepted')

    def intake(source, surname, **payer):
        return workspace.create_patient(center, 'SYNTHETIC', 'Female', 'SYNTHETIC-MIG-' + source,
            practitioner, 'migration-patient-' + source, reason, last_name=surname, **payer)

    def visit(source, patient, time):
        return book(patient, practitioner, center, service, day, time, 'migration-visit-' + source, reason)

    before = counts()
    try:
        # Source keys, never names or email, correlate the two input tables.
        primary = intake('001', 'Alfa')
        customer = frappe.db.get_value('Patient', primary['name'], 'customer')
        assert customer
        existing = dict(payer_mode='existing', payer_customer=customer)
        linked = intake('002', 'Beta', **existing)
        assert frappe.db.get_value('Patient', linked['name'], 'customer') == customer
        payer = dict(payer_mode='new', payer_first_name='SYNTHETIC', payer_last_name='Gamma',
                     payer_tax_id='SYNTHETIC-THIRD')
        third = intake('003', 'Delta', **payer)
        assert not any(row['replay'] for row in (primary, linked, third))
        assert intake('001', 'Alfa')['replay'] and intake('002', 'Beta', **existing)['replay']
        assert intake('003', 'Delta', **payer)['replay']
        reject(lambda: intake('001', 'Modificato'))
        assert any(row['name'] == customer for row in profiles.fiscal_payers(center, customer))
        args = dict(center=center, name=third['name'], payer_mode='existing', payer_customer=customer,
                    expected_version=str(frappe.db.get_value('Patient', third['name'], 'modified')),
                    request_key='migration-payer-003', reason=reason)
        save = profiles.patient_fiscal_payer_save
        reject(lambda: save(**{**args, 'request_key': ' '}))
        assert not save(**args)['replay'] and save(**args)['replay']
        reject(lambda: save(**{**args, 'reason': 'Causale diversa'}))
        unchanged = {**args, 'request_key': 'migration-confirm-003',
                     'expected_version': str(frappe.db.get_value('Patient', third['name'], 'modified'))}
        assert not save(**unchanged)['replay'] and save(**unchanged)['replay']
        reject(lambda: save(**{**unchanged, 'reason': 'Causale diversa'}))
        for key, row, time in [('A', primary, first), ('B', linked, second)]:
            entry = visit(key, row['name'], time)
            replay = visit(key, row['name'], time)
            assert not entry['replay'] and replay == {'name': entry['name'], 'replay': True}
        reject(lambda: visit('C', third['name'], first))
        reject(lambda: save(**{**args, 'name': linked['name'], 'request_key': 'migration-history',
                               'expected_version': str(frappe.db.get_value('Patient', linked['name'], 'modified'))}))
        after = counts()
        for dt, delta in [('Patient', 3), ('Customer', 2), ('Patient Appointment', 2),
                          ('Sales Invoice', 0), ('Payment Entry', 0), ('Email Queue', 0)]:
            assert after[dt] == before[dt] + delta, dt
    finally:
        # Dedicated console transaction, including all registered callbacks.
        frappe.db.rollback()
    assert counts() == before
    return {'patients': 3, 'appointments': 2, 'replay': True, 'rejected': 6, 'rollback': True}
