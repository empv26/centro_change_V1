import { useState } from 'react'
import { romeToday } from './api'
import { DateInput, Field } from './ui'

const reports = [
  ['sales', 'Fatture emesse'],
  ['purchases', 'Fatture ricevute'],
  ['payments', 'Incassi e pagamenti'],
  ['receivables', 'Fatture da incassare'],
] as const

export function FinanceExports({center}: {center:string}) {
  const today = romeToday()
  const [start, setStart] = useState(today.slice(0,7) + '-01')
  const [end, setEnd] = useState(today)
  const valid = start && end && start <= end
  return <section className="panel panel-body finance-panel">
    <h2>File per il commercialista</h2>
    <p className="scope-note">Scarica i documenti confermati nel periodo per tutte le sedi autorizzate. Gli importi da incassare sono aggiornati a oggi.</p>
    <div className="finance-filters">
      <Field label="Dal"><DateInput value={start} onChange={setStart}/></Field>
      <Field label="Al"><DateInput value={end} onChange={setEnd}/></Field>
    </div>
    {valid ? <div className="button-group">{reports.map(([id,label]) => {
      const params = new URLSearchParams({center,start,end,register:id,company_view:'1'})
      return <a className="button secondary" key={id} href={'/api/method/centrochange_core.finance.exports.accounting?'+params}>{label} · CSV</a>
    })}</div> : <p role="alert">Verifica le date del periodo.</p>}
  </section>
}
