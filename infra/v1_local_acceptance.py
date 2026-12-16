"""Non-whitelisted, disposable Frappe console check for local supplier accounting."""
from unittest.mock import patch

import csv
from io import StringIO

import frappe
from centrochange_core.finance import incoming, economics, invoice_settings, exports, native_reports
from centrochange_core.finance.incoming_acceptance import xml
from centrochange_core.finance.guards import require_synthetic
from centrochange_core.security.audit import internal_write


def run():
    if (frappe.session.user != 'Administrator' or frappe.conf.get('mute_emails') != 1
            or frappe.db.count('Email Account') or frappe.conf.get('cc_email_booking_confirmation_enabled')
            or frappe.db.count('Company') != 1 or frappe.db.count('Branch')):
        raise RuntimeError('Fresh isolated disposable bench required')
    require_synthetic()
    reason = 'Verifica contabilità locale sintetica'
    today = frappe.utils.nowdate()
    counts = lambda: {dt: frappe.db.count(dt) for dt in (
        'Company', 'Branch', 'Purchase Invoice', 'Payment Entry', 'GL Entry', 'File', 'Email Queue')}
    before = counts()
    try:
        company = frappe.get_doc(dict(doctype='Company', company_name='SYNTHETIC Locale V1', abbr='SLV',
            default_currency='EUR', country='Italy', chart_of_accounts='Standard')).insert()
        company.reload()
        name = company.name
        frappe.db.set_value('Company', name, 'tax_id', '11111111111')
        frappe.db.set_single_value('Global Defaults', 'default_company', name)
        center = frappe.get_doc(dict(doctype='Branch', branch='SYNTHETIC Locale', cc_operational=0)).insert().name
        from centrochange_core.security.center_state import set_operational
        with patch.dict(frappe.conf, cc_operational_activation_allowed=[center]):
            set_operational(center, 1, reason)
        with internal_write('cc_finance_mapping_write'):
            frappe.db.set_value('Branch', center, dict(cc_company=name, cc_cost_center=company.cost_center))
        tax = frappe.db.get_value('Account',dict(company=name, account_type='Tax', is_group=0),'name')
        template = frappe.get_doc(dict(doctype='Sales Taxes and Charges Template',title='SYNTHETIC Locale',
            company=name, taxes=[dict(charge_type='On Net Total', account_head=tax,rate=0,
                                      description='Imposta simulata')])).insert()
        settings = frappe.get_doc('CC Finance Settings')
        settings.update(dict(company=name, sales_tax_template=template.name, simulation_only=1,
                             fiscal_configuration_verified=1, bank_account=company.default_cash_account))
        settings.save()
        with patch.dict(frappe.conf, cc_synthetic_dev=0, cc_operational_company=name,
                        cc_operational_payables=1, cc_uat_demo=0):
            assert invoice_settings.read()['template'] == template.name
            raw = xml('22222222222', 'TEST-V1')
            rejected = incoming.intake(center, raw, reason)
            assert rejected['state'] == 'Invalid Source'
            valid = raw.replace('00000000000', '11111111111')
            for invalid in (
                valid.replace('11111111111</IdCodice>', '11111111111</IdCodice><IdCodice>33333333333</IdCodice>'),
                valid.replace('>100</ImportoTotaleDocumento>', '>100.01</ImportoTotaleDocumento>'),
                valid.replace('</FatturaElettronicaBody>', '<DatiPagamento><DettaglioPagamento/><DettaglioPagamento/></DatiPagamento></FatturaElettronicaBody>'),
            ):
                assert incoming.intake(center,invalid,reason)['state'] == 'Invalid Source'
            src = incoming.intake(center, valid, reason)
            assert src['state'] == 'Needs Supplier Mapping', src['state']
            assert incoming.intake(center, valid, reason)['replay']
            group = frappe.db.get_value('Supplier Group', {'is_group':0},'name')
            incoming.create_supplier(src['name'], group, reason)
            item = frappe.get_doc(dict(doctype='Item',item_code='SYNTHETIC-SLV',item_name='SYNTHETIC-SLV',
                item_group=frappe.db.get_value('Item Group',{'is_group':0},'name'),stock_uom='Nos',
                is_stock_item=0,is_purchase_item=1)).insert()
            args = dict(name=src['name'],items=[item.name],expense_account=company.default_expense_account,
                        posting_date=today,due_date=today,request_key='SLV-draft',reason=reason)
            invoice = incoming.draft(**args)['name']
            assert incoming.draft(**args)['replay']
            assert frappe.db.get_value('Purchase Invoice', invoice, 'cc_fiscal_profile') == 'LOCAL_ONLY'
            with patch.dict(frappe.conf, cc_operational_payables=0):
                try:
                    incoming.submit(invoice, reason)
                except frappe.PermissionError:
                    pass
                else:
                    raise AssertionError('Supplier opt-in bypassed')
            incoming.submit(invoice, reason)
            assert incoming.submit(invoice, reason)['replay']
            payments = []
            for value, due in [(40,60), (60,0)]:
                args = (invoice,value,today,f'SLV-{value}',reason)
                paid = incoming.pay(*args)
                payments.append(paid['payment'])
                assert paid['invoice']['outstanding'] == due and incoming.pay(*args)['invoice']['replay']
            for voucher in [invoice,*payments]:
                rows = frappe.get_all('GL Entry',filters={'company':name,'voucher_no':voucher,'is_cancelled':0},
                                      fields=['debit','credit'])
                assert rows and sum(r.debit-r.credit for r in rows) == 0
            totals = economics.dashboard(center,today,today)['totals']
            assert totals['supplier_paid'] == totals['purchase'] == 100 and not totals['supplier_due']
            for register, expected in [('purchases',1), ('payments',2), ('receivables',0), ('sales',0)]:
                exports.accounting(center,today,today,register)
                records = list(csv.reader(StringIO(frappe.response.filecontent), delimiter=';'))
                assert len(records) == expected + 1
                if register == 'payments':
                    assert sorted(r[-1] for r in records[1:]) == ['40,00', '60,00']
            exports.management(center,today,today)
            assert 'Pagamenti ai fornitori;100,00' in frappe.response.filecontent
            for report in ('general_ledger', 'trial_balance'):
                native_reports.export_csv(center,report,today,today)
                assert frappe.response.filecontent.count('\n') > 1
            from centrochange_core.finance.bridge import map_practitioner
            from centrochange_core.security.lifecycle import set_membership
            user = frappe.get_doc(dict(doctype='User',email='slv@example.invalid', first_name='SYNTHETIC',
                send_welcome_email=0, roles=[dict(role='CC Professional')])).insert().name
            set_membership(user,center,1,reason)
            practitioner = frappe.get_doc(dict(doctype='Healthcare Practitioner',first_name='SYNTHETIC',
                                               user_id=user,status='Active')).insert().name
            supplier = frappe.db.get_value('Purchase Invoice', invoice, 'supplier')
            assert not map_practitioner(practitioner, center, reason, supplier)['replay']
            assert map_practitioner(practitioner, center, reason, supplier)['replay']
            other = frappe.get_doc(dict(doctype='Branch', branch='SYNTHETIC altra sede')).insert().name
            frappe.db.set_value('Branch',other,dict(cc_company=name,cc_cost_center=company.cost_center))
            try:
                native_reports.run(center,'general_ledger',today,today)
            except frappe.PermissionError:
                pass
            else:
                raise AssertionError('Ambiguous native report scope')
            assert frappe.db.count('Email Queue') == before['Email Queue']
    finally:
        frappe.db.rollback()
    assert counts() == before
    return {'supplier_invoice':100, 'payments':[40,60], 'replay':True, 'rollback':True}
