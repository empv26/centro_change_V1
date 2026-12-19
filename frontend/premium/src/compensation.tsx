import { useCurrentSuppliers } from './supplier_intake'
import { useEffect, useRef, useState } from 'react'
import { type Boot, type FinanceBoot, displayDate, finance, money, requestKey, romeToday } from './api'
import { Button, DateInput, Empty, Field, FormError, Metric, Modal, SearchableSelect, type Feedback, useAction } from './ui'
import { demoText } from './demo_labels'

type Session = { appointment:string; date:string; center:string; service:string; paid:boolean; theoretical:number|null; suggested:number; authorized:number; deferred:number|null; remaining:number|null; adjustment:number; allocation_pending?:boolean; historical_billed?:number|null; carryover:boolean }
type Rule = { center?:string; name:string; service_item?:string; service_label?:string; valid_from:string; valid_to?:string; basis:string; value:number; periodicity?:string; unpaid_policy?:string; use_threshold:number; suggestion_threshold:number }
type Statement = { center?:string; name:string; date:string; total:number; action:string; published:boolean; purchase_invoice?:string; invoice_number?:string; invoice_status?:string; difference:number|null; invoice_total:number; invoice_outstanding:number; difference_accepted:boolean; paid:number; file_available:boolean; payments:{name:string;date:string;amount:number}[]; lines:{appointment:string;date:string;service_item:string;service_label?:string;amount:number;adjustment:number}[] }
type HistoricalInvoice = {name:string; number:string; date:string; billed:number; paid:number; outstanding:number; allocation_pending:boolean}
type Summary = { existing_supplier_only?:boolean; can_map_supplier?:boolean;  historical_invoices?:HistoricalInvoice[]; sessions:Session[]; statements:Statement[]; rules:Rule[]; totals:Record<string,number>; can_write:boolean; supplier?:string; invoice_options:{center?:string;name:string;bill_no:string;net_total:number}[] }
type Props = {companyView?:boolean; center:string; practitioner?:string; readOnlyPersonal?:boolean; feedback:Feedback; boot?:Boot|FinanceBoot|null}
const periods: Record<string,string> = {Monthly:'Mensile', Weekly:'Settimanale', Quarterly:'Trimestrale', 'On Demand':'Su richiesta'}
type Selection = Record<string,{amount:string;adjustment:string}>

function Conditions({companyView,center,practitioner,boot,feedback,done}: Props & {practitioner:string;done:()=>void}) {
  const [service,setService]=useState('')
  const [from,setFrom]=useState(romeToday())
  const [through,setThrough]=useState('')
  const [value,setValue]=useState('')
  const [basis,setBasis]=useState('Fixed Amount')
  const [unpaid,setUnpaid]=useState('Include Unpaid')
  const [period,setPeriod]=useState('Monthly')
  const [limit,setLimit]=useState('')
  const [reason,setReason]=useState('')
  const key=useRef(requestKey())
  const {busy,error,run}=useAction(feedback,done)
  const items=boot && 'items' in boot ? boot.items.map(i=>({value:String(i.name),label:demoText(i.item_name || i.name)})) :
    boot && 'services' in boot ? boot.services.filter(i=>i.cc_service_item).map(i=>({value:i.cc_service_item!,label:demoText(i.cc_service_label || i.name)})) : []
  return <Modal title="Nuova percentuale o importo" onClose={done}>
    <form className="form-grid" onSubmit={e=>{e.preventDefault();if(from && through && through<from)return;void run(()=>finance('professional_economics.configure_rule',{
      center,company_view:companyView?1:0,practitioner,service_item:service || null,valid_from:from,valid_to:through || null,value,currency:'EUR',basis,
      unpaid_policy:unpaid,periodicity:period,suggestion_threshold:unpaid==='Include Unpaid' && limit || null,request_key:key.current,reason},true),'Condizione economica registrata.')}}>
      <Field label="Servizio"><select value={service} onChange={e=>setService(e.target.value)}><option value="">Tutti i servizi</option>
        {items.map(i=><option key={i.value} value={i.value}>{i.label}</option>)}</select></Field>
      <Field label="Calcolo"><select value={basis} onChange={e=>setBasis(e.target.value)}><option value="Fixed Amount">Importo per seduta</option><option value="Percentage">Percentuale sul prezzo della seduta</option></select></Field>
      <Field label={basis==='Percentage'?'Percentuale':'Importo per seduta (€)'} required><input type="number" step=".01" min="0" max={basis==='Percentage'?100:undefined} value={value} onChange={e=>setValue(e.target.value)} required/></Field>
      <Field label="Valido dal" required><DateInput value={from} onChange={setFrom} required/></Field>
      <Field label="Valida fino al"><DateInput min={from} value={through} onChange={setThrough}/></Field>
      <Field label="Sedute da includere"><select value={unpaid} onChange={e=>setUnpaid(e.target.value)}><option value="Paid Only">Solo sedute incassate</option><option value="Include Unpaid">Anche sedute non incassate</option></select></Field>
      {unpaid==='Include Unpaid'&&<Field label="Soglia suggerita di sedute non incassate per paziente"><input type="number" min="0" step="1" value={limit} onChange={e=>setLimit(e.target.value)}/></Field>}
      <Field label="Periodicità"><select value={period} onChange={e=>setPeriod(e.target.value)}>{Object.entries(periods).map(([v,l])=><option value={v} key={v}>{l}</option>)}</select></Field>
      <Field label="Motivazione" required><input value={reason} onChange={e=>setReason(e.target.value)} required/></Field>
      <FormError error={from && through && through<from?'La data finale deve seguire la decorrenza.':error}/><Button disabled={busy || Boolean(from && through && through<from)}>Salva compenso</Button>
    </form>
  </Modal>
}

function Decision({companyView,center,practitioner,rows,selected,action,feedback,done}: {companyView?:boolean;center:string;practitioner:string;rows:Session[];selected:string[];action:'Authorize'|'Defer';feedback:Feedback;done:()=>void}){
  const [values,setValues]=useState<Selection>(()=>Object.fromEntries(selected.map(id=>[id,{amount:String(rows.find(r=>r.appointment===id)?.remaining ?? ''),adjustment:'0'}])))
  const [reason,setReason]=useState('')
  const {busy,error,run}=useAction(feedback,done)
  const key=useRef(requestKey())
  const authorize=action==='Authorize'
  return <Modal title={authorize?'Autorizza compensi':'Rinvia compensi'} onClose={done}>
    <form className="form-grid" onSubmit={e=>{e.preventDefault();void run(()=>finance('compensation.decide',{
      center,company_view:companyView?1:0,practitioner,action,reason,request_key:key.current,lines:selected.map(id=>({appointment:id,amount:values[id].amount,adjustment:values[id].adjustment || '0'}))
    },true),authorize?'Prospetto autorizzato.':'Compensi rinviati.')}}>
      {selected.map(id=>{const r=rows.find(row=>row.appointment===id)!;return <fieldset key={id}><legend>{displayDate(r.date)} · {demoText(r.service)}</legend>
        <Field label="Importo (€)" required><input required type="number" step=".01" min="0" value={values[id].amount} onChange={e=>setValues({...values,[id]:{...values[id],amount:e.target.value}})}/></Field>
        {authorize&&<Field label="Rettifica del compenso (€)"><input type="number" step=".01" value={values[id].adjustment} onChange={e=>setValues({...values,[id]:{...values[id],adjustment:e.target.value}})}/></Field>}
      </fieldset>})}
      <Field label="Motivazione della decisione" required><textarea required value={reason} onChange={e=>setReason(e.target.value)} /></Field>
      <FormError error={error}/><Button disabled={busy}>{authorize?'Conferma autorizzazione':'Conferma rinvio'}</Button>
    </form>
  </Modal>
}

function StatementDetails({entry,options,canWrite,feedback,done}:{entry:Statement;options:Summary['invoice_options'];canWrite:boolean;feedback:Feedback;done:()=>void}){
  const [choice,setChoice]=useState(entry.purchase_invoice || '')
  const [reason,setReason]=useState('')
  const [ack,setAck]=useState(false)
  const {busy,error,run}=useAction(feedback,done)
  const difference=options.find(i=>i.name===choice)
  return <Modal title="Prospetto compensi" onClose={done}>
    <p>{displayDate(entry.date)} · {money(entry.total)} · {entry.published?'Pubblicato nell’area personale':entry.action==='Authorize'?'Autorizzato':'Rinviato'}</p>
    <div className="table-scroll"><table><thead><tr><th>Seduta</th><th>Servizio</th><th>Compenso</th><th>Rettifica</th></tr></thead>
      <tbody>{entry.lines.map(l=><tr key={l.appointment}><td>{displayDate(l.date)}</td><td>{demoText(l.service_label || 'Seduta')}</td><td>{money(l.amount)}</td><td>{money(l.adjustment)}</td></tr>)}</tbody></table></div>
    {entry.purchase_invoice&&<section><h3>Fattura ricevuta {demoText(entry.invoice_number || entry.purchase_invoice)}</h3>
      <p>Totale {money(entry.invoice_total)} · Residuo {money(entry.invoice_outstanding)} · Pagato {money(entry.paid)}</p>
      {Number(entry.difference)!==0&&<p>Differenza sul netto {money(entry.difference)} {entry.difference_accepted?'· verificata':''}</p>}
      {entry.payments.map(p=><p key={p.name}>{displayDate(p.date)} · {money(p.amount)} · {demoText(p.name)}</p>)}
      {entry.file_available&&<a href={'/api/method/centrochange_core.finance.compensation.original?statement='+encodeURIComponent(entry.name)}>Scarica documento originale</a>}
    </section>}
    {canWrite&&entry.action==='Authorize'&&<div className="form-grid">
      {!entry.published&&<Button disabled={busy} onClick={()=>void run(()=>finance('compensation.publish',{statement:entry.name,reason:'Pubblicazione riservata al professionista'},true),'Prospetto pubblicato nell’area personale.')}>Pubblica per il professionista</Button>}
      {entry.published&&options.length>0&&<>
        <SearchableSelect label="Fattura ricevuta in bozza" options={options.map(i=>({value:i.name,label:demoText(i.bill_no || i.name)+' · '+money(i.net_total)}))} value={choice} onChange={v=>{setChoice(v);setAck(false)}}/>
        {difference&&Number(difference.net_total)!==Number(entry.total)&&<label><input type="checkbox" checked={ack} onChange={e=>setAck(e.target.checked)}/> Accetto la differenza di {money(Number(difference.net_total)-Number(entry.total))}</label>}
        <Field label="Motivazione del confronto"><input value={reason} onChange={e=>setReason(e.target.value)}/></Field>
        <Button disabled={busy || !choice || !reason.trim()} onClick={()=>void run(()=>finance('compensation.match_invoice',{statement:entry.name,purchase_invoice:choice,reason,accept_difference:ack?1:0},true),'Confronto registrato.')}>Confronta fattura</Button>
      </>}
      <FormError error={error}/>
    </div>}
  </Modal>
}

export function CompensationPanel({companyView,center,practitioner,readOnlyPersonal=false,feedback,boot}:Props){
  const [selectedPro,setSelectedPro]=useState('')
  const [from,setFrom]=useState('')
  const [through,setThrough]=useState('')
  const [carryover,setCarryover]=useState(true)
  const [data,setData]=useState<Summary|null>(null)
  const [error,setError]=useState('')
  const [keys,setKeys]=useState<string[]>([])
  const [action,setAction]=useState<'Authorize'|'Defer'|null>(null)
  const [ruleForm,setRuleForm]=useState(false)
  const [opened,setOpened]=useState<Statement|null>(null)
  const [version,setVersion]=useState(0)
  const id=practitioner || selectedPro
  const canWrite=!!data?.can_write && !readOnlyPersonal
  const refresh=()=>{setRuleForm(false);setAction(null);setOpened(null);setKeys([]);setVersion(v=>v+1)}
  useEffect(()=>{
    let active=true
    setData(null);setError('');setOpened(null);setAction(null);setKeys([])
    if(from && through && through<from){setError('La data finale deve seguire la data iniziale.');return}
    if(center&&(id||readOnlyPersonal))finance<Summary>('compensation.summary',{center,company_view:companyView?1:0,practitioner:readOnlyPersonal?'':id,start:from,end:through,include_carryover:carryover?1:0})
      .then(result=>{if(active)setData(result)}).catch(e=>{if(active)setError(e instanceof Error?e.message:'Caricamento non riuscito.')})
    return ()=>{active=false}
  },[center,companyView,id,readOnlyPersonal,from,through,carryover,version])
  const choices=(boot?.practitioners || []).map(p=>({value:p.name,label:demoText(p.practitioner_name || p.name)}))
  return <section className="panel panel-body finance-panel" aria-label="Compensi professionisti">
    <div className="panel-heading">{readOnlyPersonal ? <h1>I miei compensi</h1> : <h2>Calcolo dei compensi</h2>}</div>
    <div className="form-grid">
      {!practitioner&&!readOnlyPersonal&&<SearchableSelect label="Professionista" options={choices} value={id} onChange={setSelectedPro}/>}
      <Field label="Dal"><DateInput value={from} onChange={setFrom}/></Field>
      <Field label="Al"><DateInput min={from} value={through} onChange={setThrough}/></Field>
      {from&&<label><input type="checkbox" checked={carryover} onChange={e=>setCarryover(e.target.checked)}/> Includi residui dei periodi precedenti</label>}
    </div>
    <FormError error={error}/>
    {data&&<>
      <div className="metrics-grid">{([['theoretical','Compenso calcolato'],['suggested','Suggerito'],['deferred','Rinviato'],['authorized','Autorizzato'],['billed','Fatturato'],['paid','Pagato']] as const).map(([k,label])=><Metric key={k} label={label} value={money(data.totals[k])}/>)}</div>
      <p>{data.totals.performed} {data.totals.performed===1?'seduta effettuata':'sedute effettuate'} · {data.totals.paid_sessions} {data.totals.paid_sessions===1?'incassata':'incassate'} · {data.totals.unpaid_sessions} {data.totals.unpaid_sessions===1?'non incassata':'non incassate'}{data.totals.undetermined>0&&' · '+data.totals.undetermined+' con compenso da configurare'}</p>
      <h3>Sedute</h3>
      {data.sessions.length>0?<div className="table-scroll"><table><thead><tr>{canWrite&&<th><input aria-label="Seleziona tutte le sedute disponibili" type="checkbox" checked={keys.length>0&&keys.length===data.sessions.filter(s=>Number(s.remaining)>0).length} onChange={e=>setKeys(e.target.checked?data.sessions.filter(s=>Number(s.remaining)>0).map(s=>s.appointment):[])}/></th>}<th>Data</th><th>Servizio</th><th>Incasso</th><th>Calcolato</th><th>Autorizzato</th><th>Disponibile</th></tr></thead>
        <tbody>{data.sessions.map(r=><tr key={r.appointment}>{canWrite&&<td><input aria-label={'Seleziona seduta '+r.appointment} type="checkbox" checked={keys.includes(r.appointment)} disabled={!(Number(r.remaining)>0)} onChange={e=>setKeys(e.target.checked?[...keys,r.appointment]:keys.filter(k=>k!==r.appointment))}/></td>}
          <td>{displayDate(r.date)}{r.carryover?' · Riporto':''}</td><td>{demoText(r.service)}</td><td>{r.paid?'Incassata':'Da incassare'}</td><td>{money(r.theoretical)}</td><td>{money(r.authorized)}</td><td>{r.allocation_pending?'Fattura storica da verificare':r.remaining===null?'Da determinare':money(r.remaining)}{Number(r.historical_billed)>0&&<small> · Già fatturato {money(r.historical_billed)}</small>}</td></tr>)}</tbody></table></div>:<Empty title="Nessuna seduta nel periodo"/>}
      {canWrite&&<div className="form-actions"><Button disabled={!keys.length} onClick={()=>setAction('Authorize')}>Autorizza selezione</Button> <Button variant="secondary" disabled={!keys.length} onClick={()=>setAction('Defer')}>Rinvia selezione</Button></div>}
      <h3>Prospetti e fatture</h3>
      {data.statements.length?<div className="table-scroll"><table><thead><tr><th>Data</th><th>Decisione</th><th>Importo</th><th>Prospetto</th></tr></thead><tbody>
        {data.statements.map(s=><tr key={s.name}><td>{displayDate(s.date)}{companyView && s.center && boot && boot.centers.length>1 && <small> · {boot.centers.find(c=>c.name===s.center)?.branch || s.center}</small>}</td><td>{s.action==='Authorize'?'Autorizzato':'Rinviato'}</td><td>{money(s.total)}</td><td><Button variant="secondary" onClick={()=>setOpened(s)}>Apri prospetto</Button></td></tr>)}
      </tbody></table></div>:<Empty title="Nessun prospetto nel periodo"/>}
      {!!data.historical_invoices?.length&&<section><h3>Fatture professionali storiche</h3>
        <div className="table-scroll"><table><thead><tr><th>Fattura</th><th>Data</th><th>Fatturato netto</th><th>Pagato</th><th>Residuo</th></tr></thead>
          <tbody>{data.historical_invoices.map(i=><tr key={i.name}><td>{demoText(i.number || i.name)}{i.allocation_pending&&<small> · Attribuzione alle sedute da verificare</small>}</td>
            <td>{displayDate(i.date)}</td><td>{money(i.billed)}</td><td>{money(i.paid)}</td><td>{money(i.outstanding)}</td></tr>)}</tbody></table></div></section>}
      <h3>Percentuali e compensi</h3>
      {data.rules.map(r=><p key={r.name}>{companyView && r.center && boot && boot.centers.length>1 ? (boot.centers.find(c=>c.name===r.center)?.branch || r.center)+' · ':''}{r.service_item?demoText(r.service_label || 'Servizio non disponibile'):'Tutti i servizi'} · {r.basis==='Percentage'?r.value+'%':money(r.value)} · dal {displayDate(r.valid_from)}{r.valid_to?' al '+displayDate(r.valid_to):''} · {periods[r.periodicity || 'Monthly']} · {r.unpaid_policy==='Include Unpaid'?'Anche sedute non incassate':'Solo sedute incassate'}{r.use_threshold?' · Soglia suggerita '+r.suggestion_threshold:''}</p>)}
      {canWrite&&<><Button variant="secondary" onClick={()=>setRuleForm(true)}>Modifica compenso</Button>
        {!data.supplier && data.can_map_supplier!==false &&
          <SupplierMapping key={center+':'+id} center={center} practitioner={id} existingOnly={!!data.existing_supplier_only} feedback={feedback} done={refresh}/>}</>}
      {ruleForm&&<Conditions companyView={companyView} center={center} practitioner={id} boot={boot} feedback={feedback} done={refresh}/>}
      {action&&<Decision companyView={companyView} center={center} practitioner={id} rows={data.sessions} selected={keys} feedback={feedback} action={action} done={refresh}/>}
      {opened&&<StatementDetails entry={opened} options={data.invoice_options.filter(o=>!o.center||o.center===opened.center)} canWrite={canWrite} feedback={feedback} done={refresh}/>}
    </>}
  </section>
}


function SupplierMapping({center,practitioner,existingOnly,feedback,done}:Props & {practitioner:string;existingOnly:boolean;done:()=>void}) {
  const {rows,error}=useCurrentSuppliers(existingOnly?center:'')
  const [supplier,setSupplier]=useState('')
  const {busy,error:saveError,run}=useAction(feedback,done)
  const options=(rows||[]).filter(row=>!row.is_practitioner).map(row=>({
    value:String(row.name),label:[row.supplier_name,row.tax_id,row.name].filter(Boolean).join(' · ')
  }))
  return <div className="finance-setup-note"><h4>Fatture del professionista</h4>
    {existingOnly ? <SearchableSelect label="Fornitore verificato" value={supplier} onChange={setSupplier} options={options}/> :
      <p>Attiva la scheda amministrativa per associare le fatture ricevute ai compensi di questo professionista.</p>}
    <FormError error={error||saveError}/>
    <Button variant="secondary" disabled={busy || (existingOnly && !supplier)}
      onClick={()=>void run(()=>finance('bridge.map_practitioner',{center,practitioner,...(supplier?{supplier}:{}),
        reason:'Associazione del fornitore per i compensi'},true),'Scheda amministrativa attivata.')}>
      {existingOnly?'Collega fornitore':'Attiva scheda per le fatture'}
    </Button>
  </div>
}
