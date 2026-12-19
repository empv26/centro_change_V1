import { useRef, useState } from 'react'
import { type Row, finance, requestKey, romeToday } from './api'
import { Button, DateInput, Field, FormError, type Feedback, useAction } from './ui'

type Props = {row: Row; center: string; canWrite: boolean; feedback: Feedback; onChange: () => void}

export function FinanceActions({row, canWrite, feedback, onChange}: Props) {
  const [action,setAction] = useState('')
  const [reason,setReason] = useState('')
  const [date,setDate] = useState(romeToday()), [due,setDue] = useState(romeToday())
  const {busy,error,run}=useAction(feedback,onChange)
  const keys=useRef(new Map<string,string>())
  if (!canWrite) return null
  const actions=Number(row.docstatus)===0 ? [['submit','Approva fattura di prova']] : Number(row.docstatus)===2 ? [['amend','Rettifica e riemetti']] :
    [['cancel','Annulla documento'],...(row.is_return ? [] : [['credit','Nota di credito']])]
  return <section className="finance-actions"><div className="button-group">{actions.map(([key,label])=><Button key={key} variant={key === 'cancel' ? 'danger' : 'secondary'} onClick={()=>setAction(key)}>{label}</Button>)}</div>
    {action && <form onSubmit={event=>{
      event.preventDefault()
      const args:Row={name:row.name,reason}
      if (action==='credit'||action==='amend'){
        args.posting_date=date
        if(action==='amend')args.due_date=due
        const signature=JSON.stringify([action,args])
        if(!keys.current.has(signature))keys.current.set(signature,requestKey())
        args.request_key=keys.current.get(signature)
      }
      void run(()=>finance('receivables.'+action,args,true),'Operazione registrata.')
    }}>{['credit','amend'].includes(action) && <Field label="Data registrazione"><DateInput value={date} onChange={setDate} required/></Field>}
    {action==='amend' && <Field label="Scadenza"><DateInput value={due} onChange={setDue} required/></Field>}
    <Field label="Motivo"><textarea value={reason} onChange={e=>setReason(e.target.value)} required maxLength={2000}/></Field><FormError error={error}/><Button type="submit" disabled={busy}>Conferma operazione</Button></form>}</section>
}
