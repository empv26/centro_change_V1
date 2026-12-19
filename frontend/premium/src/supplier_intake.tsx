import { BalanceState, invoiceMoney, PaymentFilter, RegisterSummary, type Period, type Summary } from './invoice_register'
import { useEffect, useRef, useState } from 'react'
import { type ExpenseCategory, type FinanceBoot, type Row, displayDate, finance, money, requestKey, romeToday } from './api'
import { getCached, setCached } from './view_cache'
import { Button, Chip, DateInput, Empty, Field, FormError, Modal, SearchableSelect, type Feedback, useAction } from './ui'
import { demoText } from './demo_labels'
import { paymentMethodLabel } from './display_names'

type Props = { center: string; boot: FinanceBoot; feedback: Feedback; expenses?: boolean; onChange?: () => void }
type Queue = { summary?:Summary; rows: Row[]; has_more: boolean; shared_cost_centers: string[]; supplier_groups: string[]; payment_modes: string[]; payment_labels?: Record<string,string> }
type Detail = { lines: Row[]; tax_total: number; originals: Row[]; payments: Row[] }
type Choice = 'capture'|'complete_source'|'bind_supplier'|'create_supplier'|'draft'|'submit'|'pay'|'cancel'|'amend'
type Line = { description: string; qty: string; rate: string }
const line = (): Line => ({description:'',qty:'1',rate:''})
const text = (value:unknown) => String(value ?? '')
const valueName = (v: Row) => ({value:text(v.name),label:demoText(v.name) || text(v.name)})
const states:Record<string,string> = {
  'Needs Document Details':'Da trascrivere','Needs Supplier Mapping':'Collega fornitore','Needs Classification':'Da classificare',
  Drafted:'Bozza',Submitted:'Approvata',Cancelled:'Annullata','Invalid Source':'Documento non leggibile',
  'Unsupported Document':'Da verificare',Duplicate:'Già acquisita'
}
const actions:Record<Choice,string> = { capture:'Aggiungi fattura',complete_source:'Trascrivi documento',bind_supplier:'Collega fornitore',
  create_supplier:'Crea fornitore',draft:'Prepara bozza',submit:'Approva fattura',pay:'Registra pagamento',cancel:'Annulla fattura',
  amend:'Prepara rettifica' }

function fileData(file:File):Promise<string> {
  if(file.size>5*1024*1024) return Promise.reject(new Error('Il limite per documento è 5 MB.'))
  return new Promise((resolve,reject) => {
    const reader=new FileReader()
    reader.onerror=()=>reject(new Error('File non leggibile.'))
    reader.onload=()=>resolve(text(reader.result).split(',')[1] || '')
    reader.readAsDataURL(file)
  })
}

// Suppliers may be created from both the professional profile and invoice intake.
export function useCurrentSuppliers(center:string) {
  const cacheKey=`finance-suppliers:${center}`
  const [rows,setRows]=useState<Row[]|null>(() => center ? getCached<Row[]>(cacheKey) ?? null : null)
  const [error,setError]=useState('')
  useEffect(()=>{
    let active=true
    const cached=center ? getCached<Row[]>(cacheKey) : undefined
    setError('')
    if(cached) setRows(cached)
    else setRows(null)
    if(center)finance<FinanceBoot>('reporting.bootstrap',{center})
      .then(data=>{if(active){setRows(data.suppliers);setCached(cacheKey,data.suppliers)}})
      .catch(cause=>{if(active){setRows(null);setError(cause instanceof Error?cause.message:'Rubrica non disponibile.')}})
    return ()=>{active=false}
  },[center,cacheKey])
  return {rows,error}
}

export function SupplierIntake({center,boot,feedback,onChange,expenses,period}:Props & {period:Period}) {
  const [state,setState]=useState('all'), [undated,setUndated]=useState(false)
  const [offset,setOffset]=useState(0), [search,setSearch]=useState(''), [query,setQuery]=useState('')
  const [epoch,refresh]=useState(0), [error,setError]=useState('')
  const [selected,select]=useState<Row|null>(null), [choice,choose]=useState<Choice|null>(null)
  const incomingCacheKey=`finance-incoming:${center}:${query}:${offset}:${state}:${period.start}:${period.end}:${undated?'1':'0'}`
  const [queue,setQueue]=useState<Queue|null>(() => getCached<Queue>(incomingCacheKey) ?? null)
  const params={center,company_view:'1',search:query,settlement:state,from_date:period.start,to_date:period.end,undated:undated?'1':'0'}
  useEffect(()=>{
    let live=true
    const cached=epoch===0 ? getCached<Queue>(incomingCacheKey) : undefined
    setError('');select(null);choose(null)
    if(cached) setQueue(cached)
    else setQueue(null)
    finance<Queue>('incoming.workspace',{...params,start:offset})
      .then(q=>{if(live){setQueue(q);setCached(incomingCacheKey,q)}})
      .catch(e=>{if(live){setQueue(null);setError(e.message)}})
    return ()=>{live=false}
  },[center,query,offset,epoch,state,period.start,period.end,undated,incomingCacheKey])
  const done=()=>{choose(null);select(null);refresh(n=>n+1);onChange?.()}
  return <section className="panel panel-body finance-panel finance-intake" aria-label={expenses?'Documenti di spesa':'Fatture ricevute'}>
    <div className="section-head"><h2>{expenses?'Documenti di spesa':'Fatture ricevute'}</h2>{boot.can_write && <Button onClick={()=>choose('capture')}>{expenses?'Registra spesa':'Aggiungi fattura'}</Button>}</div>
    {expenses && <p>Per registrare una spesa inserisci la fattura del fornitore e scegli la categoria. Se è già presente, aprila qui sotto senza inserirla di nuovo.</p>}
    <div className="register-filters">
    <form className="finance-search-form" onSubmit={e=>{e.preventDefault();setOffset(0);setQuery(search.trim())}}>
      <Field label="Cerca fattura o fornitore"><input type="search" maxLength={100} value={search} onChange={e=>setSearch(e.target.value)}/></Field>
      <Button variant="secondary" type="submit">Cerca</Button>
    </form>
    <PaymentFilter incoming value={state} change={v=>{setOffset(0);setState(v)}}/>
    </div>
    <label className="register-undated"><input type="checkbox" checked={undated} onChange={e=>{setUndated(e.target.checked);setOffset(0)}}/>
      Mostra solo documenti senza data, indipendentemente dal periodo</label>
    {queue?.summary && !expenses && <RegisterSummary incoming data={queue.summary} params={params}/>}
    <FormError error={error}/>
    {!queue && !error && <p className="panel-loading" role="status">Caricamento fatture…</p>}
    {queue && (queue.rows.length ? <div className="table-scroll register-table"><table><thead><tr><th>Documento</th><th>Fornitore</th><th>Data</th><th>Totale</th><th>Da pagare</th><th>Stato</th></tr></thead><tbody>
      {queue.rows.map(r=><tr key={text(r.name)}><td><button className="link-button" onClick={()=>select(r)}>{text(r.invoice_number) || 'Originale da verificare'}</button></td><td>{demoText(r.issuer_name) || '—'}<small className="finance-party-kind">{r.issuer_kind==='practitioner'?'Professionista del centro':r.issuer_kind==='external'?'Fornitore esterno':'Da identificare'}</small></td>
        <td>{displayDate(r.invoice_date) || '—'}</td><td>{invoiceMoney((r.native as Row)?.grand_total ?? r.total,(r.native as Row)?.currency ?? r.currency)}</td><td>{r.native && ['paid','partial','open'].includes(text(r.settlement)) ? money((r.native as Row).outstanding_amount) : '—'}</td>
        <td>{r.settlement && r.settlement!=='review' ? <BalanceState incoming state={r.settlement}/> : <Chip>{r.state==='Submitted'?'Da verificare':states[text(r.state)] || text(r.state)}</Chip>}</td></tr>)}</tbody></table></div> : <Empty title="Nessuna fattura ricevuta" detail={query ? "Prova con un altro numero o fornitore." : "Prova a cambiare il periodo o lo stato."} />)}
    {queue && (offset>0 || queue.has_more) && <div className="form-actions"><Button variant="secondary" disabled={!offset} onClick={()=>setOffset(offset-50)}>Precedenti</Button><Button variant="secondary" disabled={!queue.has_more} onClick={()=>setOffset(offset+50)}>Successive</Button></div>}

    {selected && queue && !choice && <SourceDetail source={selected} writable={boot.can_write} onClose={()=>select(null)} onChoose={choose}/>}
    {choice && queue && <IntakeForm key={choice+text(selected?.name)} {...{choice,boot,queue,feedback,selected}} center={text(selected?.center || center)} onClose={()=>choose(null)} onSuccess={done}/>}
  </section>
}

function useDetail(id:string) {
  const [detail,setDetail]=useState<Detail|null>(null), [error,setError]=useState('')
  useEffect(()=>{
    let live=true
    setDetail(null);setError('')
    if(id)finance<Detail>('incoming.review_detail',{name:id}).then(v=>{if(live)setDetail(v)}).catch(e=>{if(live)setError(e.message)})
    return ()=>{live=false}
  },[id])
  return {detail,error}
}

function SourceDetail({source,writable,onClose,onChoose}:{source:Row;writable:boolean;onClose:()=>void;onChoose:(c:Choice)=>void}) {
  const {detail,error}=useDetail(text(source.name))
  const state=text(source.state), native=source.native as Row|undefined
  const allowed:Choice[]= state==='Needs Document Details' ? ['complete_source'] :
    state==='Needs Supplier Mapping' ? ['bind_supplier','create_supplier'] : state==='Needs Classification' ? ['draft'] :
    state==='Drafted' ? ['submit'] : state==='Submitted' ? (Number(native?.outstanding_amount)>0?['pay','cancel']:['cancel']) :
    state==='Cancelled' ? ['amend'] : []
  return <Modal title={text(source.invoice_number) || 'Documento ricevuto'} onClose={onClose}>
    <p>{demoText(source.issuer_name)} · {states[state] || state} · {invoiceMoney(source.total,source.currency)}</p>
    {source.problem ? <p role="status">{text(source.problem)}</p> : null}
    <FormError error={error}/>
    {detail && <><ul className="finance-catalog">{detail.lines.map((l,i)=><li key={i}><span>{text(l.description)}</span><strong>{text(l.qty)} × {invoiceMoney(l.rate,source.currency)}</strong></li>)}</ul>
      {native && <p>{native.cc_cost_scope==='Shared'?'Spesa comune':'Spesa della sede'} · Residuo {invoiceMoney(native.outstanding_amount,native.currency)}</p>}
      {detail.originals.map(f=><p key={text(f.file_url)}><a href={text(f.file_url)} download>Scarica originale privato · {text(f.file_name)}</a></p>)}
      <h3>Pagamenti</h3>{detail.payments.length ? <ul>{detail.payments.map(p=><li key={text(p.name)}>{displayDate(p.posting_date)} · {invoiceMoney(p.allocated_amount,native?.currency ?? source.currency)} · {paymentMethodLabel(p.mode_of_payment)} {Number(p.docstatus)===2?'(annullato)':''}</li>)}</ul> : <p>Nessun pagamento registrato.</p>}
      {writable && <div className="form-actions">{allowed.map(c=><Button variant="secondary" key={c} onClick={()=>onChoose(c)}>{actions[c]}</Button>)}</div>}</>}
  </Modal>
}

function IntakeForm({choice,center,boot,queue,feedback,selected,onClose,onSuccess}:Props & {choice:Choice;queue:Queue;selected:Row|null;onClose:()=>void;onSuccess:()=>void}) {
  const {busy,error,run}=useAction(feedback,onSuccess)
  const suppliers=useCurrentSuppliers(choice==='bind_supplier'?center:'')
  const {detail,error:detailError}=useDetail(choice==='draft'?text(selected?.name):'')
  const [origin,setOrigin]=useState('')
  const [channel,setChannel]=useState('Manual'),[file,setFile]=useState<File|null>(null)
  const [issuer,setIssuer]=useState(''),[company,setCompany]=useState(''),[number,setNumber]=useState('')
  const [date,setDate]=useState(romeToday()),[due,setDue]=useState(text(selected?.due_date || selected?.invoice_date) || romeToday())
  const [lines,setLines]=useState<Line[]>([line()]),[tax,setTax]=useState('0'),[total,setTotal]=useState('')
  const [reason,setReason]=useState(''),[supplier,setSupplier]=useState(''),[group,setGroup]=useState(''),[expense,setExpense]=useState(''),[taxAccount,setTaxAccount]=useState('')
  const [items,setItems]=useState<Record<number,string>>({}), [scope,setScope]=useState('Center'),[shared,setShared]=useState('')
  const [lineCategories,setLineCategories]=useState<Record<number,string>>({}), [supplierType,setSupplierType]=useState('Company')
  const [amount,setAmount]=useState(text((selected?.native as Row|undefined)?.outstanding_amount)),[mode,setMode]=useState('')
  const keys=useRef<Record<string,string>>({})
  const updateLine=(n:number,key:keyof Line,value:string)=>setLines(old=>old.map((l,i)=>i===n?{...l,[key]:value}:l))
  const capture=choice==='capture',manual=choice==='complete_source'||(capture && channel==='Manual')
  const save=async()=>{
    const args:Row={reason}
    let method:string=choice
    if(selected) args.name=selected.name
    if(capture || choice==='complete_source'){
      if(capture)Object.assign(args,{center:origin || center,channel})
      if(manual)args.details={issuer_id:issuer,issuer_name:company,invoice_number:number,invoice_date:date,due_date:due,currency:'EUR',lines,tax_total:tax,total}
      if(capture && channel!=='Manual'){
        if(!file)throw new Error('Seleziona il file da acquisire.')
        args.filename=file.name;args.content_b64=await fileData(file)
      }
    }
    else if(choice==='bind_supplier')args.supplier=supplier
    else if(choice==='create_supplier')Object.assign(args,{supplier_group:group,supplier_type:supplierType})
    else if(choice==='draft'){
      if(!detail)throw new Error('Attendi il caricamento delle righe.')
      Object.assign(args,{items:detail.lines.map((_,i)=>items[i]),expense_account:expense,expense_accounts:detail.lines.map((_,i)=>lineCategories[i]||expense),tax_account:taxAccount||null,
        posting_date:date,due_date:due,cost_scope:scope,shared_cost_center:scope==='Shared'?shared:null})
    }else{
      args.name=selected?.purchase_invoice
      if(choice==='pay')Object.assign(args,{amount,posting_date:date,mode_of_payment:mode})
      if(choice==='amend')Object.assign(args,{expense_account:expense,posting_date:date,due_date:due})
    }
    if(['draft','amend','pay'].includes(choice)){
      const key=method+JSON.stringify(args)
      args.request_key=keys.current[key] ??= requestKey()
    }
    return finance('incoming.'+method,args,true)
  }
  const expenseAccounts=(boot.expense_categories || []).filter(a=>a.active).map(a=>({value:a.name,label:a.label}))
  const options=(xs:string[])=>xs.map(v=>({value:v,label:demoText(v)||v}))
  return <Modal title={actions[choice]} onClose={onClose}><form className="finance-intake-form" onSubmit={e=>{e.preventDefault();void run(save,'Operazione registrata.')}}>
    {capture && boot.centers.length>1 && <Field label="Riferimento interno della spesa"><select value={origin} onChange={e=>setOrigin(e.target.value)}><option value="">{demoText(boot.centers.find(c=>c.name===center)?.branch || center)}</option>{boot.centers.filter(c=>c.name!==center).map(c=><option key={c.name} value={c.name}>{demoText(c.branch || c.name)}</option>)}</select></Field>}
    {capture && <Field label="Modalità"><select value={channel} onChange={e=>{setChannel(e.target.value);setFile(null)}}><option value="Manual">Inserimento manuale</option><option value="XML">Carica XML</option><option value="PDF">Carica PDF da trascrivere</option></select></Field>}
    {capture && channel!=='Manual' && <Field label="Documento originale" required><input key={channel} type="file" required accept={channel==='XML'?'.xml':'.pdf'} onChange={e=>setFile(e.target.files?.[0] || null)}/></Field>}
    {manual && <>
      <div className="form-grid"><Field label="Denominazione fornitore" required><input value={company} onChange={e=>setCompany(e.target.value)} required/></Field>
        <Field label="Identificativo fiscale" required><input value={issuer} placeholder="In demo usa SYNTHETIC-…" onChange={e=>setIssuer(e.target.value)} required/></Field>
        <Field label="Numero documento" required><input value={number} onChange={e=>setNumber(e.target.value)} required/></Field>
        <Field label="Data documento" required><DateInput value={date} onChange={setDate} required/></Field>
        <Field label="Scadenza" required><DateInput value={due} onChange={setDue} required/></Field></div>
      {lines.map((l,i)=><fieldset key={i} className="finance-invoice-line"><legend>Riga {i+1}</legend><Field label="Descrizione" required><input value={l.description} onChange={e=>updateLine(i,'description',e.target.value)} required/></Field><div className="form-grid">
        <Field label="Quantità" required><input type="number" step="any" min="0.000001" value={l.qty} onChange={e=>updateLine(i,'qty',e.target.value)} required/></Field>
        <Field label="Prezzo unitario" required><input type="number" step="any" min="0" value={l.rate} onChange={e=>updateLine(i,'rate',e.target.value)} required/></Field></div>
        {lines.length>1 && <Button variant="ghost" type="button" onClick={()=>setLines(x=>x.filter((_,idx)=>idx!==i))}>Rimuovi riga</Button>}</fieldset>)}
      <Button variant="secondary" type="button" onClick={()=>setLines(x=>[...x,line()])}>Aggiungi riga</Button>
      <div className="form-grid"><Field label="Imposte da documento"><input type="number" step="0.01" min="0" value={tax} onChange={e=>setTax(e.target.value)}/></Field>
        <Field label="Totale documento" required><input type="number" step="0.01" min="0.01" value={total} onChange={e=>setTotal(e.target.value)} required/></Field></div>
    </>}
    {choice==='bind_supplier' && !suppliers.rows && !suppliers.error && <p role="status">Caricamento fornitori…</p>}
    {choice==='bind_supplier' && suppliers.rows && <SearchableSelect label="Fornitore" options={suppliers.rows.map(s=>({value:text(s.name),label:text(s.supplier_name || s.name)}))} value={supplier} onChange={setSupplier} required/>}
    {choice==='create_supplier' && <><SearchableSelect label="Gruppo fornitori" options={options(queue.supplier_groups)} value={group} onChange={setGroup} required/><Field label="Tipo di fornitore"><select value={supplierType} onChange={e=>setSupplierType(e.target.value)}><option value="Company">Società</option><option value="Individual">Persona fisica</option></select></Field></>}
    {choice==='draft' && detail && <>{detail.lines.map((l,i)=><div className="form-grid" key={i}><SearchableSelect label={text(l.description)} options={boot.items.filter(r=>r.is_purchase_item && !r.disabled && !r.is_stock_item).map(valueName)} value={items[i]||''} onChange={v=>setItems(x=>({...x,[i]:v}))} required/><SearchableSelect label={`Categoria della riga ${i+1}`} empty="Usa categoria della fattura" options={expenseAccounts} value={lineCategories[i]||''} onChange={v=>setLineCategories(x=>({...x,[i]:v}))}/></div>)}
      {detail.tax_total>0 && <SearchableSelect label="Tipo di imposta" options={boot.accounts.filter(a=>a.account_type==='Tax'&&!a.is_group&&!a.disabled).map(valueName)} value={taxAccount} onChange={setTaxAccount} required/>}
      <Field label="A chi si riferisce la spesa?"><select value={scope} onChange={e=>setScope(e.target.value)}><option value="Center">Sede del documento</option><option value="Shared">Tutto il centro</option></select></Field>
      {scope==='Shared' && <SearchableSelect label="Gruppo di spese comuni" options={options(queue.shared_cost_centers)} value={shared} onChange={setShared} required/>}</>}
    {(choice==='draft'||choice==='amend') && <><SearchableSelect label="Categoria di spesa" options={expenseAccounts} value={expense} onChange={setExpense} required/><Field label="Scadenza" required><DateInput value={due} onChange={setDue} required/></Field></>}
    {['draft','amend','pay'].includes(choice) && <Field label="Data registrazione" required><DateInput value={date} onChange={setDate} required/></Field>}
    {choice==='pay' && <><Field label="Importo pagato" required><input type="number" min="0.01" step="0.01" value={amount} max={Number((selected?.native as Row)?.outstanding_amount)} onChange={e=>setAmount(e.target.value)} required/></Field><SearchableSelect label="Metodo di pagamento" options={queue.payment_modes.map(v=>({value:v,label:paymentMethodLabel(v,queue.payment_labels)}))} value={mode} onChange={setMode} required/></>}
    <Field label="Motivo dell’operazione" required><textarea value={reason} onChange={e=>setReason(e.target.value)} required maxLength={2000}/></Field>
    <FormError error={suppliers.error || detailError || error}/><Button type="submit" disabled={busy || (choice==='draft' && !detail) || (choice==='bind_supplier' && !supplier)}>Conferma</Button>
  </form></Modal>
}

export function ExpenseConfiguration({center,boot,feedback,onSaved}: Props & {onSaved:(rows:ExpenseCategory[])=>void}) {
  const [editing,setEditing]=useState<ExpenseCategory|'new'|null>(null)
  const [title,setTitle]=useState(''), [enabled,setEnabled]=useState(true), [reason,setReason]=useState('')
  const [showInactive,setShowInactive]=useState(false)
  const {busy,error,run}=useAction(feedback,()=>setEditing(null))
  const rows=boot.expense_categories || []
  const visible=rows.filter(c=>c.active || showInactive)
  const edit=(category:ExpenseCategory|'new')=>{
    setEditing(category); setTitle(category==='new'?'':category.label);setEnabled(category==='new'||category.active);setReason('')
  }
  return <section className="panel finance-panel finance-settings"><div className="section-head"><h2>Categorie di spesa</h2>
    {boot.is_manager && <Button variant="secondary" onClick={()=>edit('new')}>Nuova categoria</Button>}</div>
    <p className="scope-note">Scegli come raggruppare le spese nelle fatture ricevute e nei report economici.</p>
    {rows.some(c=>!c.active) && <label className="check"><input type="checkbox" checked={showInactive} onChange={e=>setShowInactive(e.target.checked)}/> Mostra anche le categorie disattivate</label>}
    {visible.length ? <ul className="finance-catalog">{visible.map(c=><li key={c.name}><span>{c.label} {!c.active && <Chip>Disattivata</Chip>}</span>
      {boot.is_manager && <Button variant="ghost" aria-label={'Modifica '+c.label} onClick={()=>edit(c)}>Modifica</Button>}</li>)}</ul> : <Empty title="Nessuna categoria disponibile" detail="Le categorie attive saranno disponibili per classificare le nuove spese."/>}
    {editing && <Modal title={editing==='new'?'Nuova categoria di spesa':'Modifica categoria di spesa'} onClose={()=>setEditing(null)}><form className="stack" onSubmit={e=>{e.preventDefault();void run(async()=>{
      const rows=await finance<ExpenseCategory[]>('catalog.save_category',{center,title,reason,active:enabled?1:0,
        account:editing==='new'?null:editing.name,modified:editing==='new'?null:editing.modified},true)
      onSaved(rows)
    },'Categoria salvata.')}}>
      <Field label="Nome categoria" required><input value={title} onChange={e=>setTitle(e.target.value)} required maxLength={100}/></Field>
      {editing!=='new' && <Field label="Stato"><select value={enabled?'active':'inactive'} onChange={e=>setEnabled(e.target.value==='active')}><option value="active">Attiva</option><option value="inactive">Disattivata per le nuove spese</option></select></Field>}
      <Field label="Motivo della modifica" required><textarea value={reason} onChange={e=>setReason(e.target.value)} required maxLength={2000}/></Field>
      <FormError error={error}/><Button type="submit" disabled={busy || !title.trim() || !reason.trim()}>Salva categoria</Button>
    </form></Modal>}
  </section>
}
