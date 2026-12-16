"""Account lifecycle on the disposable monthly restore only. Destroy the Site afterwards."""
import secrets
import time
from urllib.parse import parse_qs, urlsplit

import frappe
import requests
from frappe.auth import get_login_attempt_tracker
from centrochange_core.operations import profiles


def _browser():
    session = requests.Session()
    session.trust_env = False
    session.headers.update({'Host': 'migration.local', 'X-Frappe-Site-Name': 'migration.local'})
    return session


def _request(session, method, **data):
    return session.request('POST' if data else 'GET', 'http://127.0.0.1:8000/api/method/' + method,
                           data=data or None, timeout=30, allow_redirects=False)


def _active(session, user):
    response = _request(session, 'frappe.auth.get_logged_user')
    assert response.status_code in (200, 401, 403)
    return response.status_code == 200 and response.json().get('message') == user


def _password(profile, password, expected):
    key = parse_qs(urlsplit(profile['first_access_url']).fragment)['key'][0]
    with _browser() as session:
        response = _request(session, 'frappe.core.doctype.user.user.update_password',
                            key=key, new_password=password, logout_all_sessions=1)
        assert response.status_code == expected, response.status_code


def _lifecycle(center):
    key = frappe.generate_hash(length=14)
    user = 'synthetic-' + key + '@example.invalid'
    profile = profiles.practitioner_create(center=center, first_name='Test', last_name='Sintetico',
        email=user, user=None, account_mode='new', mobile_phone='000300', request_key=key,
        reason='Test accesso isolato')
    frappe.db.commit()
    password = secrets.token_urlsafe(27) + '7Aa!'
    _password(profile, password, 200)

    def login():
        session = _browser()
        response = _request(session, 'login', usr=user, pwd=password)
        assert response.status_code == 200 and _active(session, user)
        return session

    with login() as idle:
        time.sleep(67)
        assert not _active(idle, user)
    with login() as before:
        # Seed the blocked state of this test account without trying invalid passwords.
        frappe.db.rollback()
        tracker = get_login_attempt_tracker(user)
        tracker.login_failed_count = tracker.max_failed_logins + 1
        tracker.login_failed_time = frappe.utils.now_datetime()
        try:
            assert not tracker.is_user_allowed()
            with _browser() as blocked:
                response = _request(blocked, 'login', usr=user, pwd=password)
                assert not response.ok and 'SecurityException' in response.text and not _active(blocked, user)
        finally:
            tracker.add_success_attempt()

        # Each management action starts after the preceding HTTP transaction.
        frappe.db.rollback()
        doc = frappe.get_doc('Healthcare Practitioner', profile['name'], for_update=True)
        args = center, doc.name, str(doc.modified), frappe.generate_hash(length=16), 'Test recupero isolato'
        recovery = profiles.practitioner_regenerate_access(*args)
        assert 'first_access_url' not in profiles.practitioner_regenerate_access(*args)
        frappe.db.commit()
        password = secrets.token_urlsafe(27) + '7Aa!'
        _password(recovery, password, 200)
        _password(recovery, password, 410)
        assert not _active(before, user)

    with login() as renewed:
        frappe.db.rollback()
        doc = frappe.get_doc('Healthcare Practitioner', profile['name'], for_update=True)
        profiles.practitioner_set_state(center, doc.name, 0, str(doc.modified), 'Test disattivazione')
        frappe.db.commit()
        assert not _active(renewed, user)
    assert not frappe.db.count('Email Queue')


def run(manager, center):
    if (frappe.local.site != 'migration.local' or frappe.session.user != 'Administrator'
            or frappe.conf.get('cc_v1_disposable_http') != 1 or frappe.conf.cc_synthetic_dev != 1
            or frappe.conf.mute_emails != 1 or frappe.conf.get('cc_email_booking_confirmation_enabled')
            or frappe.db.count('Email Account') or frappe.db.count('Email Queue')
            or not frappe.db.exists('Patient', {'uid': 'V1-SYNTH-0'})
            or not manager.endswith('@example.invalid') or 'CC Manager' not in frappe.get_roles(manager)):
        raise RuntimeError('Disposable migration fixture and synthetic manager required')
    settings = frappe.get_doc('System Settings')
    assert settings.allow_consecutive_login_attempts > 0 and settings.allow_login_after_fail > 0
    previous = settings.session_expiry
    try:
        settings.session_expiry = '00:01'
        settings.save()
        frappe.db.commit()
        frappe.set_user(manager)
        _lifecycle(center)
    finally:
        frappe.db.rollback()
        frappe.set_user('Administrator')
        settings = frappe.get_doc('System Settings')
        settings.session_expiry = previous
        settings.save()
        frappe.db.commit()
    return dict(activation=True, timeout=True, lockout_fixture=True, recovery=True, revocation=True)
