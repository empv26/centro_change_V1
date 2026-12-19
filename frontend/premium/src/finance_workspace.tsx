import { Download, FileText, Mail, ShieldCheck } from 'lucide-react'
import { BalanceState, invoiceMoney, monthPeriod, PaymentFilter, PeriodPicker, RegisterSummary, type Period, type Summary } from './invoice_register'
import { paymentMethodLabel } from './display_names'
import { FinanceExports } from './finance_exports'
import { useEffect, useState, type KeyboardEvent } from 'react'
import { type Boot, type ExpenseCategory, type FinanceBoot, type Row, finance, ops, money, displayDate } from './api'
import { getCached, setCached } from './view_cache'
import { Button, DataTable, Disclosure, Drawer, Empty, Field, FormError, Heading, Metric, SearchableSelect, type Feedback } from './ui'
import { PatientBilling, PaymentConfiguration } from './patient_billing'
import { CompensationPanel } from './compensation'
import { SupplierIntake, ExpenseConfiguration, useCurrentSuppliers } from './supplier_intake'
import { FinanceActions } from './finance_actions'
import { FinanceQueue } from './finance_queue'
import { InvoiceSettings } from './invoice_settings'
import { demoText } from './demo_labels'

const tabs = ['Riepilogo', 'Fatture emesse', 'Fatture ricevute', 'Pagamenti pazienti', 'Spese', 'Compensi professionisti', 'Report', 'Fornitori', 'Esportazioni', 'Impostazioni'] as const
type Tab = typeof tabs[number]
type Props = { boot: FinanceBoot; operations: Boot | null; center: string; feedback: Feedback }
const failure = (cause: unknown) => cause instanceof Error ? cause.message : 'Caricamento non riuscito.'
const sourceTypes: Record<string,string> = {'Sales Invoice':'Fattura emessa','CC Economic Source Link':'Prestazione','Purchase Invoice':'Fattura ricevuta','Payment Entry':'Pagamento','Patient Appointment':'Seduta','CC Operational Receipt':'Incasso seduta','CC Compensation Statement':'Prospetto compensi'}
const moneyCell = (value: unknown) => value === null || value === undefined ? 'Da determinare' : money(value)
const kpiTone: Record<string, 'primary' | 'positive' | 'warning' | 'danger' | 'neutral'> = {
  revenue: 'primary',
  collected: 'positive',
  margin: 'positive',
  operating_due: 'warning',
  receivables: 'warning',
  theoretical: 'neutral',
  overhead: 'danger',
  supplier_due: 'danger',
  supplier_paid: 'neutral',
}
const kpis: [string, string][] = [
  ['revenue', 'Fatturato netto'], ['collected','Incassi effettivi'], ['operating_due','Sedute da incassare, non fatturate'],
  ['receivables','Fatture da incassare'], ['theoretical','Compensi dovuti'], ['authorized','Compensi autorizzati'],
  ['professional_paid','Compensi pagati'], ['purchase','Fatture ricevute al netto delle imposte'], ['overhead','Costi generali'],
  ['supplier_due','Da pagare ai fornitori'], ['supplier_paid','Pagamenti ai fornitori'], ['margin','Risultato economico'],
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

function EconomicOverview({boot,detailed,expenses=false,period}:{boot:FinanceBoot; detailed:boolean; expenses?:boolean; period:Period}) {
  const {start,end}=period
  const [venue, setVenue] = useState('*')
  const [practitioner, setPractitioner] = useState('')
  const [category, setCategory] = useState('')
  const [sourcePage,setSourcePage]=useState(0)
  const econCacheKey = `finance-econ:${venue}:${boot.center}:${start}:${end}:${practitioner}:${category}:${detailed||expenses?1:0}`
  const [data, setData] = useState<Overview | null>(() => getCached<Overview>(econCacheKey) ?? null)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    const cached = getCached<Overview>(econCacheKey)
    setError(''); setSourcePage(0)
    if (cached) setData(cached)
    else setData(null)
    finance<Overview>('economics.dashboard',{center:venue,company_anchor:boot.center,start,end,practitioner,category,include_documents:detailed||expenses?1:0})
      .then(result => { if (live) { setData(result); setCached(econCacheKey, result) } })
      .catch(cause => { if (live) { setData(null); setError(failure(cause)) } })
    return () => { live = false }
  }, [venue,boot.center,start,end,practitioner,category,detailed,expenses,econCacheKey])
  const columns = [{key:'revenue',label:'Fatturato netto',render:moneyCell},{key:'collected',label:'Incassi',render:moneyCell},{key:'overhead',label:'Costi generali',render:moneyCell},{key:'theoretical',label:'Compensi dovuti',render:moneyCell},{key:'margin',label:'Risultato',render:moneyCell}]
  return <section className="panel finance-panel"><div className="panel-toolbar"><h2>{expenses ? 'Spese' : detailed ? 'Report' : 'Riepilogo'}</h2></div>
    <div className="panel-body finance-report-body">{(detailed||expenses) && <div className="finance-filters">
    {detailed && <Field label="Sede"><select value={venue} onChange={e=>setVenue(e.target.value)}><option value="*">Tutte le sedi autorizzate</option>{boot.centers.map(c=><option key={c.name} value={c.name}>{demoText(c.branch || c.name)}</option>)}</select></Field>}
      {detailed && <Field label="Professionista"><select value={practitioner} onChange={e=>setPractitioner(e.target.value)}><option value="">Tutti</option>{boot.practitioners.map(p=><option key={p.name} value={p.name}>{demoText(p.practitioner_name)}</option>)}</select></Field>}
      {(detailed || expenses) && <Field label="Categoria di spesa"><select value={category} onChange={e=>setCategory(e.target.value)}><option value="">Tutte</option>{(boot.expense_categories || []).map(a=><option value={a.name} key={a.name}>{a.label}{a.active?'':' (storica)'}</option>)}</select></Field>}
    </div>}<FormError error={error}/>{!data && !error && <p className="panel-loading" role="status">Caricamento valori economici…</p>}{data && <>
    {expenses && <p>Le spese generali escludono le fatture dei professionisti. I compensi sono già inclusi nel calcolo del risultato economico.</p>}
    <div className="metrics-grid finance-metrics">{kpis.filter(([key])=>detailed || (expenses
      ? (category ? ['overhead'] : ['overhead','supplier_due','supplier_paid']).includes(key)
      : ['revenue','collected','operating_due','receivables','theoretical','overhead','supplier_due','margin'].includes(key))).map(([key,label])=><Metric key={key} label={label} value={moneyCell(data.totals[key])} tone={kpiTone[key] ?? "primary"}/>)}</div>
    {!expenses && data.totals.margin==null && <p className="scope-note">{category?'Il risultato si calcola su tutte le categorie.':'Risultato da calcolare. Verifica le condizioni dei compensi e le fatture dei professionisti.'}</p>}
    <Disclosure className="finance-definitions" summary="Come leggere gli importi">{data.limitations.map(message=><p key={message}>{message}</p>)}</Disclosure>
    {detailed && <><h3>Confronto sedi</h3><DataTable rows={data.venues} columns={[{key:'label',label:'Sede'},...columns]}/></>}
    {expenses && <><h3>Dettaglio spese generali</h3>
      <DataTable rows={data.documents.filter(r=>r.measure==='overhead')} emptyTitle="Nessuna spesa generale nel periodo" columns={[
        {key:'date',label:'Data',render:displayDate},{key:'name',label:'Documento',render:(_,r)=>sourceDocument(r)},
        {key:'category',label:'Categoria',render:v=>boot.expense_categories?.find(c=>c.name===v)?.label || 'Altre spese'},
        {key:'amount',label:'Importo',render:moneyCell}
      ]}/></>}
    {!expenses && <><h3>Andamento mensile</h3><DataTable rows={data.months} columns={[{key:'label',label:'Mese',render:reportMonth},...columns]}/></>}
    {detailed && <a className="button secondary" href={'/api/method/centrochange_core.finance.exports.management?'+new URLSearchParams({center:venue,company_anchor:boot.center,start,end,practitioner,category})}>Esporta risultati e dettaglio CSV</a>}
    {detailed && <><h3>Documenti del report</h3><p className="scope-note">Le righe distinguono le singole prestazioni e le voci attribuite a ciascun documento.</p><DataTable rows={data.documents.slice(sourcePage*30,(sourcePage+1)*30)} columns={[{key:'date',label:'Data',render:displayDate},{key:'type',label:'Tipo',render:v=>sourceTypes[String(v)] || String(v)},{key:'name',label:'Documento',render:(_,r)=>sourceDocument(r)},{key:'label',label:'Sede'},{key:'amount',label:'Importo',render:(v,r)=>r.measure==='missing'?'Da determinare':moneyCell(v)},{key:'measure',label:'Voce',render:v=>kpis.find(([key])=>key===v)?.[1] || 'Compenso da determinare'}]}/>{data.documents.length>30 && <div className="button-group"><Button variant="secondary" disabled={!sourcePage} onClick={()=>setSourcePage(sourcePage-1)}>Precedenti</Button><span>Pagina {sourcePage+1} di {Math.ceil(data.documents.length/30)}</span><Button variant="secondary" disabled={(sourcePage+1)*30>=data.documents.length} onClick={()=>setSourcePage(sourcePage+1)}>Successive</Button></div>}</>}
  </>}</div></section>
}

function PatientDesk({center,boot,operations,feedback}: Props) {
  const [patient,setPatient]=useState('')
  const [office,setOffice]=useState(center)
  const [query,setQuery]=useState('')
  const [options,setOptions]=useState<Boot['patients']>(operations?.patients || [])
  const [error,setError]=useState('')
  useEffect(()=>{
    let live=true
    const timer=setTimeout(()=>finance<{patients:Boot['patients']}>('patient_reporting.payment_patients',{center,query,company_view:1})
      .then(value=>{if(live){setOptions(value.patients);setError('')}})
      .catch(cause=>{if(live)setError(failure(cause))}),180)
    return ()=>{live=false;clearTimeout(timer)}
  },[center,query])
  return <div className="finance-sections">
    <section className="panel panel-body finance-panel finance-picker"><h2>Pagamenti pazienti</h2>
      <SearchableSelect label="Paziente" value={patient} onChange={v=>{setOffice(options.find(p=>p.name===v)?.billing_center || center);setPatient(v)}} onQueryChange={setQuery}
        options={options.map(p=>({value:p.name,label:demoText(p.patient_name)}))}/>
      <FormError error={error}/>
      {!patient && <>
        <p className="scope-note">Scegli un paziente per consultare le sedute, registrare un pagamento o preparare una fattura.</p>
        {options.length > 0 && <div className="quick-pick-section">
          <h3>Selezione rapida ({options.length})</h3>
          <div className="quick-pick-grid">{options.slice(0, 12).map(p => (
            <button type="button" key={p.name} className="quick-pick-card" onClick={() => { setOffice(p.billing_center || center); setPatient(p.name) }}>
              <span>{demoText(p.patient_name)}</span><span aria-hidden="true">→</span>
            </button>
          ))}</div>
        </div>}
      </>}
    </section>
    {patient && <PatientBilling key={patient} patient={patient} center={office} canWrite={boot.can_write} feedback={feedback}/>}
  </div>
}

function InvoiceFiles({center,name,manager,currency}: {center:string;name:string;manager:boolean;currency:unknown}) {
  const [checks,setChecks]=useState<string[]>([])
  const [running,setRunning]=useState(false)
  const [issue,setIssue]=useState('')
  async function check() {
    setRunning(true);setIssue('');setChecks([])
    try { setChecks(await finance<string[]>('documents.readiness',{center,name})) }
    catch(cause) { setIssue(failure(cause)) }
    finally { setRunning(false) }
  }
  const [mail,setMail]=useState('')
  const [mailRunning,setMailRunning]=useState(false)
  async function simulateMail(){
    setMailRunning(true);setIssue('');setMail('')
    try{
      const data=await ops<{replay:boolean}>('mail_events.invoice',{center,name},true)
      setMail(data.replay?'Email già simulata per questa fattura. Nessun invio.':'Email simulata senza allegati. Nessun invio.')
    }catch(cause){setIssue(failure(cause))}
    finally{setMailRunning(false)}
  }
  const [history,setHistory]=useState<{sessions:string[];payments:Row[];can_simulate_mail?:boolean}|null>(null)
  const [historyError,setHistoryError]=useState('')
  useEffect(()=>{
    let live=true
    finance<typeof history>('documents.detail',{center,doctype:'Sales Invoice',name,include_history:1})
      .then(result=>{if(live)setHistory(result)})
      .catch(cause=>{if(live)setHistoryError(failure(cause))})
    return ()=>{live=false}
  },[center,name])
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
  return <>
    <a className="button primary invoice-primary-cta" href={pdf} target="_blank" rel="noreferrer"><FileText size={16} aria-hidden="true"/> PDF e stampa</a>
    {(files.length > 0 || history?.can_simulate_mail || manager) && <div className="invoice-action-grid">
      {files.map(file=><a className="button secondary" download key={file.file_url} href={file.file_url} title={file.file_name}><Download size={15} aria-hidden="true"/> Scarica XML</a>)}
      {manager&&<Button variant="secondary" disabled={running||mailRunning} onClick={check}><ShieldCheck size={15} aria-hidden="true"/> {running?'Verifica…':'Verifica dati fiscali'}</Button>}
      {history?.can_simulate_mail&&<Button variant="secondary" className={files.length === 0 && !manager ? 'invoice-action-full' : ''} disabled={running||mailRunning||!!mail} onClick={simulateMail}><Mail size={15} aria-hidden="true"/> {mailRunning?'Simulazione…':'Simula email sulla fattura'}</Button>}
    </div>}
    <FormError error={error}/><FormError error={issue}/>
    {mail&&<p className="detail-note-callout" role="status">{mail}</p>}
    <FormError error={historyError}/>
    {history && <>
      {!!history.sessions?.length && <div className="invoice-info-card">
        <h4>Sedute in fattura</h4>
        <div className="invoice-info-list">{history.sessions.map((d,i)=><div className="invoice-info-row" key={i}><span>Seduta svolta</span><strong>{displayDate(d)}</strong></div>)}</div>
      </div>}
      <div className="invoice-info-card">
        <h4>Pagamenti collegati</h4>
        <div className="invoice-info-list">
          {history.payments?.length ? history.payments.map((entry,i)=><div className="invoice-info-row" key={i}>
            <span>{displayDate(entry.date)} · {paymentMethodLabel(entry.method)}</span>
            <strong>{invoiceMoney(entry.amount,currency)}</strong>
          </div>) : <p className="invoice-empty-note">Nessun pagamento collegato visibile.</p>}
        </div>
      </div>
    </>}
    {manager&&checks.length>0&&<section aria-live="polite">
      <h4>Verifica preliminare</h4>
      <ul>{checks.map(line=><li key={line}>{line}</li>)}</ul>
      <p className="scope-note">I controlli usano le anagrafiche attuali. Nessuna trasmissione attiva.</p>
    </section>}</>
}

function IssuedInvoices({boot,center,feedback,period,create}: Omit<Props,'operations'> & {period:Period;create:()=>void}) {
  const [term,setTerm]=useState(''), [state,setState]=useState('all'), [selected,setSelected]=useState<Row|null>(null)
  const [error,setError]=useState(''),[revision,setRevision]=useState(0),[page,setPage]=useState(0)
  const {start,end}=period
  const issuedCacheKey=`finance-issued:${center}:${term}:${page}:${start}:${end}:${state}`
  const [data,setData]=useState<{rows:Row[];has_more:boolean;summary?:Summary}|null>(() => getCached<{rows:Row[];has_more:boolean;summary?:Summary}>(issuedCacheKey) ?? null)
  const params={center,company_view:'1',doctype:'Sales Invoice',search:term,from_date:start,to_date:end,settlement:state}
  useEffect(()=>{
    let live=true
    const cached=revision===0 ? getCached<NonNullable<typeof data>>(issuedCacheKey) : undefined
    setSelected(null);setError('')
    if(cached) setData(cached)
    else setData(null)
    const runFetch=()=>finance<NonNullable<typeof data>>('reporting.records',{...params,limit:40,offset:page*40})
      .then(d=>{if(live){setData(d);setCached(issuedCacheKey,d)}})
      .catch(e=>{if(live){setData(null);setError(failure(e))}})
    if(!term){
      void runFetch()
      return ()=>{live=false}
    }
    const timer=setTimeout(()=>{ void runFetch() },150)
    return ()=>{live=false;clearTimeout(timer)}
  },[center,term,revision,page,start,end,state,issuedCacheKey])
  const documentCenter=String(selected?.cc_center || center)
  return <section className="panel panel-body finance-panel finance-intake">
    <div className="section-head"><h2>Fatture emesse</h2>
      {boot.can_write && <Button onClick={create}>Crea fattura per un paziente</Button>}
    </div>
    <div className="register-filters">
      <Field label={boot.can_write?'Cerca fattura, intestatario o paziente':'Cerca fattura o intestatario'}><input type="search" maxLength={100} value={term} onChange={e=>{setTerm(e.target.value);setPage(0)}}/></Field>
      <PaymentFilter value={state} change={v=>{setPage(0);setState(v)}}/>
    </div>
    <FormError error={error}/>
    {!data && !error && <p className="panel-loading" role="status">Caricamento fatture…</p>}
    {data?.summary && <RegisterSummary data={data.summary} params={params}/>}
    {data && <div className="register-table"><DataTable rows={data.rows} onRow={setSelected}
      emptyTitle="Nessuna fattura emessa per questa ricerca" emptyDetail="Cambia il periodo o i filtri."
      columns={[
        {key:'name',label:'Numero',render:v=><button type="button" className="link-button">{demoText(v)}</button>}, {key:'posting_date',label:'Data',render:displayDate},
        {key:'party_label',label:'Intestatario',render:(_,r)=>demoText(r.party_label||r.customer_name||r.customer)},
        {key:'grand_total',label:'Totale',render:(v,r)=>invoiceMoney(v,r.currency)},
        {key:'outstanding_amount',label:'Residuo',render:(v,r)=>['paid','partial','open'].includes(String(r.settlement))?moneyCell(v):'—'},
        {key:'settlement',label:'Stato',render:v=><BalanceState state={v}/>},
        {key:'pdf',label:'Documento',render:(_,r)=>Number(r.docstatus)===1 ?
          <a className="link-button" target="_blank" rel="noreferrer" onClick={e=>e.stopPropagation()}
            href={'/api/method/centrochange_core.finance.documents.pdf?'+new URLSearchParams({center:String(r.cc_center||center),doctype:'Sales Invoice',name:String(r.name)})}>Apri PDF</a>:'—'}
      ]}/></div>}
    {data && (page>0||data.has_more) && <div className="button-group"><Button variant="secondary" disabled={!page} onClick={()=>setPage(page-1)}>Precedente</Button><Button variant="secondary" disabled={!data.has_more} onClick={()=>setPage(page+1)}>Successiva</Button></div>}
    {selected && <Drawer title={selected.is_return?'Nota di credito':'Fattura emessa'} onClose={()=>setSelected(null)}>
      <div key={String(selected.name)}>
        <div className="invoice-drawer-content">
          <div className="invoice-hero">
            <div className="invoice-hero-top">
              <div>
                <h3 className="invoice-hero-number">{demoText(selected.name)}</h3>
                <p className="invoice-hero-meta">{displayDate(selected.posting_date)} · {demoText(selected.party_label||selected.customer_name||selected.customer)}</p>
              </div>
              <BalanceState state={selected.settlement}/>
            </div>
            <div className="invoice-hero-total-row">
              <span>Totale documento</span>
              <strong className="invoice-hero-amount">{invoiceMoney(selected.grand_total,selected.currency)}</strong>
            </div>
            {['partial','open'].includes(String(selected.settlement)) && <div className="invoice-info-row">
              <span>Ancora da incassare</span>
              <strong>{moneyCell(selected.outstanding_amount)}</strong>
            </div>}
          </div>
          {Number(selected.docstatus)===1 && <InvoiceFiles currency={selected.currency} manager={boot.is_manager} center={documentCenter} name={String(selected.name)}/>}
        </div>
        {boot.can_write && <div className="invoice-danger-zone">
          <span className="invoice-danger-label">Azioni sul documento</span>
          <FinanceActions row={selected} center={documentCenter} canWrite={boot.can_write} feedback={feedback} onChange={()=>setRevision(revision+1)}/>
        </div>}
      </div>
    </Drawer>}
  </section>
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
    <FormError error={error}/>{!suppliers && !error && <p className="panel-loading" role="status">Caricamento fornitori…</p>}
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
  const [expenseRevision,refreshExpenses]=useState(0)
  const [updated,setUpdated]=useState<ExpenseCategory[]|null>(null)
  useEffect(()=>setUpdated(null),[center,props.boot.expense_categories])
  const boot={...props.boot, practitioners:props.boot.administration_team ?? props.boot.practitioners,
    expense_categories:updated ?? props.boot.expense_categories}
  const allowedTabs = boot.can_write ? tabs : tabs.filter(t=>['Fatture emesse','Fatture ricevute','Fornitori','Esportazioni'].includes(t))
  const [tab,setTab]=useState<Tab>(allowedTabs[0])
  const [period,setPeriod]=useState(()=>monthPeriod())
  const periodKey=center+period.start+period.end
  const [professional,setProfessional]=useState('')
  function switchTab(event:KeyboardEvent<HTMLButtonElement>,i:number) {
    const n=allowedTabs.length
    const target=({ArrowRight:(i+1)%n, ArrowLeft:(i+n-1)%n, Home:0, End:n-1} as Record<string,number>)[event.key]
    if(target===undefined) return
    event.preventDefault();setTab(allowedTabs[target]);event.currentTarget.parentElement?.querySelectorAll('button')[target]?.focus()
  }
  return <div className="finance-workspace"><Heading eyebrow="GESTIONE" title="Amministrazione" subtitle="Pagamenti, fatture e spese di tutte le sedi a cui hai accesso."/><div className="finance-status"><span>{boot.synthetic === false ? 'Invii disattivati' : 'Ambiente di test · Documenti di prova'}</span></div>
    <nav className={'tab-nav finance-tabs'+(boot.can_write?' finance-full':'')} role="tablist" aria-label="Amministrazione">{allowedTabs.map((t,i)=><button type="button" className={[boot.can_write && i>=7 ? 'finance-utility' : '', (t === 'Pagamenti pazienti' || t === 'Fornitori') ? 'finance-tab-group-start' : ''].filter(Boolean).join(' ')} id={'finance-tab-'+i} aria-controls="finance-content" tabIndex={t===tab?0:-1} onKeyDown={e=>switchTab(e,i)} role="tab" aria-selected={tab===t} key={t} onClick={()=>setTab(t)}>{t}</button>)}</nav><div id="finance-content" role="tabpanel" aria-labelledby={'finance-tab-'+allowedTabs.indexOf(tab)}>
    {['Riepilogo','Report','Spese','Fatture emesse','Fatture ricevute','Esportazioni'].includes(tab) &&
      <PeriodPicker period={period} change={setPeriod}/>}
    {(tab==='Riepilogo'||tab==='Report'||tab==='Spese') && <EconomicOverview period={period} key={tab+expenseRevision} expenses={tab==='Spese'} boot={boot} detailed={tab==='Report'}/>}
    {tab==='Spese' && <SupplierIntake key={periodKey} period={period} expenses onChange={()=>refreshExpenses(n=>n+1)} center={center} boot={boot} feedback={feedback}/>}
    {tab==='Report' && <FinanceQueue center={center} boot={boot} feedback={feedback}/>}
    {tab==='Esportazioni' && <FinanceExports period={period} center={center}/>}
    {tab==='Pagamenti pazienti' && <PatientDesk {...props}/>}
    {tab==='Fatture emesse' && <IssuedInvoices key={periodKey} period={period} create={()=>setTab('Pagamenti pazienti')} {...props}/>}
    {tab==='Fatture ricevute' && <SupplierIntake key={periodKey} period={period} center={center} boot={boot} feedback={feedback}/>}
    {tab==='Compensi professionisti' && <section className="panel panel-body finance-panel"><h2>Compensi professionisti</h2><SearchableSelect label="Professionista" value={professional} onChange={setProfessional} options={boot.practitioners.map(p=>({value:p.name,label:demoText(p.practitioner_name)}))}/>{!professional && boot.practitioners.length > 0 && <div className="quick-pick-section"><h3>Professionisti attivi ({boot.practitioners.length})</h3><div className="quick-pick-grid">{boot.practitioners.map(p => (<button type="button" key={p.name} className="quick-pick-card" onClick={() => setProfessional(p.name)}><span>{demoText(p.practitioner_name)}</span><span aria-hidden="true">→</span></button>))}</div></div>}{professional && <CompensationPanel companyView key={professional} center={boot.practitioners.find(p=>p.name===professional)?.offices?.[0] || center} practitioner={professional} boot={boot} feedback={feedback}/>}</section>}
    {tab==='Fornitori' && <SupplierDirectory center={center}/>}
    {tab==='Impostazioni' && <div className="finance-sections" aria-label="Impostazioni amministrative">{boot.is_manager && <PaymentConfiguration feedback={feedback}/>}<ExpenseConfiguration center={center} boot={boot} feedback={feedback} onSaved={setUpdated}/><InvoiceSettings center={center} canWrite={boot.is_manager} feedback={feedback}/></div>}
  </div></div>
}
