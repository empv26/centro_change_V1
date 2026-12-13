"""Retained legacy threshold configuration is advisory under the #215 decision."""
import frappe
from centrochange_core.finance import professional_economics as economics
from centrochange_core.finance.receivables_acceptance import rejected


def checks(fixture):
    center, practitioner = fixture['center'], fixture['prac1']
    historical = economics.latest_expectations(center)
    assert historical
    for limit in (0, 1, 2, 5):
        key = 'synthetic-suggestion-' + str(limit)
        economics.configure_threshold(center, practitioner, limit, key, 'Test manager suggestion')
        assert economics.configure_threshold(center, practitioner, limit, key, 'Test replay')['replay']
        rejected(lambda:economics.configure_threshold(center, practitioner, limit + 1, key, 'Conflicting replay'))
        for appointment, old in historical.items():
            current = economics.latest_expectations(center)[appointment]
            assert frappe.db.get_value('CC Professional Expectation',old.name,'state') == old.state
            if old.state == 'OK':
                assert current.state == 'OK' and current.amount == old.amount
    for invalid in (-1, None, '1.5', True, '', 1.0, 2147483648):
        rejected(lambda:economics.configure_threshold(center, practitioner, invalid, 'invalid-'+str(invalid), 'Invalid count'))
    config=economics.threshold(practitioner)
    rejected(lambda:frappe.get_doc('CC Unpaid Threshold',config.name).save(ignore_permissions=True))
    for actor in (fixture['pro1'],fixture['pro2'],'accountant.cc-regression@example.invalid'):
        frappe.set_user(actor)
        rejected(lambda:economics.configure_threshold(center, practitioner, 50, 'unauthorized-'+actor, 'Role check'))
        if actor in (fixture['pro1'],fixture['pro2']):
            rejected(lambda:frappe.get_doc('CC Unpaid Threshold',config.name).check_permission('read'))
            rejected(lambda:frappe.get_list('CC Unpaid Threshold',pluck='name'))
    frappe.set_user('Administrator')
    return ['Threshold suggestions 0/1/2/5 preserve historical earnings; invalid counts, conflicting replay and unauthorized mutations denied']
