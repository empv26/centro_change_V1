import {useEffect, useMemo, useRef, useState} from 'react'
import {type Boot, type FinanceBoot, type Row, finance, ops, romeToday, money, displayDate, time} from './api'
import {getCached, setCached} from './view_cache'
import {Button, DataTable, DateInput, Empty, Field, Heading, Metric, type Feedback} from './ui'
import {centerName, practitionerName, practitionerNameFor, shortSiteFor, sortCenters} from './display_names'
import {demoPatient, serviceLabel} from './demo_labels'
import {FinanceReportsPage} from './finance_reports'

type Props = {boot: Boot; financeBoot?: FinanceBoot | null; center: string; feedback: Feedback; financeOnly?: boolean}
const states = ['Tutti', 'Saldata', 'Parziale', 'Da incassare', 'Non dovuto', 'Da definire', 'In programma']
export function ReportDashboard({boot, financeBoot, center, feedback, financeOnly = false}: Props) {
  const manager = Boolean(boot.is_manager || boot.roles.includes('CC Manager'))
  const allPractitioners = boot.all_practitioners?.length ? boot.all_practitioners : boot.practitioners
  const [siteFilter, setSiteFilter] = useState(() => boot.centers.length > 1 ? '*' : center)
  useEffect(() => { if (boot.centers.length <= 1) setSiteFilter(center) }, [boot.centers.length, center])
  const queryCenter = boot.centers.length > 1 ? siteFilter : center
  const [view, setView] = useState<'professional' | 'customer'>(financeOnly ? 'customer' : 'professional')
  const [practitioner, setPractitioner] = useState('')
  const [payment, setPayment] = useState('Tutti')
  const [start, setStart] = useState(romeToday().slice(0, 8) + '01')
  const [end, setEnd] = useState(romeToday())
  const [startValid, setStartValid] = useState(true)
  const [endValid, setEndValid] = useState(true)
  const valid = Boolean(startValid && endValid && start && end && start <= end && (Date.parse(end)-Date.parse(start)) <= 93*86400000)
  const actorScope = boot.actor?.user || center
  const reportCacheKey = `report-prof:${actorScope}:${manager ? 'm' : 'p'}:${queryCenter}:${start}:${end}:${practitioner}:${payment}`
  const initialReport = view === 'professional' && queryCenter && valid ? getCached<Row>(reportCacheKey) : undefined
  const [result, setResult] = useState<Row | null>(() => initialReport ?? null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(() => view === 'professional' && Boolean(queryCenter) && valid && !initialReport)
  const [refreshing, setRefreshing] = useState(false)
  const hasResultRef = useRef(Boolean(initialReport))
  useEffect(() => {
    if (view !== 'professional' || !queryCenter || !valid) {hasResultRef.current = false; setResult(null); setLoading(false); setRefreshing(false); return}
    const cached = getCached<Row>(reportCacheKey)
    let live = true
    if (cached) {
      hasResultRef.current = true
      setResult(cached); setError(''); setLoading(false); setRefreshing(false)
    } else {
      setError('')
      if (hasResultRef.current) { setRefreshing(true); setLoading(false) }
      else { setRefreshing(false); setLoading(true) }
    }
    const request = manager
      ? finance<Row>('report_dashboard.professional', {center: queryCenter,start,end,practitioner,payment_state:payment})
      : ops<Row>('reporting.sessions', {center: queryCenter,start,end,practitioner:practitioner || undefined, page:1,page_length:1000})
    request.then(value => {
      if (!manager && Number(value.total ?? 0) > 1000) throw new Error('Riduci il periodo per visualizzare tutti i risultati.')
      if (live) {
        hasResultRef.current = true
        setResult(value); setError(''); setLoading(false); setRefreshing(false)
        setCached(reportCacheKey, value)
      }
    }).catch(e => {
      if (live) { hasResultRef.current = false; setResult(null); setError(e instanceof Error ? e.message : 'Report non disponibile'); setLoading(false); setRefreshing(false) }
    })
    return () => {live = false}
  }, [view,queryCenter,start,end,practitioner,payment,valid,manager,reportCacheKey])
  const rows = (result?.appointments as Row[] | undefined) ?? []
  const metrics = useMemo(() => {
    const count = (state: string) => rows.filter(row => (row.operational_payment as Row | undefined)?.state === state).length
    return {performed: rows.filter(row => Boolean(row.cc_performed) && row.status !== 'Cancelled').length, pending:rows.filter(row => Boolean(row.cc_classified_to_close)).length, paid:count('Saldata'),partial:count('Parziale'),due:count('Da incassare')}
  }, [rows])
  const csv = '/api/method/centrochange_core.finance.report_dashboard.professional_export?' + new URLSearchParams({center: queryCenter,start,end,practitioner,payment_state:payment})
  const charts = [{title:'Sedute per stato esito',items:[{label:'Svolte',n:metrics.performed},{label:'Esito da registrare',n:metrics.pending}]}, ...(manager ? [{title:'Sedute per stato pagamento',items:[{label:'Saldata',n:metrics.paid},{label:'Parziale',n:metrics.partial},{label:'Da incassare',n:metrics.due}]}] : [])]
  return <>
    <Heading eyebrow="AREA OPERATIVA" title={view === 'professional' ? 'Report professionista' : 'Report intestatari'} subtitle="Sedute, esiti e pagamenti nel periodo selezionato." action={<div className="button-group">{!financeOnly && <Button variant={view==='professional'?'primary':'secondary'} onClick={() => setView('professional')}>Report professionista</Button>}{financeBoot && <Button variant={view==='customer'?'primary':'secondary'} onClick={() => setView('customer')}>Report intestatari</Button>}{view==='professional' && manager && <a className="button secondary" href={valid && result && !loading && !error ? csv : undefined} aria-disabled={!valid || !result || loading || !!error}>Esporta CSV</a>}</div>} />
    <section className="panel report-approved-filters"><div className="form-grid">
      {view==='professional' && boot.centers.length > 1 && <Field label="Sede"><select aria-label="Sede report" value={siteFilter} onChange={e=>setSiteFilter(e.target.value)}><option value="*">Tutte le sedi</option>{sortCenters(boot.centers).map(c=><option value={c.name} key={c.name}>{centerName(c)}</option>)}</select></Field>}
      {view==='professional' && <Field label="Professionista"><select value={practitioner} onChange={e=>setPractitioner(e.target.value)}><option value="">Tutti i professionisti</option>{allPractitioners.map(p=><option value={p.name} key={p.name}>{practitionerName(p)}</option>)}</select></Field>}
      <Field label="Dal"><DateInput value={start} onChange={setStart} onValidityChange={setStartValid} calendarLabel="data iniziale" required /></Field><Field label="Al"><DateInput value={end} onChange={setEnd} onValidityChange={setEndValid} calendarLabel="data finale" required /></Field>
      {view==='professional' && manager && <Field label="Stato pagamento"><select value={payment} onChange={e=>setPayment(e.target.value)}>{states.map(s=><option key={s}>{s}</option>)}</select></Field>}
    </div>{!valid && <p className="inline-error" role="alert">Inserisci un periodo valido di massimo 93 giorni.</p>}</section>
    {view==='customer' && financeBoot ? <FinanceReportsPage boot={financeBoot} generalBoot={boot} center={center} start={start} end={end} feedback={feedback} initialMode="customers" dashboard /> : <>
      {loading && !result && <section className="panel"><p className="panel-loading" role="status">Caricamento report…</p></section>}{error && <p role="alert" className="inline-error">{error}</p>}
      {result && <div className={refreshing ? 'panel-refreshing' : undefined}><div className="metrics-grid report-approved-metrics"><Metric label="Sedute totali" value={String(rows.length)} /><Metric label="Sedute svolte" value={String(metrics.performed)} tone="green"/><Metric label="Esiti da registrare" value={String(metrics.pending)} tone="amber"/>{manager && <><Metric label="Sedute saldate" value={String(metrics.paid)} tone="green"/><Metric label="Pagamenti parziali" value={String(metrics.partial)} tone="blue"/><Metric label="Da incassare" value={result.remaining_cents == null ? 'Da verificare' : money(Number(result.remaining_cents)/100)} tone="amber"/><Metric label="Incassato nel periodo" value={money(Number(result.cash_cents)/100)} tone="green"/></>}</div>
      <div className="report-approved-charts">{charts.map(chart=><section className="panel customer-status-chart" key={chart.title}><h2>{chart.title}</h2>{chart.items.every(x=>!x.n)?<p>Nessun dato nel periodo.</p>:<>{chart.title === "Sedute per stato esito" && <div className="report-donut" aria-hidden="true" style={{background:`conic-gradient(#21a262 0 ${Math.round(100*metrics.performed/Math.max(1,rows.length))}%, #f6b74b 0 ${Math.round(100*(metrics.performed+metrics.pending)/Math.max(1,rows.length))}%, #e7edf5 0)`}}><span>{rows.length}<small>Sedute</small></span></div>}{chart.items.map(item=><div className="customer-chart-row" key={item.label}><span>{item.label}</span><div className="customer-chart-track"><span style={{width:`${Math.round(100*item.n/Math.max(1, rows.length))}%`}} /></div><strong>{item.n}</strong></div>)}</>}</section>)}</div>
      <section className="panel report-approved-table"><h2>Dettaglio sedute</h2>{rows.length===0?<Empty title="Nessuna seduta nel periodo"/>:<DataTable rows={rows} columns={[{key:'appointment_date',label:'Data',render:displayDate},{key:'appointment_time',label:'Ora',render:time},{key:'patient_name',label:'Paziente',render:(v,r)=>demoPatient(r.patient,v,r.patient_first_name,r.patient_last_name)},{key:'practitioner_name',label:'Professionista',render:(v,r)=>practitionerNameFor(String(r.practitioner || ''),allPractitioners,String(v || ''))},...(boot.centers.length>1?[{key:'cc_center',label:'Sede',render:(v:unknown)=>v?<span className="site-pill">{shortSiteFor(String(v),boot.centers)}</span>:'—'}]:[]),{key:'cc_service_label',label:'Servizio',render:serviceLabel},{key:'status',label:'Esito',render:(v,r)=>r.cc_performed?'Svolta':v==='Cancelled'?'Annullata':r.cc_closure_state==='Closed'?'Non svolta':r.cc_classified_to_close?'Esito da registrare':'In programma'},...(manager?[{key:'operational_payment',label:'Pagamento',render:(v:unknown)=>String((v as Row)?.state ?? 'Da verificare')},{key:'cc_price_snapshot',label:'Tariffa',render:(v:unknown)=>v==null?'—':money(v)}]:[])]}/>}</section></div>}
    </>}
  </>
}
