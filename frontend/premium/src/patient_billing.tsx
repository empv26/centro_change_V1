import { useEffect, useRef, useState } from 'react'
import { displayDate, finance, money, requestKey, romeToday } from './api'
import { getCached, setCached } from './view_cache'
import { paymentMethodLabel } from './display_names'
import { Button, Disclosure, Empty, Modal, DateInput, Field, FormError, type Feedback } from './ui'

type Session = {
  appointment: string; date: string; center: string; service: string; practitioner_name: string
  tariff: number; invoiced: number; paid: number; remaining: number; adjustments: number
  invoice: string | null; draft: string | null; invoice_center: string | null; allocation_pending: boolean
}
type Receipt = {
  name: string; date: string; mode_of_payment: string; amount: number | null; native?: boolean; center: string; reason: string
  allocations: { appointment: string; appointment_date: string; service_label: string; cents: number }[]
  posting_pending?: boolean; reversed: boolean; reversal_of: string | null; payment: string | null
}
type Position = {
  patient: string; customer: string; customer_label?:string; sessions: Session[]; due_count: number; due_total: number; pending_posting_total?: number
  receipts: Receipt[]; methods: string[]; payment_labels?: Record<string,string>; related_patients: {name: string; label: string}[]; unallocated_count: number
}
type Action = 'payment' | 'invoice' | 'payment_and_invoice'
const actions: Record<Action, string> = { payment: 'Registra pagamento', invoice: 'Crea fattura', payment_and_invoice: 'Registra pagamento e crea fattura' }

function invoiceUrl(row:Session, center:string) {
  return '/api/method/centrochange_core.finance.documents.pdf?' + new URLSearchParams({
    center:row.invoice_center || row.center || center, doctype:'Sales Invoice', name:row.invoice!
  })
}

export function PatientBilling({patient, center, canWrite, feedback, onChange}: {
  patient: string; center: string; canWrite: boolean; feedback: Feedback; onChange?: () => void
}) {
  const form = useRef<HTMLFormElement>(null)
  const [version, setVersion] = useState(0)
  const billingCacheKey = `patient-billing:${center}:${patient}`
  const initialBilling = getCached<Position>(billingCacheKey)
  const [data, setData] = useState<Position | null>(() => initialBilling && initialBilling.patient === patient ? initialBilling : null)
  const [family, setFamily] = useState<Position | null>(null)
  const [relative, setRelative] = useState('')
  const [selected, setSelected] = useState<Record<string, string>>({})
  const [mode, setMode] = useState('')
  const [reason, setReason] = useState('')
  const [date, setDate] = useState(romeToday)
  const [action, setAction] = useState<Action>('payment')
  const [pending, setPending] = useState<Receipt | null>(null)
  const [reverse, setReverse] = useState<Receipt | null>(null)
  const [error, setError] = useState('')
  const [loadError, setLoadError] = useState('')
  const [busy, setBusy] = useState(false)
  const [last, setLast] = useState<{invoice: string | null; receipts: string[]; payments: string[]}|null>(null)
  const identity = useRef({payload: '', key: ''})
  useEffect(() => {
    let current = true
    const cached = version === 0 ? getCached<Position>(billingCacheKey) : undefined
    setSelected({}); setRelative(''); setFamily(null); setError(''); setLoadError(''); setReverse(null); setPending(null)
    if (cached && cached.patient === patient) {
      setData(cached); setMode(cached.methods.length === 1 ? cached.methods[0] : '')
    } else {
      setData(null)
    }
    if (!patient || !center) return
    finance<Position>('patient_billing.position',{patient,center}).then(r => {
      if (current) {
        setData(r); setMode(r.methods.length === 1 ? r.methods[0] : ''); setLoadError('')
        setCached(billingCacheKey, r)
      }
    }).catch(e => { if (current) { setData(null); setLoadError(e.message) } })
    return () => { current = false }
  }, [patient, center, version, billingCacheKey])
  useEffect(() => { setLast(null); setReason(''); identity.current = {payload:'',key:''} }, [patient,center])
  useEffect(() => {
    let current = true
    setFamily(null); setSelected({}); setError('')
    if (!relative) return
    finance<Position>('patient_billing.position',{patient:relative,center}).then(r => {if(current)setFamily(r)})
      .catch(e => { if(current)setError(e.message) })
    return () => { current = false }
  }, [relative, center])
  if (loadError) return <FormError error={loadError}/>
  if (!data || data.patient !== patient) return <p className="panel-loading compact-loading" role="status">Caricamento della posizione paziente…</p>
  const sessions = [...data.sessions,...(family?.sessions || [])]
  const requirements = Object.keys(selected)
  const invoiceAction = action !== 'payment'
  const payAction = action !== 'invoice'
  const invalid = requirements.some(name => {
    const row=sessions.find(r => r.appointment===name)
    const value=Number(selected[name])
    return !row || row.draft || row.allocation_pending || (invoiceAction && row.invoice) ||
      (payAction && (!Number.isFinite(value) || value<0 || value>row.remaining))
  })
  const totalPaid = requirements.reduce((total,k)=>total + Math.round(100*Number(selected[k] || 0)),0)/100
  const allowed = canWrite && requirements.length>0 && !invalid && (!payAction || (!!mode && totalPaid>0))
  function key(payload: object) {
    const encoded=JSON.stringify(payload)
    if (identity.current.payload !== encoded) identity.current={payload:encoded,key:requestKey()}
    return identity.current.key
  }
  async function send() {
    if (busy || !reason.trim() || (!reverse && !pending && !allowed)) return
    setBusy(true);setError('')
    try {
      if(pending) {
        const result = await finance<{payment:string}>('patient_billing.post_receipt',
          {patient,center:pending.center,receipt:pending.name,reason},true)
        feedback('Pagamento registrato · '+result.payment)
      } else if(reverse) {
        const payload={patient,center:reverse.center,receipt:reverse.name,reason}
        await finance('operational_receipts.reverse',{...payload,request_key:key(payload)},true)
        feedback('Pagamento corretto')
      } else {
        const payload={patient,center,action,appointments:requirements.sort(),mode_of_payment:payAction?mode:null,
          posting_date:date,reason,allocations:payAction?requirements.filter(k=>Number(selected[k])>0)
             .map(k=>({appointment:k,amount:Number(selected[k])})):null}
        const result=await finance<{invoice:string|null;receipts:string[];payments:string[]}>('patient_billing.process',
          {...payload,request_key:key(payload)},true)
        setLast(result);feedback(result.invoice ? 'Fattura creata' : 'Pagamento registrato')
      }
      setReason('');setVersion(v=>v+1);onChange?.()
    } catch(e) {setError((e as Error).message)} finally {setBusy(false)}
  }
  const dueLabel = (n: number) => n + (n === 1 ? ' seduta da saldare' : ' sedute da saldare')
  const invoicedSessions = [...new Map(sessions.filter(r => r.invoice).map(r => [r.invoice, r])).values()]
  const selectedRows = sessions.filter(r => r.appointment in selected)
  const canInvoiceSelection = selectedRows.every(r => !r.invoice)
  const canPaySelection = selectedRows.some(r => r.remaining > 0)

  function prepare(row:Session, operation:Action) {
    setPending(null)
    setReverse(null)
    setError('')
    setReason('')
    setLast(null)
    setSelected({[row.appointment]:String(row.remaining)})
    setAction(operation)
    requestAnimationFrame(() => {
      form.current?.focus({preventScroll:true})
      form.current?.scrollIntoView({block:'center'})
    })
  }

  function toggleSession(row: Session, checked: boolean) {
    const next = {...selected}
    if (checked) next[row.appointment] = String(row.remaining)
    else delete next[row.appointment]
    const rows = sessions.filter(r => r.appointment in next)
    if (rows.length) {
      if (rows.every(r => r.remaining === 0)) setAction('invoice')
      else if (rows.some(r => r.invoice)) setAction('payment')
    }
    setSelected(next)
    setPending(null)
    setReverse(null)
  }

  return <section className="panel billing-workspace" aria-label="Posizione pagamenti del paziente">
    <header className="billing-overview">
      <div><h3>Pagamenti del paziente</h3>{data.customer && <p>{data.customer_label ? 'Intestatario fiscale · '+data.customer_label : 'Intestatario fiscale associato'}</p>}</div>
      <div className="billing-balance"><span>Da pagare</span><strong>{money(data.due_total)}</strong><small>{dueLabel(data.due_count)}</small></div>
    </header>
    {(!!data.pending_posting_total || data.unallocated_count>0) && <div className="billing-notice" role="status">
      <strong>Da verificare</strong>
      {!!data.pending_posting_total && <p>{money(data.pending_posting_total)} già ricevuti. Completa la registrazione nello storico pagamenti.</p>}
      {data.unallocated_count>0 && <p>{data.unallocated_count} {data.unallocated_count===1?'seduta richiede':'sedute richiedono'} una verifica dei pagamenti già attribuiti.</p>}
    </div>}
    <section className="billing-section">
      <h4>Sedute del paziente</h4>
      {canWrite && sessions.length>0 && <p className="scope-note">Scegli un’azione sotto la seduta. Per più sedute insieme, spunta le caselle.</p>}
      {canWrite && data.related_patients.length>0 && <Field label="Aggiungi sedute dello stesso intestatario"><select value={relative} onChange={e=>setRelative(e.target.value)}>
        <option value="">Solo questo paziente</option>{data.related_patients.map(r=><option key={r.name} value={r.name}>{r.label}</option>)}</select></Field>}
      {family && <p>{data.related_patients.find(r=>r.name===relative)?.label} · {dueLabel(family.due_count)} · {money(family.due_total)}</p>}
      {sessions.length ? <div className="billing-sessions" role="region" aria-label="Dettaglio delle sedute">
        {sessions.map(r=>{
          const blocked = !!r.draft || r.allocation_pending
          const paid = r.remaining <= 0
          const picked = r.appointment in selected
          return <article key={r.appointment} className={'bill-session'+(picked?' picked':'')}>
            <div className="bill-title">
              {canWrite && <input aria-label={'Seleziona '+r.appointment} type="checkbox"
                disabled={busy || blocked || (!!r.invoice && paid)} checked={picked}
                onChange={e=>toggleSession(r,e.target.checked)}/>}
              <div><strong>{displayDate(r.date)} · {r.service}</strong>
                <small>{r.practitioner_name} · {r.center}</small>
                {family?.sessions.some(s=>s.appointment===r.appointment) && <small>{data.related_patients.find(p=>p.name===relative)?.label}</small>}
              </div>
              <strong>{money(r.tariff)}</strong>
            </div>
            <div className="bill-state">
              <span className={!r.allocation_pending && paid?'settled':''}>{r.allocation_pending?'Pagamento da verificare':paid?'Saldata':r.paid?'Pagata in parte':'Da pagare'}</span>
              <span className={r.invoice?'settled':''}>{r.invoice?'Fatturata':r.draft?'Bozza '+r.draft:'Da fatturare'}</span>
              {r.paid>0 && <small>Ricevuto {money(r.paid)}</small>}
              {!paid && !r.allocation_pending && <strong>Da pagare {money(r.remaining)}</strong>}
              {r.invoice && <small>Fatturato {money(r.invoiced)}</small>}
              {r.adjustments!==0 && <small>Rettifiche {money(r.adjustments)}</small>}
            </div>
            <div className="bill-buttons">
              {r.invoice && <>
                <a className="button secondary" href={invoiceUrl(r,center)} target="_blank" rel="noreferrer">Visualizza PDF</a>
                <a className="button ghost" href={invoiceUrl(r,center)} download>Scarica PDF</a>
              </>}
              {canWrite && !blocked && !requirements.length && !reverse && !pending && <>
                {!paid && <Button disabled={busy} onClick={()=>prepare(r,'payment')}>{actions.payment}</Button>}
                {!r.invoice && <Button disabled={busy} variant={paid?'primary':'secondary'} onClick={()=>prepare(r,'invoice')}>{actions.invoice}</Button>}
                {!paid && !r.invoice && <Button disabled={busy} variant="secondary" onClick={()=>prepare(r,'payment_and_invoice')}>{actions.payment_and_invoice}</Button>}
              </>}
            </div>
          </article>
        })}
      </div> : <p className="scope-note">Nessuna seduta da pagare o fatturare.</p>}
      {canWrite && requirements.length>0 && !reverse && !pending && <form ref={form} tabIndex={-1} className="billing-action" onSubmit={e=>{e.preventDefault();void send()}}>
        <h4>{actions[action]}</h4>
        {selectedRows.map((r,index)=><div key={r.appointment}>
          <strong>{displayDate(r.date)} · {r.service} · {money(r.tariff)}</strong>
          {payAction && r.remaining>0 && <Field label={selectedRows.length===1?'Importo da incassare (€)':('Importo da incassare (€) · Seduta '+(index+1))}>
            <input type="number" step=".01" min="0" max={r.remaining} value={selected[r.appointment]} onChange={e=>setSelected({...selected,[r.appointment]:e.target.value})}/>
          </Field>}
        </div>)}
        {action==='invoice' && <p>Crei solo la fattura. I pagamenti già registrati restano validi.</p>}
        <p>{requirements.length} {requirements.length===1?'seduta selezionata':'sedute selezionate'}{payAction&&' · Da incassare '+money(totalPaid)}</p>
        <div className="form-grid"><Field label="Operazione"><select value={action} onChange={e=>setAction(e.target.value as Action)}>{Object.entries(actions).map(([v,label])=><option key={v} value={v} disabled={(v!=='payment'&&!canInvoiceSelection)||(v!=='invoice'&&!canPaySelection)}>{label}</option>)}</select></Field>
          <Field label="Data documento"><DateInput value={date} onChange={setDate} required/></Field>
          {payAction && <Field label="Metodo di pagamento"><select required value={mode} onChange={e=>setMode(e.target.value)}><option value="">Seleziona un metodo</option>{data.methods.map(m=><option key={m} value={m}>{paymentMethodLabel(m, data.payment_labels)}</option>)}</select></Field>}
        </div>
        <Field label="Causale" required><input required value={reason} maxLength={2000} onChange={e=>setReason(e.target.value)}/></Field>
        <div className="form-actions"><Button type="submit" disabled={busy || !reason.trim() || !allowed}>{actions[action]}</Button>
          <Button type="button" variant="secondary" disabled={busy} onClick={()=>{setSelected({});setReason('');setError('')}}>Annulla</Button></div>
      </form>}
    </section>
    <section className="billing-section"><h4>Storico pagamenti</h4>
      {data.receipts.length===0 && <p className="scope-note">Nessun pagamento registrato.</p>}
      {data.receipts.map(r=><Disclosure className="billing-receipt" key={r.name} summary={<>
        <span>{displayDate(r.date)} · {paymentMethodLabel(r.mode_of_payment, data.payment_labels)}</span>
        <strong>{r.amount===null ? 'Importo cumulativo in fattura' : money(r.amount)}</strong>
        {r.posting_pending && <span>Registrazione da completare</span>}{r.reversed ? <span>Stornato</span> : r.reversal_of && <span>Rettifica</span>}</>}>
        <p>{r.reason} · {r.center}{r.payment && ' · '+r.payment}</p>
        {r.allocations.length>0 && <ul>{r.allocations.map(a=><li key={a.appointment}>{displayDate(a.appointment_date)} · {a.service_label} · {money(a.cents/100)}</li>)}</ul>}
        {canWrite && <div className="form-actions">{r.posting_pending&&<Button variant="secondary" onClick={()=>{setPending(r);setReverse(null);setReason('')}}>Completa registrazione pagamento</Button>}
          {!r.native&&!r.reversed&&!r.reversal_of&&<Button variant="secondary" onClick={()=>{setPending(null);setReverse(r);setReason('')}}>Correggi pagamento</Button>}</div>}
      </Disclosure>)}
      {canWrite && (reverse || pending) && <form className="billing-action" onSubmit={e=>{e.preventDefault();void send()}}>
        <h4>{pending ? 'Registrazione' : 'Rettifica'} del pagamento</h4>
        <p>{displayDate((pending || reverse)!.date)} · {money((pending || reverse)!.amount)}</p>
        <Field label="Causale" required><input required value={reason} maxLength={2000} onChange={e=>setReason(e.target.value)}/></Field>
        <div className="form-actions"><Button type="submit" disabled={busy || !reason.trim()}>{pending?'Conferma registrazione':'Conferma rettifica'}</Button>
          <Button type="button" variant="secondary" onClick={()=>{setReverse(null);setPending(null)}}>Annulla</Button></div>
      </form>}
    </section>
    <section className="billing-section"><h4>Fatture emesse</h4>
      {invoicedSessions.length ? <ul className="billing-invoices">{invoicedSessions.map(r=><li key={r.invoice}>
        <a href={invoiceUrl(r,center)} target="_blank" rel="noreferrer">PDF fattura {r.invoice}</a></li>)}</ul> : <p className="scope-note">Nessuna fattura emessa per queste sedute.</p>}
    </section>
    {error && <FormError error={error}/>}
    {last && <p role="status" className="billing-confirmation">Operazione completata{last.invoice && ' · Fattura '+last.invoice}{last.payments.length>0 && ' · Pagamento '+last.payments.join(', ')}</p>}
  </section>
}


type PaymentSettings = {
  company: string; methods: {name:string; type:string; account:string|null; label:string; custom_label?:string; default_label?:string; needs_label?:boolean}[]
  accounts: {name:string; account_name:string; account_type:string}[]
}
export function PaymentConfiguration({feedback}: {feedback:Feedback; center?:string; boot?:unknown}) {
  const [data,setData]=useState<PaymentSettings|null>(null)
  const [error,setError]=useState('')
  const [method,setMethod]=useState('')
  const [open,setOpen]=useState(false)
  const [newName,setNewName]=useState('')
  const [displayLabel,setDisplayLabel]=useState('')
  const [account,setAccount]=useState('')
  const [reason,setReason]=useState('')
  const [busy,setBusy]=useState(false)
  const [version,setVersion]=useState(0)
  const retry=useRef({key:'',payload:''})
  useEffect(()=>{
    let active=true
    finance<PaymentSettings>('patient_billing.payment_configuration').then(r=>{if(active)setData(r)})
      .catch(e=>{if(active)setError(e.message)})
    return ()=>{active=false}
  },[version])
  async function save() {
    if(!data || busy) return
    const name=method==='__new__'?newName.trim():method
    const original=data.methods.find(m=>m.name===name)
    const payload={name,account,reason,expected_account:original?.account || '',display_label:displayLabel.trim(),expected_label:original?.custom_label || ''}
    const serialized=JSON.stringify(payload)
    if(retry.current.payload!==serialized)retry.current={key:requestKey(),payload:serialized}
    setBusy(true);setError('')
    try {
      await finance('patient_billing.configure_payment_mode',{...payload,request_key:retry.current.key},true)
      feedback('Metodo di pagamento aggiornato.');setOpen(false);setVersion(v=>v+1);setMethod('');setReason('');setAccount('');setNewName('')
    } catch(e) {setError((e as Error).message)} finally {setBusy(false)}
  }
  const selected = data?.methods.find(m=>m.name===method)
  const accounts = (data?.accounts || []).filter(a=>!selected || !['Cash','Bank'].includes(selected.type) || a.account_type===selected.type)
  const openForm = (name:string) => {
    const entry=data?.methods.find(m=>m.name===name)
    setDisplayLabel(entry?.custom_label || '');setMethod(name); setAccount(entry?.account || '');setNewName('');setReason('');setError('');setOpen(true)
  }
  return <section className="panel finance-panel finance-settings"><div className="section-head"><h2>Metodi di pagamento</h2>
    <Button variant="secondary" onClick={()=>openForm('')} disabled={!data}>Configura metodo</Button></div>
    <p className="scope-note">Scegli come accettare i pagamenti e dove registrare gli incassi.</p>
    <FormError error={open?'':error}/>{!data && !error && <p role="status">Caricamento metodi…</p>}
    {data && (data.methods.some(m=>m.account) ? <ul className="finance-catalog">{data.methods.filter(m=>m.account).map(m=><li key={m.name}>
      <span>{m.label || paymentMethodLabel(m.name)}{m.needs_label && <small className="finance-line">Nome da distinguere</small>}</span><Button variant="ghost" onClick={()=>openForm(m.name)} aria-label={'Modifica '+m.label}>Modifica</Button></li>)}</ul> : <Empty title="Nessun metodo configurato" detail="Configura un metodo per registrare incassi e pagamenti."/>)}
    {open && data && <Modal title="Configura metodo di pagamento" onClose={()=>setOpen(false)}><form className="stack" onSubmit={e=>{e.preventDefault();void save()}}>
      <Field label="Metodo" required><select required value={method} onChange={e=>openForm(e.target.value)}><option value="">Seleziona metodo</option>{data.methods.map(m=><option key={m.name} value={m.name}>{m.label || paymentMethodLabel(m.name)}{m.needs_label ? ' · '+(data.accounts.find(a=>a.name===m.account)?.account_name || '') : ''}</option>)}<option value="__new__">Altro metodo…</option></select></Field>
      {method==='__new__' && <Field label="Nome del nuovo metodo" required><input required maxLength={100} value={newName} onChange={e=>setNewName(e.target.value)}/></Field>}
      {method && method!=='__new__' && <Field label="Nome mostrato agli operatori"><input maxLength={100} value={displayLabel} placeholder={selected?.default_label || selected?.label} onChange={e=>setDisplayLabel(e.target.value)}/></Field>}
      {selected?.needs_label && <p className="scope-note">Più metodi usano questo nome. Assegna un nome distinto per renderli riconoscibili durante l’incasso.</p>}
      <Field label="Conto di destinazione" required><select required value={account} onChange={e=>setAccount(e.target.value)}><option value="">Seleziona conto</option>{accounts.map(a=><option key={a.name} value={a.name}>{a.account_name==='Cash'?'Cassa':a.account_name==='Bank'?'Banca':a.account_name}</option>)}</select></Field>
      {method && !accounts.length && <p role="status">Manca un conto compatibile. Chiedi alla gestione di configurare il conto di destinazione.</p>}
      <Field label="Motivazione" required><input required maxLength={2000} value={reason} onChange={e=>setReason(e.target.value)}/></Field>
      <FormError error={error}/><Button type="submit" disabled={busy || !account || !method || !reason.trim() || (method==='__new__' && !newName.trim())}>Salva associazione</Button>
    </form></Modal>}
  </section>
}
