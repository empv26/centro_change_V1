import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { money, romeToday, displayDate } from './api'
import { Button, DateInput, Field, FormError , Metric } from './ui'

export type Period = {start:string; end:string}
export type Summary = {count:number; matches:number; printable:number; total:number; due:number; settled:number}

export function monthPeriod(iso=romeToday(), step=0):Period {
  const [year, month] = iso.split('-').map(Number)
  const date = (day:number) => new Date(Date.UTC(year, month-1+step, day)).toISOString().slice(0,10)
  return {start:date(1), end:new Date(Date.UTC(year, month+step, 0)).toISOString().slice(0,10)}
}
const months = Array.from({length:12},(_,i)=>new Date(2026,i,1).toLocaleString('it-IT',{month:'long'}))

export function PeriodPicker({period,change}:{period:Period; change:(value:Period)=>void}) {
  const {start,end}=period
  const [custom,setCustom]=useState(false)
  const [from,setFrom]=useState(start), [to,setTo]=useState(end)
  const [year,month]=start.split('-').map(Number)
  const now=Number(romeToday().slice(0,4))
  const years=Array.from(new Set([year,...Array.from({length:21},(_,i)=>now+5-i)])).sort((a,b)=>b-a)
  const full=monthPeriod(start)
  const range=full.start!==start || full.end!==end
  const invalid=!from || !to || from>to || Date.parse(to)-Date.parse(from)>366*86400000
  return <div className="register-period">
    {!custom && <>
      {range ? <><strong>{displayDate(start)} – {displayDate(end)}</strong>
        <Button variant="secondary" onClick={()=>change(full)}>Mostra mese intero</Button></> :
        <div className="register-month">
          <button type="button" aria-label="Mese precedente" onClick={()=>change(monthPeriod(start,-1))}><ChevronLeft size={19}/></button>
          <select aria-label="Mese" value={month} onChange={e=>change(monthPeriod(year+'-'+e.target.value))}>
            {months.map((label,i)=><option key={label} value={i+1}>{label[0].toUpperCase()+label.slice(1)}</option>)}
          </select>
          <select aria-label="Anno" value={year} onChange={e=>change(monthPeriod(e.target.value+'-'+month))}>
            {years.map(y=><option key={y}>{y}</option>)}
          </select>
          <button type="button" aria-label="Mese successivo" onClick={()=>change(monthPeriod(start,1))}><ChevronRight size={19}/></button>
        </div>}
      <Button variant="ghost" onClick={()=>change(monthPeriod())}>Questo mese</Button>
      <Button variant="ghost" onClick={()=>change({start:romeToday().slice(0,4)+"-01-01",end:romeToday()})}>Da inizio anno</Button>
      <Button variant="secondary" onClick={()=>{setFrom(start);setTo(end);setCustom(true)}}>Scegli date</Button>
    </>}
    {custom && <form onSubmit={e=>{e.preventDefault();if(!invalid){change({start:from,end:to});setCustom(false)}}}>
      <Field label="Dal"><DateInput required value={from} onChange={setFrom}/></Field>
      <Field label="Al"><DateInput required value={to} onChange={setTo}/></Field>
      <Button type="submit" disabled={invalid}>Applica</Button>
      <Button variant="ghost" onClick={()=>setCustom(false)}>Annulla</Button>
      {invalid && <FormError error="Controlla le date. Puoi selezionare al massimo un anno."/>}
    </form>}
  </div>
}

export function invoiceMoney(value:unknown, currency:unknown) {
  if (value==null) return '—'
  if (currency && !/^[A-Z]{3}$/.test(String(currency))) return 'Da verificare'
  return money(value, String(currency || 'EUR'))
}

const labels:Record<string,string>={paid:'Saldata',partial:'Parziale',open:'Da incassare',
  draft:'Bozza',cancelled:'Annullata',credit:'Nota di credito',review:'Da verificare'}
export function BalanceState({state,incoming=false}:{state:unknown;incoming?:boolean}) {
  const label=String(state || 'review')
  return <span className={'register-state state-'+label}>{incoming && label==='open'?'Da pagare':labels[label]}</span>
}
export function PaymentFilter({value,change,incoming=false}:{value:string;change:(v:string)=>void;incoming?:boolean}) {
  return <Field label="Stato"><select value={value} onChange={e=>change(e.target.value)}>
    <option value="all">Tutti gli stati</option>
    <option value="due">{incoming?'Da pagare':'Da incassare'} anche in parte</option>
    <option value="open">{incoming?'Da pagare per intero':'Da incassare per intero'}</option>
    <option value="partial">Parziali</option><option value="paid">Saldate</option>
    <option value="review">Da verificare</option><option value="draft">Bozze</option>
    <option value="credit">Note di credito</option><option value="cancelled">Annullate</option>
  </select></Field>
}

export function RegisterSummary({data,incoming=false,params}:{data:Summary; incoming?:boolean; params:Record<string,string>}) {
  const url='/api/method/centrochange_core.finance.'+(incoming?'incoming.workspace':'reporting.records')+'?'+new URLSearchParams(params)
  return <>
    <div className="metrics-grid finance-metrics register-summary" role="status">
      <Metric label="Fatture confermate" value={data.count} tone="neutral" />
      <Metric label="Totale fatture" value={money(data.total)} tone="primary" />
      <Metric label="Già saldato" value={money(data.settled)} tone="positive" />
      <Metric label={incoming?'Ancora da pagare':'Ancora da incassare'} value={money(data.due)} tone={incoming ? 'danger' : 'warning'} />
    </div>
    <div className="register-downloads">
      <span>{data.matches===1?'1 documento':data.matches+' documenti'}</span>
      {!!data.matches && <a className="button secondary" href={url+'&download=xlsx'} download>Scarica Excel</a>}
      {!incoming && data.printable>0 && (data.printable<=150 ?
        <a className="button secondary" href={url+'&download=pdf'} download>Scarica PDF ({data.printable})</a> :
        <small>Restringi la selezione a 150 documenti confermati per il PDF.</small>)}
    </div>
    {data.matches!==data.count && <small>I totali includono solo le fatture confermate in euro. Controlla separatamente gli altri documenti.</small>}
  </>
}
