import {useEffect,useState} from 'react'
import {finance} from './api'
import {paymentMethodLabel} from './display_names'
import {Button,Field,FormError,type Feedback} from './ui'
type Settings={missing?:string[];template:string;mode:string;stamp:string;exemption:string;templates:string[];modes:string[];payment_labels?:Record<string,string>;modified:string}
export function InvoiceSettings({canWrite,feedback}:{center:string;canWrite:boolean;feedback:Feedback}){
 const [data,setData]=useState<Settings|null>(null),[reason,setReason]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false)
 useEffect(()=>{let active=true;if(canWrite)finance<Settings>('invoice_settings.read').then(d=>{if(active)setData(d)}).catch(e=>{if(active)setError(e.message)});return ()=>{active=false}},[canWrite])
 if(!canWrite)return null
 const change=(key:keyof Settings,value:string)=>setData(d=>d && ({...d,[key]:value}))
 return <section className="panel finance-panel finance-settings"><h2>Impostazioni delle fatture</h2><p className="scope-note">Scegli il metodo di pagamento predefinito e le diciture da riportare sulle nuove fatture di prova.</p><FormError error={error}/>{Boolean(data?.missing?.length) && <p className="scope-note">Per preparare le fatture di prova, completa questi dati: {data!.missing!.join(', ')}.</p>}{data && <form onSubmit={async e=>{e.preventDefault();if(busy)return;setBusy(true);setError('');try{const {template,mode,stamp,exemption,modified}=data;const result=await finance<Settings>('invoice_settings.save',{template,mode,stamp,exemption,modified,reason},true);setData(result);setReason('');feedback('Configurazione della fattura aggiornata.')}catch(c){setError(c instanceof Error?c.message:'Salvataggio non riuscito.')}finally{setBusy(false)}}}>
 <div className="form-grid"><Field label="Modello imposte di prova"><select value={data.template||''} onChange={e=>change('template',e.target.value)}><option value="">Da configurare</option>{data.templates.map(v=><option value={v} key={v}>{v.replace(/\s+-\s+CCDEV$/i,'')}</option>)}</select></Field>
 <Field label="Metodo di pagamento predefinito"><select value={data.mode||''} onChange={e=>change('mode',e.target.value)}><option value="">Da configurare</option>{[...new Set([...(data.modes || []), ...(data.mode?[data.mode]:[])])].map(v=><option key={v} value={v}>{paymentMethodLabel(v,data.payment_labels)}</option>)}</select></Field>
 <Field label="Indicazione del bollo"><textarea value={data.stamp||''} onChange={e=>change('stamp',e.target.value)} maxLength={1500}/></Field>
 <Field label="Esenzioni e diciture applicabili"><textarea value={data.exemption||''} onChange={e=>change('exemption',e.target.value)} maxLength={1500}/></Field></div>
 <Field label="Motivo"><input value={reason} onChange={e=>setReason(e.target.value)} required/></Field><Button disabled={busy} type="submit">Salva impostazioni di prova</Button></form>}</section>
}
