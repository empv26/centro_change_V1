import { useEffect, useState } from 'react'
import { Pencil, Plus } from 'lucide-react'
import { call, money, time } from './api'
import { getCached, setCached } from './view_cache'
import { Button, Chip, Empty, Field, FormError, Heading, Modal, Time24Input, type Feedback } from './ui'
import { demoText, serviceLabel } from './demo_labels'

type Option = { name:string; label:string }
type Hours = { weekday:number; start:string; end:string }
type Site = Option & { address:string; active:boolean; hours:Hours[]; practitioners:string[]; services:string[]; modified:string }
type Service = Option & { duration:number; price:number|null; color:string; active:boolean; internal_visible:boolean; centers:string[]; practitioners:string[]; first_meeting:boolean; modified:string }
type Member = Option & { center:string; centers:string[] }
type Settings = { centers:Site[]; services:Service[]; practitioners:Member[] }
const weekdays = ['Lunedì','Martedì','Mercoledì','Giovedì','Venerdì','Sabato','Domenica']
const message = (e:unknown) => e instanceof Error ? e.message : 'Operazione non riuscita.'
const serviceName = (item: Option) => serviceLabel(item.label || item.name)
const optionName = (item: Option) => demoText(item.label || item.name)
const toggle = (ids:string[], id:string,checked:boolean) => checked ? [...ids,id] : ids.filter(value => value !== id)

function Choices({title,options,selected,onChange,service,fixed=[]}: { title:string; options:Option[]; selected:string[]; onChange:(v:string[]) => void; service?:boolean; fixed?:string[] }) {
  return <fieldset className="settings-choices"><legend>{title}</legend>{options.length ? options.map(o =>
    <label key={o.name}><input type="checkbox" disabled={fixed.includes(o.name)} checked={selected.includes(o.name)} onChange={e => onChange(toggle(selected,o.name,e.target.checked))}/>{service ? serviceName(o) : optionName(o)}</label>
  ) : <small>Nessuna voce configurata.</small>}</fieldset>
}
function ServiceForm({record,data,done,close}: { record:Service; data:Settings; done:() => void; close:() => void }) {
  const [form,setForm] = useState(record)
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const put = <K extends keyof Service>(key:K,value:Service[K]) => setForm(f => ({...f,[key]:value}))
  const submit = async () => {
    setBusy(true); setError('')
    try {
      const {label,duration,price,color,active,internal_visible,centers,practitioners} = form
      await call('service_settings.save_service',{name:record.name || undefined,expected_version:record.modified || undefined,label:label.trim(),duration,price,color,active,internal_visible,centers,practitioners},true)
      done()
    } catch(e) { setError(message(e)) } finally { setBusy(false) }
  }
  return <Modal title={record.name ? 'Modifica servizio' : 'Nuovo servizio'} onClose={close}><form onSubmit={e=>{e.preventDefault(); void submit()}}>
    <div className="form-grid"><Field label="Nome servizio" required><input required maxLength={140} value={form.label} onChange={e=>put('label',e.target.value)}/></Field>
      <Field label="Durata in minuti" required><input type="number" min="1" step="1" required value={form.duration || ''} onChange={e=>put('duration',Number(e.target.value))}/></Field>
      <Field label="Prezzo in euro" required><input type="number" min="0" step="0.01" required value={form.price ?? ''} onChange={e=>put('price',e.target.value===''?null:Number(e.target.value))}/></Field>
      <Field label="Colore in agenda"><input type="color" value={form.color} onChange={e=>put('color',e.target.value)}/></Field>
    </div>
    <div className="settings-flags"><label><input type="checkbox" checked={!!form.active} onChange={e=>put('active',e.target.checked)}/> Servizio attivo</label><label><input type="checkbox" checked={!!form.internal_visible} onChange={e=>put('internal_visible',e.target.checked)}/> Visibile per le prenotazioni interne</label></div>
    <Choices title="Sedi abilitate" options={data.centers} selected={form.centers} onChange={v=>put('centers',v)}/>
    <Choices title="Limita ai professionisti selezionati" options={data.practitioners} selected={form.practitioners} onChange={v=>put('practitioners',v)}/>
    <p className="scope-note">Senza una selezione il servizio è disponibile a tutti i professionisti delle sedi abilitate.</p>
    <FormError error={error}/><div className="form-actions"><Button type="button" variant="secondary" onClick={close}>Annulla</Button><Button type="submit" disabled={busy}>{busy?'Salvataggio…':'Salva servizio'}</Button></div>
  </form></Modal>
}
function SiteForm({record,data,done,close}:{record:Site;data:Settings;done:()=>void;close:()=>void}){
  const [form,setForm] = useState(record)
  const [busy,setBusy] = useState(false), [error,setError]=useState('')
  const put = <K extends keyof Site>(key:K,value:Site[K]) => setForm(f=>({...f,[key]:value}))
  const updateHour=(index:number,patch:Partial<Hours>)=>put('hours',form.hours.map((h,i)=>i===index?{...h,...patch}:h))
  const submit=async()=>{
    setBusy(true); setError('')
    try {
      const {label,address,active,hours,practitioners,services} = form
      await call('service_settings.save_center',{name:record.name || undefined,expected_version:record.modified || undefined,label:label.trim(),address:address.trim(),active,hours,practitioners,services},true)
      done()
    }catch(e){setError(message(e))}finally{setBusy(false)}
  }
  return <Modal title={record.name?'Modifica sede':'Nuova sede'} onClose={close}><form onSubmit={e=>{e.preventDefault();void submit()}}>
    <div className="form-grid"><Field label="Nome sede" required><input required maxLength={140} value={form.label} onChange={e=>put('label',e.target.value)}/></Field><Field label="Indirizzo"><input value={form.address || ''} onChange={e=>put('address',e.target.value)}/></Field></div>
    <label className="settings-check"><input type="checkbox" checked={!!form.active} onChange={e=>put('active',e.target.checked)}/> Sede operativa</label>
    <fieldset className="settings-hours"><legend>Orari di apertura</legend>{form.hours.map((h,i)=><div key={i} className="settings-hours-row"><Field label="Giorno"><select value={h.weekday} onChange={e=>updateHour(i,{weekday:Number(e.target.value)})}>{weekdays.map((d,i)=><option value={i} key={d}>{d}</option>)}</select></Field><Field label="Dalle"><Time24Input value={h.start} onChange={start=>updateHour(i,{start})}/></Field><Field label="Alle"><Time24Input value={h.end} onChange={end=>updateHour(i,{end})}/></Field><button type="button" className="icon-button bordered" aria-label={`Rimuovi fascia ${i+1}`} onClick={()=>put('hours',form.hours.filter((_,idx)=>idx!==i))}>×</button></div>)}
      <Button variant="secondary" type="button" onClick={()=>put('hours',[...form.hours,{weekday:0,start:'',end:''}])}><Plus size={14}/> Aggiungi fascia</Button>
    </fieldset>
    <Choices title="Professionisti assegnati" options={data.practitioners} selected={form.practitioners} onChange={v=>put('practitioners',v)}/>
    <Choices title="Servizi disponibili" options={data.services} fixed={data.services.filter(s=>s.first_meeting).map(s=>s.name)} selected={form.services} onChange={v=>put('services',v)} service/>
    <FormError error={error}/><div className="form-actions"><Button type="button" variant="secondary" onClick={close}>Annulla</Button><Button type="submit" disabled={busy}>{busy?'Salvataggio…':'Salva sede'}</Button></div>
  </form></Modal>
}

export function ServiceSettings({sites=false,center,feedback,onSaved,onBack}:{sites?:boolean;center:string;feedback:Feedback;onSaved:()=>Promise<void>;onBack?:()=>void}){
  const settingsCacheKey = 'service-settings:all'
  const [data,setData] = useState<Settings | null>(() => getCached<Settings>(settingsCacheKey) ?? null)
  const [error,setError]=useState(''), [revision,setRevision]=useState(0)
  const [service,setService]=useState<Service | null>(null), [site,setSite]=useState<Site | null>(null)
  const [home,setHome]=useState<Member | null>(null), [homeSite,setHomeSite]=useState(''), [saving,setSaving]=useState(false), [homeError,setHomeError]=useState('')
  useEffect(()=>{
    let live=true; setError('')
    call<Settings>('service_settings.settings')
      .then(value=>{if(live){setData(value);setCached(settingsCacheKey,value)}})
      .catch(e=>{if(live){setData(null);setError(message(e))}})
    return ()=>{live=false}
  },[revision])
  const done=()=>{setService(null);setSite(null);setHome(null);setRevision(n=>n+1);feedback('Configurazione salvata.');void onSaved().catch(e=>feedback(message(e),true))}
  const changeHome=async()=>{
    if(!home || !homeSite)return
    setSaving(true);setHomeError('')
    try{await call('service_settings.set_home',{practitioner:home.name,center:homeSite},true);done()}catch(e){setHomeError(message(e))}finally{setSaving(false)}
  }
  const action=sites?()=>setSite({name:'',label:'',address:'',active:false,hours:[],practitioners:[],services:[],modified:''}):()=>setService({name:'',label:'',duration:45,price:0,color:'#54996f',active:true,internal_visible:true,centers:[center],practitioners:[],first_meeting:false,modified:''})
  return <>{onBack&&<button type="button" className="patient-back" onClick={onBack}>← Torna ai servizi</button>}
    <Heading eyebrow="AREA OPERATIVA" title={sites?'Sedi':'Configurazione servizi'} subtitle={sites?'Sedi operative attive e configurazione dei centri.':'Tariffe, durata e abilitazione dei servizi per sede.'} action={data&&<Button onClick={action}><Plus size={16} aria-hidden="true"/> {sites?'Nuova sede':'Nuovo servizio'}</Button>}/>
    <FormError error={error}/>{!data&&!error&&<section className="panel"><p className="panel-loading" role="status">Caricamento configurazione…</p></section>}{error&&<Button variant="secondary" onClick={()=>setRevision(n=>n+1)}>Riprova</Button>}
    {data&&<><section className="panel"><div className={sites ? 'schedule-grid sites-grid' : 'schedule-grid'}>{sites?data.centers.map(c=><article className="schedule-card" key={c.name}>
      <div className="site-card-head">
        <div>
          <Chip tone={c.active?'good':'neutral'}>{c.active?'Operativa':'Inattiva'}</Chip>
          <h3>{optionName(c)}</h3>
          {c.address&&<p className="site-card-address">{c.address}</p>}
        </div>
        <Button variant="secondary" onClick={()=>setSite(c)}>Modifica sede</Button>
      </div>
      <div className="site-hours-section-label"><span>Orari di apertura</span><span>Clicca un giorno per modificare</span></div>
      {c.hours.length ? <div className="site-hours-grid">{c.hours.map((h,i)=>(
        <button type="button" className="site-hour-btn" key={i} onClick={()=>setSite(c)} title={`Modifica orari di ${optionName(c)}`}>
          <strong>{weekdays[h.weekday]}</strong>
          <span>{time(h.start)}–{time(h.end)}</span>
          <Pencil aria-hidden="true"/>
        </button>
      ))}</div> : <p className="scope-note">Orari da configurare</p>}
    </article>):
      data.services.map(s=><article className="schedule-card" key={s.name}><Chip tone={s.active?'good':'neutral'}>{s.active?'Attivo':'Inattivo'}</Chip><h3><span className="service-dot" style={{backgroundColor:s.color}}/>{serviceName(s)}</h3><p>{s.duration} min · {s.price == null ? 'Prezzo da configurare' : money(s.price)}</p><p>{s.first_meeting?'Primo incontro pubblico':s.internal_visible?'Visibile in agenda':'Nascosto dalla prenotazione interna'}</p>{!s.first_meeting&&<Button variant="secondary" onClick={()=>setService(s)}>Modifica servizio</Button>}</article>)}</div>{!(sites?data.centers:data.services).length&&<Empty title={sites?'Nessuna sede configurata':'Nessun servizio configurato'}/>}</section>
      {sites&&<section className="panel"><div className="panel-toolbar"><h2>Sede di riferimento dei professionisti</h2></div><div className="schedule-grid">{data.practitioners.map(p=><article className="schedule-card" key={p.name}><h3>{optionName(p)}</h3><p>{data.centers.find(c=>c.name===p.center)?.label || 'Sede da assegnare'}</p><Button variant="secondary" disabled={!p.centers.length} onClick={()=>{setHome(p);setHomeSite(p.center || '');setHomeError('')}}>Cambia sede di riferimento</Button></article>)}</div></section>}
      {service&&<ServiceForm record={service} data={data} close={()=>setService(null)} done={done}/>}
      {site&&<SiteForm record={site} data={data} close={()=>setSite(null)} done={done}/>}
      {home&&<Modal title="Sede di riferimento" onClose={()=>setHome(null)}><form onSubmit={e=>{e.preventDefault();void changeHome()}}><p>{optionName(home)}</p><Field label="Sede assegnata" required><select required value={homeSite} onChange={e=>setHomeSite(e.target.value)}><option value="">Seleziona sede</option>{data.centers.filter(c=>c.active&&home.centers.includes(c.name)).map(c=><option key={c.name} value={c.name}>{optionName(c)}</option>)}</select></Field><FormError error={homeError}/><div className="form-actions"><Button type="submit" disabled={saving||!homeSite}>Salva sede di riferimento</Button></div></form></Modal>}
    </>}
  </>
}
