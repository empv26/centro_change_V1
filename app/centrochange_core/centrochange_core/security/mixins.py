"""Supported Frappe v16 extensions; upstream controllers remain untouched."""

import frappe
from frappe.sessions import clear_sessions

from centrochange_core.security.guards import enabled, is_manager, require_manager, require_patient, centers, roles
from centrochange_core.security.install import CLINICAL_FIELDS


class PatientMixin:
	def onload(self):
		from frappe.contacts.address_and_contact import load_address_and_contact
		load_address_and_contact(self)
		# Native Patient dashboard joins accounting without an explicit financial guard.
		if is_manager() or "CC Finance" in frappe.get_roles():
			self.load_dashboard_info()

	def validate(self):
		super().validate()
		previous = self.get_doc_before_save()
		changed_customer = self.customer != (previous.customer if previous else None)
		changed_payer_kind = bool(self.get('cc_external_payer')) != (bool(previous.get('cc_external_payer')) if previous else False)
		changed_confirmation = bool(self.get('cc_fiscal_mapping_confirmed')) != (bool(previous.get('cc_fiscal_mapping_confirmed')) if previous else False)
		if (changed_customer or changed_payer_kind or changed_confirmation) and not frappe.flags.get('cc_finance_mapping_write'):
			frappe.throw('Il collegamento paziente-cliente richiede il servizio Finance tracciato.', frappe.PermissionError)
		if previous and (changed_customer or changed_payer_kind or changed_confirmation):
			# Conservative guard: even an unbilled appointment may bind a fiscal obligation.
			if (frappe.db.exists('Patient Appointment', {'patient': self.name})
					or frappe.db.exists('CC Economic Source Link', {'patient': self.name})
					or frappe.db.exists('Sales Invoice', {'patient': self.name})):
				frappe.throw('Il paziente ha uno storico economico: serve una rettifica amministrativa separata.')
		if (self.get('cc_ts_preference') or '') != ((previous.get('cc_ts_preference') or '') if previous else '') and not frappe.flags.get('cc_ts_preference_write'):
			frappe.throw('La preferenza TS richiede il servizio anagrafico tracciato.', frappe.PermissionError)
		if not frappe.flags.get('cc_patient_intake_write') and any((self.get(k) or None)!=((previous.get(k) or None) if previous else None) for k in ('cc_intake_key','cc_intake_hash')):
			frappe.throw('L’identità del paziente richiede il servizio di ingresso tracciato.',frappe.PermissionError)
		from centrochange_core.scheduling.public_booking import SERVICE_USER
		public=frappe.flags.get('cc_public_ingress') and frappe.session.user==SERVICE_USER
		if not public:
			if not self.sex and (not previous or previous.sex):
				frappe.throw('Indica il sesso anagrafico nella creazione interna del paziente.')
			if previous:
				require_patient(self.name,'write')
			elif not is_manager() and (not enabled() or not centers() or 'CC Secretariat' not in roles() or 'CC Professional' in roles()):
				frappe.throw('Non hai il permesso di creare pazienti operativi.',frappe.PermissionError)
		for field in CLINICAL_FIELDS:
			if self.get(field) and (not previous or self.get(field) != previous.get(field)):
				frappe.throw("Le informazioni cliniche appartengono a record riservati, non all’anagrafica condivisa.")

	def update_linked_customer(self):
		# Healthcare calls this on subsequent Patient.save() for single-customer links.
		# An external payer must never receive the patient name or financial defaults.
		if not self.get('cc_fiscal_mapping_confirmed') or self.get('cc_external_payer'):
			return self.update_patient_based_on_existing_customer()
		return super().update_linked_customer()

	def set_contact(self):
		# Healthcare otherwise reuses and changes a third-party Customer Contact.
		# Persist Patient mobile/email directly, without changing payer Contact.
		if not self.get('cc_fiscal_mapping_confirmed') or self.get('cc_external_payer'):
			return
		return super().set_contact()
	def on_trash(self):
		frappe.throw("La cancellazione del paziente richiede una procedura di conservazione separata.", frappe.PermissionError)


class PractitionerMixin:
	def validate(self):
		self.user_id = self.user_id or None
		previous = self.get_doc_before_save()
		if (self.get('cc_profile_center') or '') != ((previous.get('cc_profile_center') or '') if previous else '') and not frappe.flags.get('cc_practitioner_center_write'):
			frappe.throw('Il centro anagrafico richiede il servizio autorizzato.', frappe.PermissionError)
		if self.supplier != (previous.supplier if previous else None) and not frappe.flags.get('cc_finance_mapping_write'):
			frappe.throw('Il collegamento professionista-fornitore richiede il servizio Finance tracciato.',frappe.PermissionError)
		if not previous:
			require_manager()
		elif (previous.user_id != self.user_id or previous.status != self.status) and not frappe.flags.get("cc_permission_write"):
			frappe.throw("Le modifiche allo stato del professionista richiedono il servizio autorizzato.", frappe.PermissionError)
		if self.status == "Active" and not self.user_id:
			frappe.throw("Un professionista attivo richiede un account personale abilitato.")
		if self.user_id and (not enabled(self.user_id) and self.status == "Active"):
			frappe.throw("Un professionista attivo richiede un account abilitato.")
		super().validate()

	def on_update(self):
		# Native on_update only adds a User Permission even when Disabled. The supported
		# extension replaces that grant with the reconciler registered as a doc event.
		pass


class ManagedShareMixin:
	def after_insert(self):
		if self.share_doctype == "Patient" and frappe.flags.get("cc_permission_write"):
			return  # Native shared comments would expose assignment audit on the Patient.
		return super().after_insert()

	def on_trash(self):
		if self.share_doctype == "Patient" and frappe.flags.get("cc_permission_write"):
			return
		return super().on_trash()


class UserMixin:
	def validate(self):
		super().validate()
		previous=self.get_doc_before_save()
		before={row.role for row in previous.roles if row.role.startswith('CC ')} if previous else set()
		after={row.role for row in self.roles if row.role.startswith('CC ')}
		if before!=after and frappe.session.user!='Administrator' and not frappe.flags.get('cc_user_roles_write'):
			frappe.throw('Le modifiche ai ruoli richiedono la procedura autorizzata di gestione account.',frappe.PermissionError)

	def _is_cc_user(self):
		previous=self.get_doc_before_save()
		return bool(frappe.db.exists("Healthcare Practitioner", {"user_id": self.name})
			or frappe.db.exists("CC Center Membership", {"user": self.name})
			or any(role.role.startswith("CC ") for role in self.roles)
			or previous and any(role.role.startswith("CC ") for role in previous.roles))

	def check_enable_disable(self):
		if not self._is_cc_user():
			return super().check_enable_disable()
		# Native logout commits immediately. Defer session deletion until the permission
		# transaction succeeds, while preserving native notification/field validation.
		manager = getattr(frappe.local, "login_manager", None)
		frappe.local.login_manager = None
		try:
			return super().check_enable_disable()
		finally:
			frappe.local.login_manager = manager

	def has_value_changed(self, fieldname):
		if fieldname == "user_type" and getattr(self, "_cc_defer_user_type_logout", False):
			return False
		return super().has_value_changed(fieldname)

	def on_update(self):
		if not self._is_cc_user():
			return super().on_update()
		frappe.db.after_commit.add(lambda: frappe.clear_cache(user=self.name))
		invalidate = not self.enabled or super().has_value_changed("user_type")
		self._cc_defer_user_type_logout = True
		try:
			super().on_update()
		finally:
			self._cc_defer_user_type_logout = False
		if invalidate:
			user = self.name
			previous = self.get_doc_before_save()
			old_type = previous.user_type if previous else self.user_type
			def invalidate_committed_state():
				state = frappe.db.get_value("User", user, ["enabled", "user_type"], as_dict=True)
				if state and (not state.enabled or state.user_type != old_type):
					clear_sessions(user=user, force=True)
			frappe.db.after_commit.add(invalidate_committed_state)
