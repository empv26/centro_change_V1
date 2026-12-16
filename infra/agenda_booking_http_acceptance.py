"""Race internal and public bookings over HTTP on the disposable presentation CI Site."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from datetime import datetime, timedelta
from html.parser import HTMLParser
import json
import os
from secrets import token_urlsafe
from threading import Barrier
from zoneinfo import ZoneInfo

import frappe
import requests
from frappe.utils.password import update_password

from centrochange_core.operations.workspace import agenda_slots
from centrochange_core.scheduling.public_booking import available_slots

BASE = 'http://127.0.0.1:8000'
PREFIX = BASE + '/api/method/centrochange_core.'


class CsrfToken(HTMLParser):
    value = None

    def handle_starttag(self, tag, attributes):
        attributes = dict(attributes)
        if tag == 'meta' and attributes.get('name') == 'csrf-token':
            self.value = attributes.get('content')


def client(stack, credentials=None):
    session = stack.enter_context(requests.Session())
    session.trust_env = False
    session.headers.update({'Host': frappe.local.site, 'Accept': 'application/json'})
    if credentials:
        response = session.post(BASE + '/api/method/login', data=credentials, timeout=30)
        assert response.status_code == 200 and session.cookies.get('sid')
        token = CsrfToken()
        token.feed(session.get(BASE + '/premium', timeout=30).text)
        assert token.value
        session.headers['X-Frappe-CSRF-Token'] = token.value
    return session


def race(url, pairs):
    barrier = Barrier(2, timeout=15)

    def send(pair):
        session, payload = pair
        barrier.wait()
        return session.post(url, json=payload, timeout=60)

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(send, pairs))
    codes = [response.status_code for response in responses]
    assert sorted(codes) == [200, 417], [(code, r.json().get('exc_type')) for code, r in zip(codes, responses)]
    winner = codes.index(200)
    failure = responses[1 - winner].json()
    messages = [json.loads(message)['message'] for message in json.loads(failure['_server_messages'])]
    assert any('orario non è più disponibile' in message.lower() for message in messages)
    row = responses[winner].json()['message']
    replay = pairs[winner][0].post(url, json=pairs[winner][1], timeout=30)
    assert replay.status_code == 200
    assert replay.json()['message']['name'] == row['name'] and replay.json()['message']['replay']
    frappe.db.rollback()
    assert frappe.db.count('CC Audit Event', {'event_type': 'APPOINTMENT_BOOKED', 'reference_name': row['name']}) == 1
    return row['name'], winner


def run():
    manager = 'marco.direzione@presentation.example.invalid'
    professional = 'giulia.moretti@presentation.example.invalid'
    center = frappe.db.get_value('CC Public Booking Route', 'Marco', 'center')
    practitioner = frappe.db.get_value('Healthcare Practitioner', {'user_id': professional})
    patient = frappe.db.get_value('CC Patient Assignment',
        {'center': center, 'practitioner': practitioner, 'active': 1}, 'patient')
    assert all((center, practitioner, patient))
    start = datetime.now(ZoneInfo('Europe/Rome')).date() + timedelta(days=28)
    slots = agenda_slots(center, start, start + timedelta(days=6), practitioner)['slots']
    assert slots and slots[0]['services']
    slot = slots[0]
    day, at = str(slot['appointment_date']), str(slot['appointment_time'])
    accounts = []
    for user in (manager, professional):
        password = token_urlsafe(34)
        update_password(user, password)
        accounts.append({'usr': user, 'pwd': password})
    frappe.db.commit()

    with ExitStack() as stack:
        payload = {'center': center, 'practitioner': practitioner, 'patient': patient,
            'appointment_type': slot['services'][0], 'appointment_date': day,
            'appointment_time': at, 'reason': 'Collaudo concorrenza sintetico'}
        name, _ = race(PREFIX + 'scheduling.booking.book',
            [(client(stack, credentials), {**payload, 'request_key': token_urlsafe(18)}) for credentials in accounts])
        assert frappe.get_all('Patient Appointment', filters={
            'practitioner': practitioner, 'appointment_date': day, 'appointment_time': at,
            'status': ['!=', 'Cancelled']}, pluck='name') == [name]

        frappe.set_user('Guest')
        in_person = available_slots('Marco', str(start), 'sede')['slots']
        assert in_person and in_person == available_slots('Marco', str(start), 'online')['slots']
        frappe.set_user('Administrator')
        public_slot = in_person[0]
        public_payload = {'route': 'Marco', 'first_name': 'Test', 'last_name': 'Sintetico',
            'appointment_date': public_slot['date'], 'appointment_time': public_slot['time']}
        pairs = [(client(stack), {**public_payload, 'mode': mode, 'request_key': token_urlsafe(18),
            'email': f'agenda-race-{token_urlsafe(12).lower()}@example.invalid'}) for mode in ('sede', 'online')]
        name, winner = race(PREFIX + 'scheduling.public_booking.first_meeting', pairs)
        booking = frappe.get_doc('Patient Appointment', name)
        assert frappe.db.get_value('Patient', booking.patient, 'email') == pairs[winner][1]['email']
        assert not frappe.db.exists('Patient', {'email': pairs[1 - winner][1]['email']})
        assert frappe.db.count('CC Patient Assignment', {'patient': booking.patient}) == 1
        assert frappe.db.count('CC Booking Confirmation', {'appointment': name, 'state': 'Simulated Sent'}) == 1
        assert frappe.db.count('Email Queue') == 0
        frappe.set_user('Guest')
        for mode in ('sede', 'online'):
            assert public_slot not in available_slots('Marco', str(start), mode)['slots']
    print('PASS internal and public HTTP booking races, validation conflict, idempotent replay and no losing records')


# Frappe resolves native log file paths relative to the sites directory.
os.chdir('/home/frappe/frappe-bench/sites')
frappe.init(site='centrochange.local', sites_path=os.getcwd())
frappe.connect()
frappe.set_user('Administrator')
try:
    if not all(str(frappe.conf.get(flag)) == '1' for flag in
               ('cc_synthetic_dev', 'cc_director_clone_test', 'cc_director_clone_ci', 'mute_emails')):
        raise RuntimeError('This test requires the disposable synthetic presentation CI clone')
    run()
finally:
    frappe.db.rollback()
    frappe.destroy()
