import { useEffect, useState } from 'react'
import { displayDate, ops } from './api'
import { Button, Field, FormError, Modal } from './ui'

type Model = {kind:string; title:string; variables:string[]; version:string; body:string; can_simulate?:boolean; trigger?:string; last_simulation?:string; reminder_hours?:string|null}
type Change = {event_time:string; reason:string}
const failure = (cause:unknown) => cause instanceof Error ? cause.message : 'Operazione non riuscita.'

export function MailTemplates() {
  const [open,setOpen]=useState(false)
  return <section className="panel panel-body finance-panel">
    <h2>Modelli email</h2>
    <p>Personalizza le comunicazioni del centro e verifica il testo con dati di esempio. Invii esterni disattivati.</p>
    <div><Button variant="secondary" onClick={()=>setOpen(true)}>Gestisci modelli email</Button></div>
    {open && <Editor close={()=>setOpen(false)}/>}
  </section>
}

function Editor({close}:{close:()=>void}) {
  const [items,setItems]=useState<Model[]>([])
  const [selected,setSelected]=useState(0)
  const [body,setBody]=useState('')
  const [reason,setReason]=useState('')
  const [preview,setPreview]=useState('')
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [message,setMessage]=useState('')
  const [history,setHistory]=useState<Change[]>([])
  const [historyError,setHistoryError]=useState('')
  const item=items[selected]
  const dirty=item && item.body!==body

  useEffect(()=>{
    let live=true
    ops<Model[]>('mail_templates.catalog').then(models=>{
      if(live){setItems(models);setBody(models[0].body)}
    }).catch(cause=>{if(live)setError(failure(cause))})
    return ()=>{live=false}
  },[])
  useEffect(()=>{
    let live=true
    setHistory([]);setHistoryError('')
    if(item)ops<Change[]>('mail_templates.history',{kind:item.kind})
      .then(rows=>{if(live)setHistory(rows)}).catch(cause=>{if(live)setHistoryError(failure(cause))})
    return ()=>{live=false}
  },[item])

  async function schedule(value:string) {
    if(!item || dirty || busy || item.reminder_hours==null)return
    setBusy(true);setMessage('');setError('')
    try {
      const updated=await ops<string>('mail_events.configure_reminder',{value,previous:item.reminder_hours},true)
      setItems(items.map((model,i)=>i===selected?{...model,reminder_hours:updated}:model))
      setMessage(updated==='0'?'Promemoria disattivato.':'Promemoria aggiornato. Nessuna email verrà inviata.')
    }catch(cause){setError(failure(cause))}
    finally{setBusy(false)}
  }

  async function simulate() {
    if(!item || dirty || busy)return
    setBusy(true);setError('');setMessage('')
    try {
      const result=await ops<{replay:boolean}>('mail_templates.simulate',{kind:item.kind,version:item.version},true)
      setMessage(result.replay?'Simulazione già registrata.':'Simulazione registrata senza invio.')
      setItems(items.map((model,i)=>i===selected?{...model}:model))
    }catch(cause){setError(failure(cause))}
    finally{setBusy(false)}
  }

  async function submit(save:boolean) {
    if(busy || !item)return
    setBusy(true);setError('');setMessage('')
    try {
      const args={kind:item.kind,body}
      if(save){
        const result=await ops<Model>('mail_templates.save',{...args,version:item.version,reason},true)
        setItems(items.map((model,i)=>i===selected?{...model,...result}:model))
        setBody(result.body);setReason('');setMessage('Modello salvato.')
      }else{
        setPreview(await ops<string>('mail_templates.preview',args,true))
      }
    }catch(cause){setError(failure(cause))}
    finally{setBusy(false)}
  }

  return <Modal title="Modelli email" onClose={close}>
    <FormError error={error}/>
    {!item&&!error&&<p role="status">Caricamento modelli…</p>}
    {item&&<form onSubmit={e=>{e.preventDefault();void submit(true)}}>
      <Field label="Comunicazione"><select disabled={busy || dirty} value={selected} onChange={e=>{
        const i=Number(e.target.value)
        setSelected(i);setBody(items[i].body);setPreview('');setMessage('');setError('');setReason('')
      }}>{items.map((m,i)=><option value={i} key={m.kind}>{m.title}</option>)}</select></Field>
      <p className="scope-note">{['sede','online'].includes(item.kind)
        ? 'Le conferme conservano importo, istruzioni e dettagli del primo incontro. I messaggi già registrati restano invariati.'
        : 'L’anteprima usa dati di esempio e non genera collegamenti di accesso.'}</p>
      {item.trigger&&<p><strong>Quando si prepara la prova</strong><br/>{item.trigger}</p>}
      {item.reminder_hours!=null&&<Field label="Quando preparare il promemoria">
        <select value={item.reminder_hours} disabled={busy||dirty} onChange={e=>void schedule(e.target.value)}>
          <option value="0">Disattivato</option>
          {['24','48','72'].map(h=><option key={h} value={h}>{h} ore prima</option>)}
        </select>
      </Field>}
      {item.last_simulation&&<p>Ultima prova su un evento del centro · {displayDate(item.last_simulation.slice(0,10))}</p>}
      <Field label="Testo del modello" required><textarea rows={5} value={body} maxLength={4000} disabled={busy} required
        onChange={e=>{setBody(e.target.value);setPreview('');setMessage('');setError('')}}/></Field>
      <p>Usa una volta ciascuna variabile {item.variables.map(v=>'[['+v+']]').join(', ')}.</p>
      <div className="button-group">
        <Button type="button" variant="secondary" disabled={busy} onClick={()=>void submit(false)}>Anteprima email</Button>
        {item.can_simulate&&!dirty&&<Button type="button" variant="secondary" disabled={busy} onClick={()=>void simulate()}>Registra simulazione</Button>}
        {dirty&&<Button type="button" variant="ghost" disabled={busy} onClick={()=>{
          setBody(item.body);setReason('');setPreview('');setError('')
        }}>Annulla modifiche</Button>}
      </div>
      {preview&&<p aria-label="Anteprima" style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{preview}</p>}
      {dirty&&<><Field label="Motivo della modifica" required><input value={reason} onChange={e=>setReason(e.target.value)} disabled={busy} required maxLength={500}/></Field>
        <Button disabled={busy||!reason.trim()} type="submit">Salva modello</Button></>}
      {message&&<p role="status">{message}</p>}
      <FormError error={historyError}/>
      {history.length>0&&<section><h3>Storico del modello</h3>{history.map(row=>
        <p key={row.event_time}>{displayDate(row.event_time.slice(0,10))} · {row.reason}</p>)}</section>}
    </form>}
  </Modal>
}
