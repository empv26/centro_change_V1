"""Offline navigation contracts with synthetic patients; not live Frappe evidence."""
import importlib.util
from pathlib import Path
import sys
import types
import unittest
from unittest.mock import patch


SOURCE = Path(__file__).resolve().parents[1] / 'app/centrochange_core/centrochange_core/operations/workspace.py'


class Denied(Exception):
    pass


class Record(dict):
    __getattr__ = dict.__getitem__


class NavigationScopeTests(unittest.TestCase):
    def setUp(self):
        self.manager = True
        self.actor_enabled = True
        self.patients = [Record(name='PAT-A', patient_name='Paziente A', first_name='Giulia', last_name='Neri', uid='SYNTHETIC-A'),
                         Record(name='PAT-B', patient_name='Paziente B', first_name='Lucia', last_name='Verdi', uid='SYNTHETIC-B')]
        self.practitioners = [Record(name='PRO-A', practitioner_name='Dott.ssa Rossi', user_id='user-a', status='Active'),
                              Record(name='PRO-B', practitioner_name='Dott. Bianchi', user_id='user-b', status='Active')]
        self.assignments = {'CENTRO-A': ['PAT-A'], 'CENTRO-B': ['PAT-B']}
        self.historical_assignments = {'CENTRO-A': [], 'CENTRO-B': []}
        self.memberships = {'CENTRO-A': ['user-a'], 'CENTRO-B': ['user-b']}
        self.centers = [Record(name='CENTRO-A', branch='Centro A'), Record(name='CENTRO-B', branch='Centro B')]
        self.frappe = types.ModuleType('frappe')
        self.frappe.PermissionError = Denied
        self.frappe.ValidationError = ValueError
        self.frappe.throw = lambda message, exc=ValueError: (_ for _ in ()).throw(exc(message))
        self.frappe.whitelist = lambda **kwargs: lambda fn: fn
        self.frappe.get_list = self.get_list
        self.frappe.get_all = self.get_list
        self.frappe.conf = {}
        self.frappe.db = types.SimpleNamespace(get_value=lambda *args, **kwargs: None, exists=lambda *args, **kwargs: False)
        utils = types.ModuleType('frappe.utils')
        utils.getdate = lambda value: value
        utils.get_time = lambda value: value
        guards = types.ModuleType('centrochange_core.security.guards')
        guards.enabled = lambda: self.actor_enabled
        guards.is_manager = lambda: self.manager
        guards.roles = lambda: ['CC Manager'] if self.manager else ['CC Professional']
        guards.require_center = lambda center: None if self.manager or center == 'CENTRO-A' else self.frappe.throw('Centro negato', Denied)
        guards.current_rows = self.current_rows
        guards.operational_centers = lambda: self.centers if self.manager else self.centers[:1]
        guards.patient_contexts = lambda: {(name, center) for center, names in self.assignments.items() for name in names}
        guards.practitioner_for = lambda: 'PRO-A'
        guards.practitioner_names_for_center = lambda center: [row.name for row in self.practitioners if row.user_id in self.memberships[center]]
        notes = types.ModuleType('centrochange_core.operations.notes')
        notes.require_context = lambda *args: None
        booking = types.ModuleType('centrochange_core.scheduling.booking')
        booking.snapshot = lambda *args: {}
        offer = types.ModuleType('centrochange_core.scheduling.public_offer')
        offer.configured_type = lambda *args: None
        offer.validate_free_offer = lambda *args: None
        offer.PublicOfferError = ValueError
        packages = types.ModuleType('centrochange_core.operations.packages')
        packages._balance = lambda *args: {}
        packages.balance = lambda *args: {}
        display = types.ModuleType('centrochange_core.uat.display')
        display.operational_aliases = lambda *args: {}
        payment_catalog = types.ModuleType('centrochange_core.finance.catalog')
        payment_catalog.public_methods = lambda company: ([{'name': 'Cash', 'label': 'Contanti', 'type': 'Cash'}]
                                                         if company == 'COMPANY-A' else [])
        modules = {
            'frappe': self.frappe, 'frappe.utils': utils,
            'centrochange_core.finance.catalog': payment_catalog,
            'centrochange_core': types.ModuleType('centrochange_core'),
            'centrochange_core.security': types.ModuleType('centrochange_core.security'),
            'centrochange_core.security.guards': guards,
            'centrochange_core.operations': types.ModuleType('centrochange_core.operations'),
            'centrochange_core.operations.notes': notes,
            'centrochange_core.scheduling': types.ModuleType('centrochange_core.scheduling'),
            'centrochange_core.scheduling.booking': booking,
            'centrochange_core.scheduling.public_offer': offer,
            'centrochange_core.operations.packages': packages,
            'centrochange_core.uat': types.ModuleType('centrochange_core.uat'),
            'centrochange_core.uat.display': display,
        }
        self.modules = patch.dict(sys.modules, modules)
        self.modules.start()
        spec = importlib.util.spec_from_file_location('centrochange_core.operations.workspace', SOURCE)
        self.workspace = importlib.util.module_from_spec(spec)
        sys.modules[spec.name] = self.workspace
        spec.loader.exec_module(self.workspace)

    def tearDown(self):
        self.modules.stop()
        sys.modules.pop('centrochange_core.operations.workspace', None)

    def current_rows(self, doctype, filters=None, fields=None, pluck=None):
        if doctype == 'CC Patient Assignment':
            names = list(self.assignments[filters['center']])
            if filters.get('active') != 1:
                names += self.historical_assignments[filters['center']]
            if filters.get('patient'):
                names = [name for name in names if name == filters['patient']]
            return names
        if doctype == 'CC Center Membership':
            return self.memberships[filters['center']]
        if doctype == 'User':
            return filters['name'][1]
        if doctype == 'Healthcare Practitioner':
            rows = [row for row in self.practitioners if row.status == filters['status']]
            if 'user_id' in filters:
                rows = [row for row in rows if row.user_id in filters['user_id'][1]]
            if 'name' in filters:
                names = filters['name'][1] if isinstance(filters['name'], list) else [filters['name']]
                rows = [row for row in rows if row.name in names]
            return rows
        if doctype == 'Mode of Payment':
            return []
        return []

    def get_list(self, doctype, filters=None, or_filters=None, **kwargs):
        if doctype == 'Patient':
            rows = self.patients
            if filters and 'name' in filters:
                rows = [row for row in rows if row.name in filters['name'][1]]
            if or_filters:
                term = next(iter(or_filters.values()))[1].strip('%').lower()
                rows = [row for row in rows if any(term in str(row.get(field, '')).lower()
                        for field in ('patient_name', 'first_name', 'last_name', 'name', 'uid'))]
            return rows
        return []

    def test_payment_methods_follow_the_selected_branch_company(self):
        companies = {'CENTRO-A': 'COMPANY-A', 'CENTRO-B': None}
        with patch.object(self.frappe.db, 'get_value', side_effect=lambda dt, name, field:
                          companies.get(name) if (dt, field) == ('Branch', 'cc_company') else None):
            first = self.workspace.bootstrap('CENTRO-A')
            second = self.workspace.bootstrap('CENTRO-B')
        self.assertEqual(first['payment_methods'], ['Cash'])
        self.assertEqual(first['payment_labels'], {'Cash': 'Contanti'})
        self.assertEqual(second['payment_methods'], [])
        self.assertEqual(second['payment_labels'], {})

    def test_manager_bootstrap_contains_global_patient_master(self):
        self.assertEqual([row.name for row in self.workspace.bootstrap('CENTRO-A')['patients']], ['PAT-A', 'PAT-B'])
        self.assertEqual([row.name for row in self.workspace.bootstrap('CENTRO-B')['patients']], ['PAT-A', 'PAT-B'])

    def test_bootstrap_labels_are_scoped_and_identifiers_remain_canonical(self):
        first = self.workspace.bootstrap('CENTRO-A')
        second = self.workspace.bootstrap('CENTRO-B')
        self.assertEqual([(row.name, row.branch) for row in first['centers']],
                         [('CENTRO-A', 'Centro A'), ('CENTRO-B', 'Centro B')])
        self.assertEqual([(row.name, row.practitioner_name) for row in first['practitioners']],
                         [('PRO-A', 'Dott.ssa Rossi')])
        self.assertEqual([(row.name, row.practitioner_name) for row in second['practitioners']],
                         [('PRO-B', 'Dott. Bianchi')])
        self.assertEqual(first['patients'], second['patients'])

    def test_manager_search_contains_global_patients_marks_local_assignments(self):
        for center, own in [('CENTRO-A', 'PAT-A'), ('CENTRO-B', 'PAT-B')]:
            rows = self.workspace.patient_search(center)['patients']
            self.assertEqual([(r['name'], r['active_assignment']) for r in rows],
                             [(p, p == own) for p in ('PAT-A', 'PAT-B')])
        self.assertEqual(self.workspace.patient_search('CENTRO-A', 'Paziente B')['patients'][0]['name'], 'PAT-B')
        with self.assertRaises(Denied):
            self.workspace.patient_search('CENTRO-NON-OPERATIVO', 'Paziente')

    def test_patient_name_projection_uses_existing_fields_without_widening_scope(self):
        self.manager = False
        with patch.object(self.frappe, 'get_all', wraps=self.get_list) as query:
            boot = self.workspace.bootstrap('CENTRO-A')
            found = self.workspace.patient_search('CENTRO-A', 'Giulia')
        self.assertEqual([(row.name, row.first_name, row.last_name) for row in boot['patients']],
                         [('PAT-A', 'Giulia', 'Neri')])
        self.assertEqual([(row['name'], row['first_name'], row['last_name']) for row in found['patients']],
                         [('PAT-A', 'Giulia', 'Neri')])
        patient_queries = [call for call in query.call_args_list if call.args[0] == 'Patient']
        self.assertEqual(len(patient_queries), 2)
        for call in patient_queries:
            self.assertEqual(set(call.kwargs['fields']) & {'first_name', 'last_name'},
                             {'first_name', 'last_name'})
            self.assertEqual(call.kwargs['filters']['name'][1], ['PAT-A'])

    def test_agenda_projects_names_from_scoped_appointments_outside_bootstrap(self):
        from unittest.mock import patch
        import datetime
        row = Record(name='APP-501', patient='PAT-501', patient_name='CC-MVP-POS-501',
                     appointment_time='09:00:00', cc_center='CENTRO-A')
        name = Record(name='PAT-501', first_name='Elena', last_name='Rossi')
        original = self.get_list
        def listed(doctype, filters=None, **kwargs):
            if doctype == 'Patient Appointment':
                return [row]
            if doctype == 'Patient':
                self.assertEqual(filters['name'][1], ['PAT-501'])
                return [name]
            return original(doctype, filters=filters, **kwargs)
        with patch.object(self.frappe, 'get_list', side_effect=listed):
            result = self.workspace.agenda('CENTRO-A', datetime.date(2026, 10, 19), datetime.date(2026, 10, 25))
        self.assertEqual(result['appointments'][0].patient_first_name, 'Elena')
        self.assertEqual(result['appointments'][0].patient_last_name, 'Rossi')

    def test_agenda_non_manager_resolves_only_patients_from_visible_appointments(self):
        import datetime
        self.manager = False
        row = Record(name='APP-A', patient='PAT-A', patient_name='CC-HTTP-AbCd123456 OWN',
                     appointment_time='09:00:00', cc_center='CENTRO-A')
        def permitted(doctype, filters=None, **kwargs):
            if doctype == 'Patient Appointment':
                self.assertEqual(filters['cc_center'], 'CENTRO-A')
                return [row]
            if doctype == 'Patient':
                self.fail('Patient get_list must not be used for non-Manager')
            return []
        def scoped_all(doctype, filters=None, **kwargs):
            self.assertEqual(doctype, 'Patient')
            self.assertEqual(filters['name'][1], ['PAT-A'])
            return [self.patients[0]]
        with patch.object(self.frappe, 'get_list', side_effect=permitted), \
             patch.object(self.frappe, 'get_all', side_effect=scoped_all):
            result = self.workspace.agenda('CENTRO-A', datetime.date(2026, 10, 19), datetime.date(2026, 10, 25))
        self.assertEqual(result['appointments'][0].patient_first_name, 'Giulia')
        self.assertEqual(result['appointments'][0].patient_last_name, 'Neri')

    def test_empty_assignment_and_disabled_user_fail_closed(self):
        self.manager = False
        self.assignments['CENTRO-A'] = []
        self.assertEqual(self.workspace.bootstrap('CENTRO-A')['patients'], [])
        self.assertEqual(self.workspace.patient_search('CENTRO-A')['patients'], [])
        self.actor_enabled = False
        with self.assertRaises(Denied):
            self.workspace.patient_search('CENTRO-A')

    def test_manager_can_select_an_unassigned_patient_without_creating_an_assignment(self):
        self.assignments['CENTRO-A'] = []
        self.historical_assignments['CENTRO-A'] = ['PAT-A']
        self.assertEqual([r.name for r in self.workspace.bootstrap('CENTRO-A')['patients']], ['PAT-A', 'PAT-B'])
        result = self.workspace.patient_search('CENTRO-A')['patients']
        self.assertEqual([(r['name'], r['active_assignment']) for r in result], [('PAT-A', False), ('PAT-B', False)])
        self.assertFalse(self.workspace.require_history_context('PAT-A', 'CENTRO-A'))
        self.manager = False
        self.assertEqual(self.workspace.patient_search('CENTRO-A')['patients'], [])

    def test_professional_scope_and_denied_center(self):
        self.manager = False
        self.assertEqual([row['name'] for row in self.workspace.patient_search('CENTRO-A')['patients']], ['PAT-A'])
        with self.assertRaises(Denied):
            self.workspace.patient_search('CENTRO-B')
        with self.assertRaises(Denied):
            self.workspace.bootstrap('CENTRO-B')

    def test_appointment_events_only_release_allowed_fields_after_record_guard(self):
        import json
        calls = []
        self.frappe.get_doc = lambda *args: types.SimpleNamespace(
            name=args[1], patient='PAT-A', cc_center='CENTRO-A',
            check_permission=lambda mode: calls.append(('permission', mode)))
        event = Record(event_type='APPOINTMENT_RESCHEDULED', actor='user-a',
                       event_time='2026-10-22 10:00:00', reason='Prova sintetica',
                       before_state=json.dumps({'appointment_time': '09:00:00', 'secret': 'hidden'}),
                       after_state=json.dumps({'appointment_time': '10:00:00', 'secret': 'hidden'}))
        def scoped_rows(doctype, filters, fields):
            calls.append(('rows', doctype, filters))
            return [event]
        with patch.object(self.workspace, 'require_history_context', side_effect=lambda *args: calls.append(('context', *args))), \
             patch.object(self.workspace, 'current_rows', side_effect=scoped_rows):
            result = self.workspace.appointment_events('APP-A')
        self.assertEqual(calls[0], ('context', 'PAT-A', 'CENTRO-A'))
        self.assertEqual(calls[1], ('permission', 'read'))
        self.assertEqual(calls[2][2]['reference_name'], 'APP-A')
        self.assertEqual(result[0]['before'], {'appointment_time': '09:00:00'})
        self.assertEqual(result[0]['after'], {'appointment_time': '10:00:00'})

    def test_appointment_events_denies_foreign_context_and_disabled_actor(self):
        self.frappe.get_doc = lambda *args: types.SimpleNamespace(
            name=args[1], patient='PAT-B', cc_center='CENTRO-B',
            check_permission=lambda mode: self.fail('Permission read after foreign context'))
        with patch.object(self.workspace, 'require_history_context', side_effect=Denied('foreign')):
            with self.assertRaises(Denied):
                self.workspace.appointment_events('APP-B')
        self.actor_enabled = False
        with self.assertRaises(Denied):
            self.workspace.appointment_events('APP-B')

    def test_patient_assignment_history_exposes_only_scoped_event_metadata(self):
        import json
        assignment = Record(name='ASSIGN-A', practitioner='PRO-A')
        event = Record(reference_name='ASSIGN-A', actor='manager@example.invalid',
                       event_time='2026-10-23 10:00:00', reason='Cambio di prova',
                       after_state=json.dumps({'active': 0, 'private_content': 'MUST_NOT_LEAK'}))
        def scoped_rows(doctype, filters=None, fields=None, pluck=None):
            if doctype == 'CC Patient Assignment':
                self.assertEqual({key: filters[key] for key in ('patient', 'center')},
                                 {'patient': 'PAT-A', 'center': 'CENTRO-A'})
                return ['ASSIGN-A'] if pluck else [assignment]
            if doctype == 'CC Audit Event':
                self.assertEqual(filters['reference_name'], ['in', ['ASSIGN-A']])
                return [event]
            return []
        with patch.object(self.workspace, 'current_rows', side_effect=scoped_rows):
            result = self.workspace.patient_history('PAT-A', 'CENTRO-A')
        self.assertEqual(result['assignment_events'], [{
            'practitioner': 'PRO-A', 'active': 0, 'actor': 'manager@example.invalid',
            'event_time': '2026-10-23 10:00:00', 'reason': 'Cambio di prova',
        }])
        self.assertNotIn('MUST_NOT_LEAK', str(result))

    def test_patient_history_checks_context_before_querying_assignments(self):
        self.manager = False
        with patch.object(self.workspace, 'require_context', side_effect=Denied('foreign')), \
             patch.object(self.workspace, 'current_rows', return_value=[]) as rows:
            with self.assertRaises(Denied):
                self.workspace.patient_history('PAT-B', 'CENTRO-A')
        self.assertEqual(rows.call_count, 0)

    def test_agenda_untruncated_over_500_and_patient_history_pagination(self):
        import datetime
        from unittest.mock import patch

        rows = [
            Record(name=f'APP-{i}', patient='PAT-A', patient_name='Paziente A',
                   appointment_time='09:00:00', cc_center='CENTRO-A', duration=60, status='Closed')
            for i in range(600)
        ]
        def listed(doctype, filters=None, **kwargs):
            if doctype == 'Patient Appointment':
                if kwargs.get('fields') == [{'COUNT':'name','as':'total'}]:
                    self.assertEqual(filters, {'patient':'PAT-A','cc_center':'CENTRO-A'})
                    return [{'total':len(rows)}]
                pl = kwargs.get('page_length', 0)
                start = kwargs.get('limit_start', 0)
                if pl and pl > 0:
                    return rows[start:start + pl]
                return rows
            if doctype == 'Patient':
                return [self.patients[0]]
            return []

        with patch.object(self.frappe, 'get_list', side_effect=listed):
            # Agenda loads 600 without 500 truncation limit
            agenda_res = self.workspace.agenda('CENTRO-A', datetime.date(2026, 10, 19), datetime.date(2026, 10, 25))
            self.assertFalse(agenda_res['truncated'])
            self.assertEqual(len(agenda_res['appointments']), 600)
            self.assertEqual(agenda_res['total'], 600)

            # Patient history with pagination
            hist_p1 = self.workspace.patient_history('PAT-A', 'CENTRO-A', page=1, page_length=50)
            self.assertEqual(len(hist_p1['appointments']), 50)
            self.assertEqual(hist_p1['page'], 1)
            self.assertEqual(hist_p1['page_length'], 50)
            self.assertFalse(hist_p1['truncated'])

            # Patient history page 2
            hist_p2 = self.workspace.patient_history('PAT-A', 'CENTRO-A', page=2, page_length=50)
            self.assertEqual(len(hist_p2['appointments']), 50)
            self.assertEqual(hist_p2['appointments'][0]['name'], 'APP-50')
            self.assertEqual(hist_p2['page'], 2)
            self.assertEqual(hist_p2['total_pages'], 12)
            self.assertEqual(hist_p2['total_appointments'], 600)
            last = self.workspace.patient_history('PAT-A','CENTRO-A',page=9000,page_length=8000)
            self.assertEqual(last['page'], 6)
            self.assertEqual(len(last['appointments']), 100)
            self.assertEqual(last['appointments'][0]['name'], 'APP-500')


    def test_unified_wildcard_patient_search_isolates_single_center_actor(self):
        # Manager calling center='*' sees patients across authorized operational centers with center tags
        self.manager = True
        mgr_res = self.workspace.patient_search('*', '')
        by_name = {row['name']: row for row in mgr_res['patients']}
        self.assertEqual(by_name['PAT-A']['centers'], ['CENTRO-A'])
        self.assertEqual(by_name['PAT-B']['centers'], ['CENTRO-B'])
        self.assertEqual(by_name['PAT-B']['primary_center'], 'CENTRO-B')

        # Single-center professional calling center='*' MUST stay strictly isolated to CENTRO-A
        self.manager = False
        pro_res = self.workspace.patient_search('*', '')
        self.assertEqual([row['name'] for row in pro_res['patients']], ['PAT-A'])
        self.assertEqual(pro_res['patients'][0]['centers'], ['CENTRO-A'])


if __name__ == '__main__':
    unittest.main()
