"""Role and multisite appointment acceptance on the disposable presentation CI database."""
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
import logging
import frappe

from centrochange_core.operations.notes import add_note
from centrochange_core.operations.profiles import patient_detail, patients
from centrochange_core.operations.workspace import agenda, agenda_slots, patient_history, patient_search
from centrochange_core.scheduling.availability import create_absence, set_schedule
from centrochange_core.scheduling.booking import book, reschedule
from centrochange_core.security.lifecycle import reassign, set_assignment
from centrochange_core.service_settings import save_center, save_service, settings


def denied(operation, errors=(frappe.PermissionError,)):
    try:
        operation()
    except errors:
        return
    raise AssertionError('Expected operation to be denied')


def run():
    reason = 'Collaudo multisede isolato'
    actors = {name: name + '@presentation.example.invalid' for name in
              ('marco.direzione', 'francesca.direzione', 'giulia.moretti', 'andrea.ricci')}
    first_user, second_user = actors['giulia.moretti'], actors['andrea.ricci']
    first, second = [frappe.db.get_value('Healthcare Practitioner', {'user_id': user}, 'name')
                     for user in (first_user, second_user)]
    center = frappe.db.get_value('CC Public Booking Route', 'Marco', 'center')
    assert first and second and center
    candidates = frappe.get_all('CC Patient Assignment',
        filters={'center': center, 'practitioner': first, 'active': 1}, pluck='patient')
    patient = next(name for name in candidates if not frappe.db.exists('CC Patient Assignment',
        {'center': center, 'practitioner': second, 'active': 1, 'patient': name}))
    secretary = 'segreteria.qa211@presentation.example.invalid'
    frappe.get_doc({'doctype': 'User', 'email': secretary, 'first_name': 'Segreteria',
                    'last_name': 'Collaudo', 'enabled': 1, 'send_welcome_email': 0,
                    'roles': [{'role': 'CC Manager'}]}).insert(ignore_permissions=True)
    date = datetime.now(ZoneInfo('Europe/Rome')).date() + timedelta(days=28)
    date += timedelta(days=(-date.weekday()) % 7)
    shifts = [{'day': 'Monday', 'from_time': '09:00', 'to_time': '13:00'}]
    service_by_price = {int(row['price']): row for row in settings()['services']
                        if not row['first_meeting'] and row['price'] is not None}
    ordinary, internal = [service_by_price[price]['name'] for price in (44, 39)]
    base_appointments = frappe.get_all('Patient Appointment', filters={'patient': patient},
        fields=['name', 'cc_center', 'practitioner', 'cc_price_snapshot', 'duration'], order_by='name')
    base_receipts = frappe.db.count('CC Operational Receipt')
    other = save_center('Sede sintetica 211', 'Indirizzo sintetico, solo CI',
        [{'weekday': 0, 'start': '09:15', 'end': '12:00'}], True, [first, second], [ordinary, internal])['name']
    for practitioner in (first, second):
        set_schedule(practitioner, center, shifts, reason)
        set_schedule(practitioner, other, shifts, reason)
    frappe.set_user(first_user)
    private = add_note(patient, center, 'Nota sintetica del collaudo isolato', private=1)['name']
    assert private in {n.name for n in patient_history(patient, center)['private_notes']}
    frappe.set_user(second_user)
    assert patient not in {row['name'] for row in patient_search(center, patient)['patients']}
    denied(lambda: patient_detail(center, patient))
    denied(lambda: set_assignment(patient, center, second, 1, reason))
    denied(lambda: book(patient, second, center, ordinary, date, '09:00', 'qa211-foreign', reason),
           (frappe.ValidationError, frappe.PermissionError))
    print('PASS ordinary practitioner exact patient scope')
    for actor in (actors['marco.direzione'], actors['francesca.direzione'], secretary):
        frappe.set_user(actor)
        assert patient in {row['name'] for row in patient_search(other, patient)['patients']}
        assert patient in {row['name'] for row in patients(other, search=patient)['rows']}
        assert patient_detail(other, patient)['name'] == patient
        assert not patient_history(patient, center)['private_notes']
        assert {'name': second, 'practitioner_name': frappe.db.get_value('Healthcare Practitioner', second, 'practitioner_name'),
                'centers': sorted([center, other])} in [
                    {**r, 'centers': sorted(r['centers'])} for r in agenda('*', date, date)['practitioners']]
    print('PASS two directors and full-access secretary; private note isolation')

    frappe.set_user(actors['marco.direzione'])
    first_booking = book(patient, second, other, internal, date, '09:15', 'qa211-internal', reason)['name']
    assert not frappe.db.exists('CC Patient Assignment', {'patient': patient, 'practitioner': second, 'active': 1})
    denied(lambda: book(patient, first, center, ordinary, date, '09:30', 'qa211-conflict', reason),
           (frappe.ValidationError,))
    denied(lambda: reschedule(first_booking, date, '08:59', reason), (frappe.ValidationError,))
    other_patient = frappe.db.get_value('Patient', {'name': ['!=', patient]}, 'name')
    denied(lambda: book(other_patient, second, center, ordinary, date, '09:30', 'qa211-resource-conflict', reason),
           (frappe.ValidationError,))
    frappe.set_user(first_user)
    ordinary_booking = book(patient, first, center, ordinary, date, '10:00', 'qa211-ordinary', reason)['name']
    frappe.set_user(secretary)
    create_absence(second, center, date, date, '10:30', '11:00', reason)
    denied(lambda: book(patient, second, other, internal, date, '10:45', 'qa211-absent', reason),
           (frappe.ValidationError,))
    slots = agenda_slots(other, date, date, second)['slots']
    assert slots and all(row['center'] == other and row['practitioner'] == second for row in slots)
    assert all(row['appointment_time'] >= '11:00' and row['appointment_time'] <= '11:15' for row in slots)
    assert all(set(row['services']) == {ordinary, internal} for row in slots)
    assert all(r['appointment_time'] >= '10:00' for r in agenda_slots(center, date, date, second)['slots'])
    appointments = {r.name: r for r in agenda('*', date, date)['appointments']}
    for name, price, location in ((first_booking, 39, other), (ordinary_booking, 44, center)):
        row = appointments[name]
        assert row.cc_price_snapshot == price and row.duration == 45 and row.cc_center == location
        assert row.cc_service_color == service_by_price[price]['color']
    assert first_booking not in {r.name for r in agenda(center, date, date)['appointments']}
    assert first_booking not in {r.name for r in agenda('*', date, date, first)['appointments']}
    for actor, label in ((secretary, 'secretary'), (actors['francesca.direzione'], 'director')):
        frappe.set_user(actor)
        future = date + timedelta(days=7 if label == 'secretary' else 14)
        assert book(patient, second, other, internal, future, '09:15', 'qa211-' + label, reason)['name']
    frappe.set_user(first_user)
    assert book(patient, first, center, internal, date + timedelta(days=7), '11:00', 'qa211-professional', reason)['name']
    frappe.set_user(secretary)
    print('PASS cross-location patient collision, practitioner overlap, absences, hours, filters, colours')

    # Add a second assignment without withdrawing the first. Replace only the
    # selected second-location assignment and preserve a patient's other grants.
    assigned_day = date + timedelta(days=21)
    args = (patient, second, other, internal, assigned_day, '09:15', 'qa211-book-assign', reason)
    assigned = book(*args, assign_patient=1)
    assert book(*args, assign_patient=1)['replay']
    denied(lambda: book(*args), (frappe.ValidationError,))
    frappe.set_user(second_user)
    assert assigned['name'] in {row.name for row in agenda(other, assigned_day, assigned_day)['appointments']}
    assert patient_detail(other, patient)['name'] == patient
    denied(lambda: frappe.get_doc('CC Private Note', private).check_permission('read'))
    denied(lambda: book(*args, assign_patient=1))
    frappe.set_user(secretary)
    assert frappe.db.exists('CC Patient Assignment', {'patient': patient, 'center': center, 'practitioner': first, 'active': 1})
    reassign(patient, other, second, first, reason)
    for location in (center, other):
        assert frappe.db.exists('CC Patient Assignment', {'patient': patient, 'center': location, 'practitioner': first, 'active': 1})
    frappe.set_user(second_user)
    assert patient not in {r['name'] for r in patient_search(other, patient)['patients']}
    denied(lambda: frappe.get_doc('CC Private Note', private).check_permission('read'))
    frappe.set_user(first_user)
    assert patient_detail(other, patient)['name'] == patient
    assert private in {n.name for n in patient_history(patient, center)['private_notes']}
    assert first_booking not in {r.name for r in agenda('*', date, date)['appointments']}
    print('PASS explicit assignment/reassignment with other grants and private authorship preserved')

    frappe.set_user(secretary)
    for service in (ordinary, internal):
        row = next(r for r in settings()['services'] if r['name'] == service)
        save_service(row['label'], 30, row['price'] + 1, row['color'], True, True,
                     row['centers'], row['practitioners'], service, row['modified'])
    for name, expected_price in ((first_booking, 39), (ordinary_booking, 44)):
        values = frappe.db.get_value('Patient Appointment', name, ['cc_price_snapshot', 'duration'], as_dict=True)
        assert (values.cc_price_snapshot, values.duration) == (expected_price, 45)
    assert frappe.get_all('Patient Appointment', filters={'name': ['in', [r.name for r in base_appointments]]},
        fields=['name', 'cc_center', 'practitioner', 'cc_price_snapshot', 'duration'], order_by='name') == base_appointments
    assert frappe.db.count('CC Operational Receipt') == base_receipts
    print('PASS historical prices, durations, venues, practitioners and receipts preserved')


frappe.logger = lambda *a, **k: logging.getLogger('clone')
frappe.init(site='centrochange.local', sites_path='/home/frappe/frappe-bench/sites')
frappe.connect()
frappe.set_user('Administrator')
try:
    if not all(str(frappe.conf.get(flag)) == '1' for flag in
               ('cc_synthetic_dev', 'cc_director_clone_test', 'cc_director_clone_ci', 'mute_emails')):
        raise RuntimeError('This test requires the disposable synthetic presentation CI clone')
    frappe.db.savepoint('qa211_agenda')
    run()
finally:
    frappe.db.rollback()
    frappe.destroy()
