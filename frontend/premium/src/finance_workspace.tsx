import { FinanceExports } from './finance_exports'
import { useEffect, useState, type KeyboardEvent } from 'react'
import { type Boot, type ExpenseCategory, type FinanceBoot, type Row, finance, money, displayDate, romeToday } from './api'
import { Button, DataTable, DateInput, Disclosure, Empty, Field, FormError, Heading, Metric, SearchableSelect, type Feedback } from './ui'
import { PatientBilling, PaymentConfiguration } from './patient_billing'
import { CompensationPanel } from './compensation'
import { SupplierIntake, ExpenseConfiguration, useCurrentSuppliers } from './supplier_intake'
import { FinanceActions } from './finance_actions'
import { FinanceQueue } from './finance_queue'
import { InvoiceSettings } from './invoice_settings'
import { demoText } from './demo_labels'

const tabs = ['Panoramica economica', 'Pagamenti pazienti', 'Fatture emesse', 'Compensi professionisti', 'Fatture ricevute', 'Fornitori', 'Report economici', 'Esportazioni', 'Impostazioni amministrative'] as const
type Tab = typeof tabs[number]
type Props = { boot: FinanceBoot; operations: Boot | null; center: string; feedback: Feedback }
const failure = (cause: unknown) => cause instanceof Error ? cause.message : 'Caricamento non riuscito.'
const sourceTypes: Record<string,string> = {'Sales Invoice':'Fattura emessa','CC Economic Source Link':'Prestazione','Purchase Invoice':'Fattura ricevuta','Payment Entry':'Pagamento','Patient Appointment':'Seduta','CC Operational Receipt':'Incasso seduta','CC Compensation Statement':'Prospetto compensi'}
const moneyCell = (value: unknown) => value === null || value === undefined ? 'Da determinare' : money(value)
const kpis: [string, string][] = [
  ['revenue', 'Fatturato netto'], ['collected','Incassi effettivi'], ['operating_due','Sedute da incassare, non fatturate'],
  ['receivables','Crediti da fatture'], ['theoretical','Compensi maturati'], ['authorized','Compensi autorizzati'],
  ['professional_paid','Compensi pagati'], ['purchase','Fatture passive nette'], ['overhead','Costi generali'],
  ['supplier_due','Debiti verso fornitori'], ['supplier_paid','Pagamenti ai fornitori'], ['margin','Margine gestionale'],
]
type Overview = { totals: Row; months: Row[]; venues: Row[]; documents: Row[]; limitations: string[] }

const monthFormatter = new Intl.DateTimeFormat('it-IT',{month:'long',year:'numeric',timeZone:'UTC'})
function reportMonth(value:unknown) {
  const month=String(value)
  return /^\d{4}-\d{2}$/.test(month) ? monthFormatter.format(new Date(month+'-01T12:00:00Z')) : month
}
function sourceDocument(row:Row) {
  const name=String(row.name || '')
  const native=['Sales Invoice','Purchase Invoice','Payment Entry'].includes(String(row.type))
  const date=displayDate(row.date)
  const title=native ? name : `${sourceTypes[String(row.type)] || 'Documento'} del ${date}`
  const text=<>{title}{row.line ? <small className="finance-line">Riga {String(row.line)}</small> : null}</>
  if(!native || !row.archive_center) return text
  const query=new URLSearchParams({center:String(row.archive_center),archive_kind:String(row.type),archive_record:name})
  return <a className="link-button" href={'/premium?'+query+'#Archivi'}>{text}</a>
}

function EconomicOverview({center, boot, detailed}: {center: string; boot: FinanceBoot; detailed: boolean}) {
  const today = romeToday()
  const [start, setStart] = useState(today.slice(0,7) + '-01')
  const [end, setEnd] = useState(today)
  const [venue, setVenue] = useState(center)
  const [practitioner, setPractitioner] = useState('')
  const [category, setCategory] = useState('')
  const [sourcePage,setSourcePage]=useState(0)
  const [data, setData] = useState<Overview | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    setError(''); setData(null);setSourcePage(0)
    finance<Overview>('economics.dashboard',{center:venue,start,end,practitioner,category,include_documents:detailed?1:0})
      .then(result => { if (live) setData(result) })
      .catch(cause => { if (live) setError(failure(cause)) })
    return () => { live = false }
  }, [venue,start,end,practitioner,category,detailed])
  const columns = [{key:'revenue',label:'Fatturato netto',render:moneyCell},{key:'collected',label:'Incassi',render:moneyCell},{key:'overhead',label:'Costi generali',render:moneyCell},{key:'theoretical',label:'Compensi maturati',render:moneyCell},{key:'margin',label:'Margine',render:moneyCell}]
  return <section className="panel finance-panel"><div className="panel-toolbar"><h2>{detailed ? 'Report economici' : 'Panoramica economica'}</h2><Button variant="secondary" onClick={()=>{setStart(today.slice(0,4)+'-01-01');setEnd(today)}}>Da inizio anno</Button></div>
    <div className="panel-body finance-report-body"><div className="finance-filters"><Field label="Dal"><DateInput value={start} onChange={setStart} /></Field><Field label="Al"><DateInput value={end} onChange={setEnd} /></Field>
      <Field label="Sede"><select value={venue} onChange={e=>setVenue(e.target.value)}><option value="*">Tutte le sedi autorizzate</option>{boot.centers.map(c=><option key={c.name} value={c.name}>{demoText(c.branch || c.name)}</option>)}</select></Field>
      <Field label="Professionista"><select value={practitioner} onChange={e=>setPractitioner(e.target.value)}><option value="">Tutti</option>{boot.practitioners.map(p=><option key={p.name} value={p.name}>{demoText(p.practitioner_name)}</option>)}</select></Field>
      <Field label="Categoria di spesa"><select value={category} onChange={e=>setCategory(e.target.value)}><option value="">Tutte</option>{(boot.expense_categories || []).map(a=><option value={a.name} key={a.name}>{a.label}{a.active?'':' (storica)'}</option>)}</select></Field>
    </div><FormError error={error}/>{!data && !error && <p role="status">Caricamento valori economici…</p>}{data && <>
    <div className="metrics-grid finance-metrics">{kpis.map(([key,label])=><Metric key={key} label={label} value={moneyCell(data.totals[key])}/>)}</div>
    {data.totals.margin==null && <p className="scope-note">{category?'Il margine non si calcola per una singola categoria.':'Margine da determinare. Verifica le condizioni dei compensi e le fatture dei professionisti.'}</p>}
    <Disclosure className="finance-definitions" summary="Come leggere gli importi">{data.limitations.map(message=><p key={message}>{message}</p>)}</Disclosure>
    <h3>Confronto sedi</h3><DataTable rows={data.venues} columns={[{key:'label',label:'Sede'},...columns]}/>
    <h3>Andamento mensile</h3><DataTable rows={data.months} columns={[{key:'label',label:'Mese',render:reportMonth},...columns]}/>
    {detailed && <a className="button secondary" href={'/api/method/centrochange_core.finance.exports.management?'+new URLSearchParams({center:venue,start,end,practitioner,category})}>Esporta risultati e dettaglio CSV</a>}
    {detailed && <><h3>Documenti del report</h3><p className="scope-note">Le righe distinguono le singole prestazioni e le voci attribuite a ciascun documento.</p><DataTable rows={data.documents.slice(sourcePage*30,(sourcePage+1)*30)} columns={[{key:'date',label:'Data',render:displayDate},{key:'type',label:'Tipo',render:v=>sourceTypes[String(v)] || String(v)},{key:'name',label:'Documento',render:(_,r)=>sourceDocument(r)},{key:'label',label:'Sede'},{key:'amount',label:'Importo',render:(v,r)=>r.measure==='missing'?'Da determinare':moneyCell(v)},{key:'measure',label:'Voce',render:v=>kpis.find(([key])=>key===v)?.[1] || 'Compenso da determinare'}]}/>{data.documents.length>30 && <div className="button-group"><Button variant="secondary" disabled={!sourcePage} onClick={()=>setSourcePage(sourcePage-1)}>Precedenti</Button><span>Pagina {sourcePage+1} di {Math.ceil(data.documents.length/30)}</span><Button variant="secondary" disabled={(sourcePage+1)*30>=data.documents.length} onClick={()=>setSourcePage(sourcePage+1)}>Successive</Button></div>}</>}
  </>}</div></section>
}

function PatientDesk({center,boot,operations,feedback}: Props) {
  const [patient,setPatient]=useState('')
  const [query,setQuery]=useState('')
  const [options,setOptions]=useState<Boot['patients']>(operations?.patients || [])
  const [error,setError]=useState('')
  useEffect(()=>{
    let live=true
    const timer=setTimeout(()=>finance<{patients:Boot['patients']}>('patient_reporting.payment_patients',{center,query})
      .then(value=>{if(live){setOptions(value.patients);setError('')}})
      .catch(cause=>{if(live)setError(failure(cause))}),180)
    return ()=>{live=false;clearTimeout(timer)}
  },[center,query])
  return <div className="finance-sections">
    <section className="panel panel-body finance-panel finance-picker"><h2>Pagamenti pazienti</h2>
      <SearchableSelect label="Paziente" value={patient} onChange={setPatient} onQueryChange={setQuery}
        options={options.map(p=>({value:p.name,label:demoText(p.patient_name)}))}/>
      <FormError error={error}/>
      {!patient && <p className="scope-note">Scegli un paziente per consultare le sedute, registrare un pagamento o preparare una fattura.</p>}
    </section>
    {patient && <PatientBilling key={patient} patient={patient} center={center} canWrite={boot.can_write} feedback={feedback}/>}
  </div>
}

function InvoiceFiles({center,name,manager}: {center:string;name:string;manager:boolean}) {
  const [checks,setChecks]=useState<string[]>([])
  const [running,setRunning]=useState(false)
  const [issue,setIssue]=useState('')
  async function check() {
    setRunning(true);setIssue('');setChecks([])
    try { setChecks(await finance<string[]>('documents.readiness',{center,name})) }
    catch(cause) { setIssue(failure(cause)) }
    finally { setRunning(false) }
  }
  const [files,setFiles]=useState<{file_name:string;file_url:string}[]>([])
  const [error,setError]=useState('')
  useEffect(()=>{
    let live=true
    finance<typeof files>('attachments.list_for_document',{doctype:'Sales Invoice',name})
      .then(rows=>{if(live)setFiles(rows.filter(f=>f.file_url.startsWith('/private/files/') && /\.xml$/i.test(f.file_name)))})
      .catch(cause=>{if(live)setError(failure(cause))})
    return ()=>{live=false}
  },[name])
  const pdf='/api/method/centrochange_core.finance.documents.pdf?' + new URLSearchParams({center,doctype:'Sales Invoice',name})
  return <><div className="button-group">
    <a className="button secondary" href={pdf} target="_blank" rel="noreferrer">PDF e stampa</a>
    {files.map(file=><a className="button secondary" download key={file.file_url} href={file.file_url}>Scarica XML · {file.file_name}</a>)}
    {manager&&<Button variant="secondary" disabled={running} onClick={check}>{running?'Verifica in corso…':'Controlli SdI e TS'}</Button>}
  </div><FormError error={error}/><FormError error={issue}/>
    {manager&&checks.length>0&&<section aria-live="polite">
      <h4>Verifica preliminare</h4>
      <ul>{checks.map(line=><li key={line}>{line}</li>)}</ul>
      <p className="scope-note">I controlli usano le anagrafiche attuali. Nessuna trasmissione attiva.</p>
    </section>}</>
}

function IssuedInvoices({boot,center,feedback}: Omit<Props,'operations'>) {
  const [term,setTerm]=useState(''), [rows,setRows]=useState<Row[]>([]), [selected,setSelected]=useState<Row|null>(null)
  const [error,setError]=useState(''),[revision,setRevision]=useState(0),[page,setPage]=useState(0),[more,setMore]=useState(false)
  useEffect(()=>{
    let live=true
    const timer=setTimeout(()=>finance<{rows:Row[];has_more:boolean}>('reporting.records',{center,doctype:'Sales Invoice',search:term,limit:40,offset:page*40})
      .then(d=>{if(live){setRows(d.rows);setMore(d.has_more);setError('')}}).catch(e=>{if(live){setError(failure(e));setRows([]);setMore(false)}}),120)
    return ()=>{live=false;clearTimeout(timer)}
  },[center,term,revision,page])
  return <section className="panel finance-panel"><div className="panel-toolbar"><h2>Fatture emesse</h2><Field label="Cerca fattura o intestatario"><input value={term} onChange={e=>{setTerm(e.target.value);setPage(0);setSelected(null)}}/></Field></div><FormError error={error}/>
    <DataTable rows={rows} onRow={setSelected} columns={[{key:'name',label:'Numero'},{key:'posting_date',label:'Data',render:displayDate},{key:'party_label',label:'Intestatario',render:(_,r)=>demoText(r.party_label||r.customer_name||r.customer)},{key:'grand_total',label:'Totale',render:moneyCell},{key:'outstanding_amount',label:'Residuo',render:moneyCell}]}/>
    {(page>0||more) && <div className="button-group"><Button variant="secondary" disabled={!page} onClick={()=>{setSelected(null);setPage(page-1)}}>Precedente</Button><Button variant="secondary" disabled={!more} onClick={()=>{setSelected(null);setPage(page+1)}}>Successiva</Button></div>}
    {selected && <section className="detail-section" key={String(selected.name)}><h3>{String(selected.name)}</h3>{Number(selected.docstatus)===1 && <InvoiceFiles manager={boot.is_manager} center={center} name={String(selected.name)}/>}<FinanceActions row={selected} center={center} canWrite={boot.can_write} feedback={feedback} onChange={()=>{setSelected(null);setRevision(revision+1)}}/></section>}</section>
}

function SupplierDirectory({center}: {center: string}) {
  const {rows:suppliers,error}=useCurrentSuppliers(center)
  const [query, setQuery] = useState('')
  const term = query.trim().toLocaleLowerCase('it-IT')
  const visible = (suppliers || []).filter(row => [row.supplier_name || row.name, row.tax_id].some(value =>
    String(value || '').toLocaleLowerCase('it-IT').includes(term)))
  const sections = [
    {title: 'Professionisti del centro', professional: true, label: 'Professionista', empty: 'Nessun professionista collegato alla fatturazione.'},
    {title: 'Fornitori esterni', professional: false, label: 'Fornitore', empty: 'Nessun fornitore esterno presente.'},
  ]
  return <section className="panel panel-body finance-panel finance-directory">
    <h2>Fornitori</h2>
    <Field label="Cerca per nome o identificativo fiscale"><input type="search" value={query} onChange={e=>setQuery(e.target.value)}/></Field>
    <FormError error={error}/>{!suppliers && !error && <p role="status">Caricamento fornitori…</p>}
    {suppliers && sections.map(group=>{
      const rows = visible.filter(row => Boolean(row.is_practitioner) === group.professional)
      return <section className="finance-directory-group" key={group.title}><h3>{group.title}</h3>
        {rows.length ? <DataTable rows={rows} columns={[
          {key:'supplier_name', label:group.label, render:(value,r)=>String(value || r.name)},
          {key:'tax_id', label:'Identificativo fiscale', render:value=>String(value || '—')}
        ]}/> : <p className="scope-note">{term ? 'Nessun risultato per questa ricerca.' : group.empty}</p>}
      </section>
    })}
  </section>
}

export function FinanceView(props: Props) {
  const {center,feedback}=props
  const [updated,setUpdated]=useState<ExpenseCategory[]|null>(null)
  useEffect(()=>setUpdated(null),[center,props.boot.expense_categories])
  const boot=updated ? {...props.boot,expense_categories:updated} : props.boot
  const allowedTabs = boot.can_write ? tabs : tabs.filter(t=>['Fatture emesse','Fatture ricevute','Fornitori','Esportazioni'].includes(t))
  const [tab,setTab]=useState<Tab>(allowedTabs[0])
  const [professional,setProfessional]=useState('')
  function switchTab(event:KeyboardEvent<HTMLButtonElement>,i:number) {
    const n=allowedTabs.length
    const target=({ArrowRight:(i+1)%n, ArrowLeft:(i+n-1)%n, Home:0, End:n-1} as Record<string,number>)[event.key]
    if(target===undefined) return
    event.preventDefault();setTab(allowedTabs[target]);event.currentTarget.parentElement?.querySelectorAll('button')[target]?.focus()
  }
  return <div className="finance-workspace"><Heading title="Finanza" subtitle="Incassi, fatture e andamento economico del centro"/><div className="finance-status"><span>{boot.synthetic === false ? 'Contabilità locale · Trasmissioni disattivate' : 'Ambiente di test · Documenti di prova'}</span></div>
    <nav className="tab-nav finance-tabs" role="tablist" aria-label="Aree finanza">{allowedTabs.map((t,i)=><button type="button" id={'finance-tab-'+i} aria-controls="finance-content" tabIndex={t===tab?0:-1} onKeyDown={e=>switchTab(e,i)} role="tab" aria-selected={tab===t} key={t} onClick={()=>setTab(t)}>{t}</button>)}</nav><div id="finance-content" role="tabpanel" aria-labelledby={'finance-tab-'+allowedTabs.indexOf(tab)}>
    {(tab==='Panoramica economica'||tab==='Report economici') && <EconomicOverview key={center} center={center} boot={boot} detailed={tab==='Report economici'}/>}
    {tab==='Report economici' && <FinanceQueue center={center} boot={boot} feedback={feedback}/>}
    {tab==='Esportazioni' && <FinanceExports center={center}/>}
    {tab==='Pagamenti pazienti' && <PatientDesk {...props}/>}
    {tab==='Fatture emesse' && <IssuedInvoices key={center} {...props}/>}
    {tab==='Fatture ricevute' && <SupplierIntake center={center} boot={boot} feedback={feedback}/>}
    {tab==='Compensi professionisti' && <section className="panel panel-body finance-panel"><h2>Compensi professionisti</h2><SearchableSelect label="Professionista" value={professional} onChange={setProfessional} options={boot.practitioners.map(p=>({value:p.name,label:demoText(p.practitioner_name)}))}/>{professional && <CompensationPanel key={professional} center={center} practitioner={professional} boot={boot} feedback={feedback}/>}</section>}
    {tab==='Fornitori' && <SupplierDirectory center={center}/>}
    {tab==='Impostazioni amministrative' && <div className="finance-sections" aria-label="Impostazioni amministrative">{boot.is_manager && <PaymentConfiguration feedback={feedback}/>}<ExpenseConfiguration center={center} boot={boot} feedback={feedback} onSaved={setUpdated}/><InvoiceSettings center={center} canWrite={boot.is_manager} feedback={feedback}/></div>}
  </div></div>
}
