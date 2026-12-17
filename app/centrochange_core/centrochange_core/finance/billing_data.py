"""Fill gaps on the existing native Italian billing identity, never replace it."""
import re

import frappe
from centrochange_core.scoped_api import bounded


def unique_code(value, customer=None):
    value = bounded(value, 'Codice fiscale', 16).upper()
    if not re.fullmatch('[A-Z0-9]{16}', value):
        frappe.throw('Il codice fiscale della persona deve avere 16 lettere e numeri.')
    if frappe.db.sql("""select name from tabCustomer where name != %s
            and (fiscal_code=%s or tax_id=%s) limit 1 for update""", (customer or '', value, value)):
        frappe.throw('Codice fiscale già registrato. Controlla l’intestatario prima di continuare.')
    return value


def status(customer):
    if not customer or customer.disabled or customer.customer_type != 'Individual':
        return None
    # Read the current links after waiting for the lifecycle lock, including
    # address-only changes that do not advance Customer.modified.
    lock = ' for update' if frappe.flags.get('cc_permission_current_read') else ''
    addresses = frappe.db.sql("""select a.pincode, a.city, a.country_code from tabAddress a
        join `tabDynamic Link` l on l.parent=a.name and l.parenttype='Address' and l.link_doctype='Customer'
        where l.link_name=%s and a.disabled=0 order by a.is_primary_address desc limit 1""" + lock,
        (customer.name,))
    patients = frappe.db.sql('select name from tabPatient where customer=%s limit 2' + lock, (customer.name,))
    return dict(code=not bool(customer.fiscal_code), address=not bool(addresses),
                incomplete=bool(addresses and not all(addresses[0])), shared=len(patients)>1,
                demo=frappe.conf.get('cc_synthetic_dev') == 1, version=str(customer.modified))


def complete(customer, missing, code, street, city, cap, province):
    if not missing['code'] and not missing['address']:
        frappe.throw('I dati sono già presenti. Ricarica la scheda.')
    if missing['demo']:
        if any((code, street, city, cap, province)):
            frappe.throw('In demo usa solo i dati di prova generati dal sistema.')
        code = 'SYNTH' + frappe.generate_hash(length=11).upper()
        street, city, cap, province = 'Via di prova 1', 'Roma', '00100', 'RM'
    if missing['code']:
        customer.fiscal_code = unique_code(code, customer.name)
        customer.save(ignore_permissions=True)
    if missing['address']:
        street = bounded(street, 'Via e numero civico', 140)
        city = bounded(city, 'Comune', 100)
        cap = bounded(cap, 'CAP', 5)
        province = bounded(province, 'Provincia', 2).upper()
        if (not re.fullmatch('[0-9]{5}', cap) or not re.fullmatch('[A-Z]{2}', province)
                or re.search(r'[<>\r\n]', street + city)):
            frappe.throw('Controlla l’indirizzo italiano, il CAP di 5 cifre e la sigla della provincia.')
        frappe.get_doc(dict(doctype='Address', address_title=customer.customer_name, address_type='Billing',
            address_line1=street, city=city, state=province, pincode=cap, country='Italy', country_code='IT',
            is_primary_address=1, links=[dict(link_doctype='Customer',link_name=customer.name)]
        )).insert(ignore_permissions=True)
