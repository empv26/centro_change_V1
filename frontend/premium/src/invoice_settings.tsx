import {useEffect,useState} from 'react'
import {finance} from './api'
import {paymentMethodLabel} from './display_names'
import {Button,Field,FormError,type Feedback} from './ui'
type Settings={operational?:boolean;verified?:boolean;missing?:string[];template:string;mode:string;stamp:string;exemption:string;templates:string[];modes:string[];payment_labels?:Record<string,string>;modified:string}
export function InvoiceSettings({canWrite,feedback}:{center:string;canWrite:boolean;feedback:Feedback}){
 const [initial,setInitial]=useState<Settings|null>(null)
 const [data,setData]=useState<Settings|null>(null),[reason,setReason]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false)
 useEffect(()=>{let active=true;if(canWrite)finance<Settings>('invoice_settings.read').then(d=>{if(active){setData(d);setInitial(d)}}).catch(e=>{if(active)setError(e.message)});return ()=>{active=false}},[canWrite])
 if(!canWrite)return null
 const change=(key:keyof Settings,value:string)=>setData(d=>d && ({...d,[key]:value}))
 return <section className="panel finance-panel finance-settings"><h2>Impostazioni delle fatture</h2><p className="scope-note">Scegli il metodo di pagamento predefinito e le diciture da riportare sulle nuove fatture.</p><FormError error={error}/>{Boolean(data?.missing?.length) && <p className="scope-note">Per preparare le fatture, completa questi dati: {data!.missing!.join(', ')}.</p>}{data && <form onSubmit={async e=>{e.preventDefault();if(busy)return;setBusy(true);setError('');try{const {template,mode,stamp,exemption,modified}=data;const result=await finance<Settings>('invoice_settings.save',{template,mode,stamp,exemption,modified,reason},true);setInitial(result);setData(result);setReason('');feedback('Configurazione della fattura aggiornata.')}catch(c){setError(c instanceof Error?c.message:'Salvataggio non riuscito.')}finally{setBusy(false)}}}>
 {data.operational && (initial?.template||'')!==(data.template||'') ?
   <div role="alert" className="scope-note">
     <p>Se salvi questo modello, le nuove fatture e gli incassi resteranno sospesi fino alla verifica delle imposte. Anche i pagamenti ai fornitori dovranno attendere.</p>
     <Button type="button" variant="secondary" onClick={()=>change('template',initial?.template||'')}>Ripristina modello precedente</Button>
   </div> : data.operational && !data.verified && <p role="status" className="scope-note">Prima di registrare incassi ed emettere fatture, fai verificare il modello delle imposte.</p>}
 <div className="form-grid"><Field label="Modello imposte"><select value={data.template||''} onChange={e=>change('template',e.target.value)}><option value="" disabled={Boolean(initial?.template)}>Da configurare</option>{data.templates.map(v=><option value={v} key={v}>{!data.operational && /^CC SYNTHETIC UNVERIFIED TAX(?: - CCDEV)?$/i.test(v)?'Imposte di prova':v.replace(/\s+-\s+CCDEV$/i,'')}</option>)}</select></Field>
 <Field label="Metodo di pagamento predefinito"><select value={data.mode||''} onChange={e=>change('mode',e.target.value)}><option value="" disabled={Boolean(initial?.mode)}>Da configurare</option>{[...new Set([...(data.modes || []), ...(data.mode?[data.mode]:[])])].map(v=><option key={v} value={v}>{paymentMethodLabel(v,data.payment_labels)}</option>)}</select></Field>
 <Field label="Indicazione del bollo"><textarea value={data.stamp||''} onChange={e=>change('stamp',e.target.value)} maxLength={1500}/></Field>
 <Field label="Esenzioni e diciture applicabili"><textarea value={data.exemption||''} onChange={e=>change('exemption',e.target.value)} maxLength={1500}/></Field></div>
 <Field label="Motivo"><input value={reason} onChange={e=>setReason(e.target.value)} required/></Field><Button disabled={busy} type="submit">Salva impostazioni</Button></form>}</section>
}
