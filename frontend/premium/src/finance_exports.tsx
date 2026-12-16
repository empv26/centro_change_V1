import { useState } from 'react'
import { romeToday } from './api'
import { DateInput, Field } from './ui'

const reports = [
  ['sales', 'Fatture emesse'],
  ['purchases', 'Fatture ricevute'],
  ['payments', 'Incassi e pagamenti'],
  ['receivables', 'Crediti aperti'],
  ['general_ledger', 'Libro giornale'],
  ['trial_balance', 'Bilancio di verifica'],
] as const

export function FinanceExports({center}: {center:string}) {
  const today = romeToday()
  const [start, setStart] = useState(today.slice(0,7) + '-01')
  const [end, setEnd] = useState(today)
  const valid = start && end && start <= end
  return <section className="panel panel-body finance-panel">
    <h2>Esportazioni contabili</h2>
    <p className="scope-note">I registri includono i documenti confermati della sede attiva per data di registrazione.
      I crediti mostrano il residuo attuale. Libro giornale e bilancio usano il centro di costo della sede.</p>
    <div className="finance-filters">
      <Field label="Dal"><DateInput value={start} onChange={setStart}/></Field>
      <Field label="Al"><DateInput value={end} onChange={setEnd}/></Field>
    </div>
    {valid ? <div className="button-group">{reports.map(([id,label]) => {
      const native = id === 'general_ledger' || id === 'trial_balance'
      const method = native ? 'native_reports.export_csv' : 'exports.accounting'
      const params = new URLSearchParams({center,start,end,[native ? 'report' : 'register']:id})
      return <a className="button secondary" key={id} href={'/api/method/centrochange_core.finance.'+method+'?'+params}>{label} · CSV</a>
    })}</div> : <p role="alert">Verifica le date del periodo.</p>}
  </section>
}
