"""Private acceptance on a disposable synthetic Site. Never whitelisted."""
import base64
from decimal import Decimal
from email.message import EmailMessage
from hashlib import sha256
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

import frappe

from centrochange_core.finance import incoming, pec_adapter
from centrochange_core.finance.guards import require_synthetic
from centrochange_core.finance.incoming_acceptance import xml
from centrochange_core.security.dev_acceptance import synthetic_test


def pdf():
    objects=[b'<< /Type /Catalog /Pages 2 0 R >>',b'<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
             b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R >>',b'<< /Length 0 >>\nstream\n\nendstream']
    data=b'%PDF-1.4\n'
    offsets=[]
    for i,obj in enumerate(objects,1):
        offsets.append(len(data))
        data+=f'{i} 0 obj\n'.encode()+obj+b'\nendobj\n'
    xref=len(data)
    return data+b'xref\n0 5\n0000000000 65535 f \n'+b''.join(f'{o:010d} 00000 n \n'.encode() for o in offsets)+f'trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n'.encode()


def message(ref,parts,subject='Fattura sintetica'):
    msg=EmailMessage()
    msg['Message-ID']=ref
    msg['From']='mittente@pec.example.invalid'
    msg['To']='fatture@pec.example.invalid'
    msg['Subject']=subject
    msg.set_content('Fixture sintetica')
    for filename,content in parts:
        msg.add_attachment(content,maintype='application',subtype='octet-stream',filename=filename)
    return msg.as_bytes()


def signed(raw):
    with TemporaryDirectory() as tmp:
        key=str(Path(tmp)/'key'); cert=str(Path(tmp)/'cert')
        subprocess.run(['/usr/bin/openssl','req','-new','-x509','-newkey','rsa:2048','-nodes','-days','1',
            '-subj','/CN=Synthetic fixture','-keyout',key,'-out',cert],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,check=True)
        return subprocess.run(['/usr/bin/openssl','cms','-sign','-binary','-nodetach','-outform','DER',
            '-signer',cert,'-inkey',key],input=raw,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,check=True).stdout


def compare(originals,expected):
    found=set()
    for row in originals:
        data=frappe.get_doc('File',{'file_url':row.file_url}).get_content()
        found.add(sha256(data.encode() if isinstance(data,str) else data).hexdigest())
    assert {sha256(raw).hexdigest() for raw in expected} <= found


@synthetic_test
def run(center=None):
    if frappe.session.user!='Administrator' or not frappe.conf.get('allow_tests'):
        frappe.throw('Eseguire esclusivamente sul Site di collaudo sintetico.')
    company=require_synthetic()
    center=center or frappe.db.get_value('Branch',{'cc_company':company},'name')
    if not center:
        raise RuntimeError('Serve una sede sintetica configurata con dati contabili.')
    return checks({'center':center})


def checks(fixture):
    center=fixture.get('center') or fixture['centers'][0]
    company=require_synthetic()
    tag='SYNTHETIC-AP-'+frappe.generate_hash(length=8)
    date=frappe.utils.nowdate()
    # The retained XML fixture declares an October issue date. Native posting and payment use today.
    period='2026-10-05'
    reason=tag+' verifica'
    data={'issuer_id':tag,'issuer_name':tag+' Fornitore','invoice_number':tag,'invoice_date':period,'due_date':date,
        'total':'100','tax_total':'0','lines':[{'description':'SYNTHETIC reviewed professional expense','qty':'1','rate':'100'}]}
    before={dt:frappe.db.count(dt) for dt in ('Purchase Invoice','GL Entry','Payment Entry')}
    captured=incoming.capture(center,'Manual',reason,details=data)
    raw_xml=xml(tag,tag).replace('SYNTHETIC PROVIDER',data['issuer_name']).encode()
    xml_source=incoming.capture(center,'XML',reason,filename='fattura.xml',content_b64=base64.b64encode(raw_xml).decode())
    assert captured['name']==xml_source['name'] and xml_source['replay']
    raw_pdf=pdf()
    raw_pdf+=b'\n% '+tag.encode()+b'\n'
    pending=incoming.capture(center,'PDF',reason,filename='fattura.pdf',content_b64=base64.b64encode(raw_pdf).decode())
    assert pending['state']=='Needs Document Details'
    assert incoming.complete_source(pending['name'],data,reason)['name']==captured['name']
    cms=signed(raw_xml)
    ref='<'+tag+'@pec.example.invalid>'
    cfg={'mode':'synthetic','senders':['mittente@pec.example.invalid'],'recipients':['fatture@pec.example.invalid']}
    mailbox=pec_adapter.FixtureMailbox([message(ref,[('fattura.xml.p7m',cms),('note-interne.pdf',raw_pdf)]),
        message('<altro@pec.example.invalid>', [('fattura.pdf',raw_pdf)],subject='Comunicazione privata')])
    first=pec_adapter.poll(center,mailbox,cfg,reason)
    assert first['received']==[captured['name']] and not first['retry'] and first['ignored']==1
    assert pec_adapter.poll(center,mailbox,cfg,reason)==first
    pending_error=pec_adapter.FixtureMailbox([message('<retry@pec.example.invalid>',[('fattura.xml.p7m',b'invalid')])])
    retry_result=pec_adapter.poll(center,pending_error,cfg,reason)
    assert len(retry_result['retry'])==1 and not retry_result['received']
    doc=frappe.get_doc('CC Incoming Invoice',captured['name'])
    assert sorted(row.channel for row in doc.arrivals)==['Manual','PDF','PEC','XML']
    assert all(not row.original_name or row.original_name!='note-interne.pdf' for row in doc.arrivals)
    compare(incoming.review_detail(doc.name)['originals'],[raw_xml,raw_pdf,cms])
    assert {dt:frappe.db.count(dt) for dt in before}==before
    group=frappe.db.get_value('Supplier Group',{'is_group':0},'name')
    assert group
    # Name uniqueness is independent of tax identity in native Supplier.
    existing=frappe.db.get_value('Supplier',{'supplier_name':data['issuer_name']},'name')
    if existing:
        assert frappe.db.get_value('Supplier',existing,'tax_id')==tag, 'Isolated supplier fixture name required'
    supplier=incoming.create_supplier(doc.name,group,reason)['supplier']
    assert incoming.create_supplier(doc.name,group,reason)['supplier']==supplier
    source_rows = incoming.workspace(center, search=data['invoice_number'])['rows']
    assert next(row for row in source_rows if row.name == doc.name).issuer_kind == 'external'
    expense=frappe.db.get_value('Company',company,'default_expense_account')
    parent=frappe.db.get_value('Account',expense,'parent_account')
    category=incoming.create_expense_category(center,tag+' categoria',parent,reason)['name']
    assert incoming.create_expense_category(center,tag+' categoria',parent,reason)['replay']
    shared=incoming.workspace(center)['shared_cost_centers']
    if not shared:
        parent=frappe.db.get_value('Cost Center',{'company':company,'is_group':1},'name')
        shared=[frappe.get_doc(dict(doctype='Cost Center',company=company,parent_cost_center=parent,is_group=0,cost_center_name=tag)).insert().name]
    item=frappe.db.get_value('Item',{'is_purchase_item':1,'is_stock_item':0,'disabled':0},'name')
    if not item:
        item=frappe.get_doc(dict(doctype='Item',item_code=tag,item_name=tag,item_group=frappe.db.get_value('Item Group',{'is_group':0},'name'),
            stock_uom='Nos',is_stock_item=0,is_purchase_item=1)).insert().name
    args=dict(name=doc.name,items=[item],expense_account=expense,expense_accounts=[category],posting_date=date,due_date=date,
              cost_scope='Shared',shared_cost_center=shared[0],request_key=tag,reason=reason)
    invoice=incoming.draft(**args)['name']
    assert incoming.draft(**args)['replay']
    assert not frappe.db.exists('GL Entry',{'voucher_type':'Purchase Invoice','voucher_no':invoice})
    incoming.submit(invoice,reason)
    assert incoming.submit(invoice,reason)['replay']
    native=frappe.get_doc('Purchase Invoice',invoice)
    assert len(native.items)==1 and native.items[0].cost_center==shared[0] and native.items[0].expense_account==category
    assert native.cc_cost_scope=='Shared' and native.supplier==supplier and native.outstanding_amount==100
    gl=frappe.get_all('GL Entry',filters={'voucher_type':'Purchase Invoice','voucher_no':invoice,'is_cancelled':0},
                      fields=['account','debit','credit','cost_center'])
    assert sum(Decimal(str(r.debit))-Decimal(str(r.credit)) for r in gl)==0
    assert any(r.account==category and r.debit==100 and r.cost_center==shared[0] for r in gl)
    payment=incoming.pay(invoice,40,date,tag+'-p',reason)
    assert payment['invoice']['outstanding']==60
    assert incoming.pay(invoice,40,date,tag+'-p',reason)['invoice']['replay']
    pending=incoming.pay(invoice,60,date,tag+'-s',reason)
    assert pending['invoice']['outstanding']==0
    for name,value in ((payment['payment'],40),(pending['payment'],60)):
        pay=frappe.get_doc('Payment Entry',name)
        assert pay.docstatus==1 and pay.payment_type=='Pay' and pay.party_type=='Supplier' and pay.party==supplier
        assert [(r.reference_name,r.allocated_amount) for r in pay.references]==[(invoice,value)]
        assert frappe.db.exists('GL Entry',{'voucher_type':'Payment Entry','voucher_no':name,'is_cancelled':0})
    assert len(incoming.review_detail(doc.name)['payments'])==2
    from centrochange_core.finance.receivables_acceptance import rejected
    rejected(lambda:incoming.pay(invoice,1,date,tag+'-over',reason))
    from centrochange_core.finance.economics import dashboard, SHARED
    def sources(venue, expense_category=''):
        report = dashboard(venue, date, date, category=expense_category)
        return [r for r in report['documents'] if r['name'] in (invoice,payment['payment'],pending['payment'])]
    shared_rows = sources('*')
    assert sum(r['amount'] for r in shared_rows if r['measure']=='overhead') == 100
    assert sum(r['amount'] for r in shared_rows if r['measure']=='supplier_paid') == 100
    assert {r['center'] for r in shared_rows} == {SHARED}
    assert not sources(center)
    assert sum(r['amount'] for r in sources('*',category) if r['measure']=='purchase')==100
    return {'status':'PASS','reviewed_sources':1,'channels':4,'private_originals_verified':3,'invoices':1,
            'native_GL_balanced':True,'native_payments':[40,60],'outstanding':0,'unrelated_messages_ignored':1,'retry_cases':1}
