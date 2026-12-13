from frappe.model.document import Document

class CCFinanceSettings(Document):
	def validate(self):
		from centrochange_core.finance.guards import require_finance_manager
		require_finance_manager()
		import frappe
		if self.unpaid_compensation_policy != "Management Discretion":
			frappe.throw("Le soglie dei compensi sono suggerimenti gestionali.")
		if not frappe.utils.cint(self.simulation_only):
			frappe.throw('L’attivazione di servizi fiscali reali non è autorizzata nel DEV.',frappe.PermissionError)
