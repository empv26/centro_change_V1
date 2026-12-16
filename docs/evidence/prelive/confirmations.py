"""Read back the four bookings created by infra/director_clone_acceptance.py."""
import frappe

frappe.init('centrochange.local', sites_path='/home/frappe/frappe-bench/sites')
frappe.connect()
try:
    if not all(str(frappe.conf.get(flag)) == '1' for flag in
               ('cc_synthetic_dev', 'cc_director_clone_test', 'cc_director_clone_ci', 'mute_emails')):
        raise RuntimeError('Disposable presentation clone required')
    frappe.set_user('Administrator')
    assert not frappe.db.count('Email Account') and not frappe.db.count('Email Queue')
    appointments = set()
    for director in ('Marco', 'Francesca'):
        for mode, wording in [('sede', 'confermato in sede'), ('online', 'confermato online')]:
            email = f'clone-{director.lower()}-{mode}@example.invalid'
            filters = {'recipient': email}
            assert frappe.db.count('CC Booking Confirmation', filters) == 1
            doc = frappe.get_doc('CC Booking Confirmation', filters)
            assert doc.state == 'Simulated Sent' and doc.attempts == 1 and doc.communication
            assert frappe.db.count('CC Booking Confirmation', {'appointment': doc.appointment}) == 1
            rows = frappe.get_all('Communication', filters={'reference_doctype': 'Patient Appointment',
                'reference_name': doc.appointment, 'communication_medium': 'Email'}, pluck='name')
            assert rows == [doc.communication]
            booking = frappe.get_doc('Patient Appointment', doc.appointment)
            assert booking.practitioner == frappe.db.get_value('CC Public Booking Route', director, 'practitioner')
            date = frappe.utils.getdate(booking.appointment_date).strftime('%d/%m/%Y')
            time = str(frappe.utils.get_time(booking.appointment_time))[:5]
            for body in (doc.message, frappe.db.get_value('Communication', doc.communication, 'content')):
                assert all(part in body for part in (date, time, director, wording, '20 minuti'))
            appointments.add(doc.appointment)
            print('PASS', director, mode)
    assert len(appointments) == 4
finally:
    frappe.db.rollback()
    frappe.destroy()
