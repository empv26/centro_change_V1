import { PatientBilling } from './patient_billing'
import { useEffect, useRef, useState } from 'react'
import { type Boot, type FinanceBoot, type Patient, type Row, displayDate, money, ops, finance, requestKey, romeToday, time } from './api'
import { getCached, setCached } from './view_cache'
import { demoPatient, demoText, serviceLabel } from './demo_labels'
import { auditActorName, centerNameFor, closureName, practitionerNameFor, shortSiteFor } from './display_names'
import { AppointmentTimeline } from './appointment_timeline'
import { NoteHistory } from './note_history'
import { PatientAssignments } from './patient_assignments'
import { PatientPackages } from './patient_packages'
import { saveArchive } from './scoped_api'
import { Disclosure, Button, Chip, Empty, Field, FormError, Modal, Metric, DataTable, type Feedback } from './ui'

type Profile = Row & { name: string; modified: string; first_name: string; last_name: string; email: string; mobile: string; phone: string; cc_ts_preference?: string | null; active_assignment: boolean; fiscal_customer?: string | null; fiscal_customer_label?: string | null; fiscal_payer_external?: boolean; billing?: Billing; demo_billing?: boolean }
type History = { appointments: Row[]; truncated: boolean; settlements: Row[]; organizational_notes: Row[]; private_notes: Row[]; packages: Row[]; assignment_events?: Row[]; total_appointments?: number; page?: number; total_pages?: number }
type Billing = {incomplete?:boolean; code:boolean; address:boolean; demo:boolean; shared:boolean; version:string}
function BillingDetails({center,profile,feedback,refresh}:{center:string;profile:Profile;feedback:Feedback;refresh:()=>void}) {
  const [open,setOpen]=useState(false)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const key=useRef(requestKey())
  const missing=profile.billing
  if (!missing || !profile.fiscal_customer) return null
  if (missing.incomplete) return <p className="scope-note">L’indirizzo salvato è incompleto. Fai verificare CAP, comune e paese dell’intestatario.</p>
  if (!missing.address && !missing.code) return <p className="scope-note">Codice fiscale e indirizzo per la fattura presenti.</p>
  const address=(field:string)=>profile.fiscal_payer_external ? '' : String(profile['cc_address_'+field] || '')
  return <>
    <p className="scope-note">Per la fattura occorre completare {[missing.code && 'il codice fiscale',missing.address && 'l’indirizzo'].filter(Boolean).join(' e ')}.</p>
    <Button variant="secondary" onClick={()=>{setOpen(true);setError('')}}>Dati per la fattura</Button>
    {open && <Modal title="Dati per la fattura" onClose={()=>{if(!busy)setOpen(false)}}>
      <form onChange={()=>{key.current=requestKey()}} onSubmit={async e=>{
        e.preventDefault()
        if (busy) return
        const data=Object.fromEntries(new FormData(e.currentTarget))
        setBusy(true);setError('')
        try {
          await ops('profiles.patient_billing_complete',{center,name:profile.name,expected_customer:profile.fiscal_customer,
            version:missing.version,request_key:key.current,...data},true)
          setOpen(false);feedback('Dati per la fattura completati.');refresh()
        } catch(cause) {setError(errorText(cause))} finally {setBusy(false)}
      }}>
        <p>Intestatario <strong>{profile.fiscal_customer_label}</strong></p>
        {missing.demo ? <p>La demo aggiunge solo dati fittizi. I dati già presenti restano invariati.</p> :
          <div className="form-grid">
            {missing.code && <Field label="Codice fiscale" required><input name="code" required minLength={16} maxLength={16} pattern="[a-zA-Z0-9]{16}" /></Field>}
            {missing.address && <>
              <Field label="Via e numero civico" required><input name="street" defaultValue={[address('street'),address('house_number')].join(' ').trim()} required maxLength={140} /></Field>
              <Field label="Comune" required><input name="city" defaultValue={address('city')} required maxLength={100} /></Field>
              <Field label="CAP" required><input name="cap" inputMode="numeric" pattern="[0-9]{5}" defaultValue={address('postal_code')} required maxLength={5} /></Field>
              <Field label="Provincia (sigla)" required><input name="province" pattern="[a-zA-Z]{2}" defaultValue={address('province')} required maxLength={2} /></Field>
            </>}
          </div>}
        {missing.shared && <label><input type="checkbox" name="shared" value="1" required /> Confermo i dati per questo intestatario, collegato a più pazienti.</label>}
        <FormError error={error}/>
        <div className="form-actions">
          <Button type="button" variant="secondary" disabled={busy} onClick={()=>setOpen(false)}>Annulla</Button>
          <Button type="submit" disabled={busy}>{missing.demo ? 'Completa con dati di prova' : 'Salva dati'}</Button>
        </div>
      </form>
    </Modal>}
  </>
}

const patientIdentityPart = (value: unknown) => { const text = String(value ?? '').trim(); return /^(?:CC-(?:HTTP|MVP-POS)-|SYNTHETIC[-_]|PAT-[A-Z0-9-]+$)/i.test(text) ? '' : text }
const tsPreferenceLabel = (value: unknown) => value === 'No Opposition' ? 'Non si oppone alla trasmissione' : value === 'Opposed' ? 'Si oppone alla trasmissione' : 'Informazione non registrata'
const errorText = (cause: unknown) => cause instanceof Error ? cause.message : 'Operazione non riuscita.'

export function PatientDetail({ boot, financeBoot, patient, center, feedback, initialTab, onOpenReport, onClose, onSuccess }: {
  boot: Boot; financeBoot?: FinanceBoot | null; patient: Patient; center: string; feedback: Feedback;
  initialTab?: 'Riepilogo' | 'Sedute' | 'Assegnazioni' | 'Note' | 'Pacchetti' | 'Pagamenti';
  onOpenReport?: (patientId?: string) => void;
  onClose: () => void; onSuccess: () => void
}) {
  const [historyPage, setHistoryPage] = useState(1)
  const detailCacheKey = `patient-detail:${boot.actor?.user || center}:${center}:${patient.name}:p${historyPage}`
  const initialDetail = getCached<{ profile: Profile; history: History }>(detailCacheKey)
  const [profile, setProfile] = useState<Profile | null>(() => initialDetail?.profile ?? null)
  const [history, setHistory] = useState<History | null>(() => initialDetail?.history ?? null)
  const visiblePage = history?.page ?? historyPage
  const [loading, setLoading] = useState(() => !initialDetail)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [draft, setDraft] = useState<Profile | null>(null)
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const saveKey = useRef(requestKey())
  const payerKey = useRef(requestKey())
  const [payerOpen,setPayerOpen] = useState(false)
  const [payerMode,setPayerMode] = useState<'self'|'existing'|'new'>('self')
  const [payerCustomer,setPayerCustomer] = useState('')
  const [payerSearch,setPayerSearch] = useState('')
  const [payerChoices,setPayerChoices] = useState<Array<{name:string;label:string;tax_hint?:string}>>([])
  const [payerFirst,setPayerFirst] = useState('')
  const [payerLast,setPayerLast] = useState('')
  const [payerTaxId,setPayerTaxId] = useState('')
  const [payerReason,setPayerReason] = useState('')
  const [payerBusy,setPayerBusy] = useState(false)
  const [payerError,setPayerError] = useState('')
  const [note, setNote] = useState('')
  const [notePrivate, setNotePrivate] = useState(false)
  const [corrects, setCorrects] = useState<string | null>(null)
  const [noteBusy, setNoteBusy] = useState(false)
  const [appointment, setAppointment] = useState<Row | null>(null)
  const [tsHistory, setTsHistory] = useState<Row[]>([])
  const [tsHistoryError, setTsHistoryError] = useState('')

  useEffect(() => {
    if (!profile || !payerOpen || payerMode !== 'existing') return
    let live = true
    ops<Array<{name:string;label:string;tax_hint?:string}>>('profiles.fiscal_payers',{center,search:payerSearch})
      .then(rows => {if(live) setPayerChoices(rows)})
      .catch(cause => {if(live) setPayerError(errorText(cause))})
    return () => {live = false}
  }, [center,profile,payerOpen,payerMode,payerSearch])
  const canViewPayments = Boolean(
    financeBoot &&
    (!boot.roles.includes('CC Professional') || boot.roles.includes('CC Manager')) &&
    boot.roles.some(r => ['CC Manager', 'CC Secretariat', 'CC Finance', 'CC Accountant'].includes(r))
  )

  const [tab, setTab] = useState<'Riepilogo' | 'Sedute' | 'Assegnazioni' | 'Note' | 'Pacchetti' | 'Pagamenti'>(() => {
    if (initialTab === 'Pagamenti' && canViewPayments) return 'Pagamenti'
    if (initialTab === 'Assegnazioni') return initialTab
    return 'Riepilogo'
  })

  const tabs = canViewPayments
    ? (['Riepilogo', 'Assegnazioni', 'Pagamenti'] as const)
    : (['Riepilogo', 'Assegnazioni'] as const)

  const [events, setEvents] = useState<Row[] | null>(null)
  const [eventsError, setEventsError] = useState('')
  const savedScroll = useRef(0)
  const sourceAppointment = useRef('')
  const backButton = useRef<HTMLButtonElement | null>(null)
  const manager = boot.roles.includes('CC Manager')
  const professional = boot.roles.includes('CC Professional')
  const patientLabel = demoPatient(patient.name, profile?.patient_name ?? patient.patient_name,
    profile?.first_name ?? patient.first_name, profile?.last_name ?? patient.last_name)
  const historical = profile?.active_assignment === false
  const address = profile ? [[profile.cc_address_street,profile.cc_address_house_number],[profile.cc_address_postal_code,profile.cc_address_city,profile.cc_address_province]].map(parts=>parts.filter(Boolean).join(' ')).filter(Boolean).join(', ') : ''

  useEffect(() => {
    let live = true
    const cached = reload === 0 ? getCached<{ profile: Profile; history: History }>(detailCacheKey) : undefined
    setError(''); setAppointment(null); setNote(''); setCorrects(null); setNotePrivate(false); setDraft(null)
    if (cached) {
      setProfile(cached.profile); setHistory(cached.history); setLoading(false)
    } else {
      setLoading(true); setProfile(null); setHistory(null)
    }
    const load = async () => {
      const record = await ops<Profile>('profiles.patient_detail', { center, name: patient.name })
      if (!live) return
      if (!record) throw new Error('Scheda paziente non disponibile.')
      try {
        const activity = await ops<History>('workspace.patient_history', { center, patient: patient.name, page: historyPage, page_length: 50 })
        if (!live) return
        setProfile(record)
        setHistory(activity)
        setError('')
        setCached(detailCacheKey, { profile: record, history: activity })
      } catch (historyCause) {
        if (!live) return
        setProfile(record)
        setHistory(null)
        setError(errorText(historyCause))
      }
    }
    load().catch(cause => { if (live) { setProfile(null); setHistory(null); setError(errorText(cause)) } })
      .finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [center, patient.name, reload, historyPage, detailCacheKey])

  useEffect(() => {
    if (!manager || !profile) return
    let live = true
    setTsHistory([]); setTsHistoryError('')
    ops<Row[]>('profiles.patient_ts_history', {center, name: patient.name}).then(rows => { if (!Array.isArray(rows)) throw new Error('Storico TS non disponibile'); if (live) setTsHistory(rows) }).catch(cause => { if (live) setTsHistoryError(errorText(cause)) })
    return () => { live = false }
  }, [center, patient.name, profile, manager])

  useEffect(() => {
    if (!appointment) return
    let live = true
    setEvents(null); setEventsError('')
    ops<Row[]>('workspace.appointment_events', { appointment: appointment.name })
      .then(result => { if (live) setEvents(result) })
      .catch(cause => { if (live) setEventsError(errorText(cause)) })
    return () => { live = false }
  }, [appointment])

  useEffect(() => {
    if (!appointment) return
    const drawer = document.querySelector<HTMLElement>('.patient-detail-page')
    if (drawer) drawer.scrollTop = 0
    backButton.current?.focus()
  }, [appointment])

  const openAppointment = (row: Row, button: HTMLButtonElement) => {
    savedScroll.current = button.closest<HTMLElement>('.patient-detail-page')?.scrollTop ?? 0
    sourceAppointment.current = String(row.name)
    setAppointment(row)
  }
  const returnToPatient = () => {
    setAppointment(null)
    requestAnimationFrame(() => {
      const drawer = document.querySelector<HTMLElement>('.patient-detail-page')
      if (drawer) drawer.scrollTop = savedScroll.current
      Array.from(drawer?.querySelectorAll<HTMLButtonElement>('button[data-appointment]') ?? [])
        .find(button => button.dataset.appointment === sourceAppointment.current)?.focus({ preventScroll: true })
    })
  }

  const refresh = () => { setReload(value => value + 1); onSuccess() }
  const savePayer = async () => {
    if (!profile || !payerReason.trim()) return
    setPayerBusy(true);setPayerError('')
    try {
      const fiscal = payerMode === 'existing' ? {payer_customer:payerCustomer}
        : payerMode === 'new' ? {payer_first_name:payerFirst,payer_last_name:payerLast,payer_tax_id:payerTaxId}
        : {}
      await ops('profiles.patient_fiscal_payer_save',{
        center,name:patient.name,payer_mode:payerMode,expected_version:profile.modified,
        request_key:payerKey.current,reason:payerReason.trim(),...fiscal
      },true)
      setPayerOpen(false);feedback('Intestatario fiscale aggiornato.');refresh()
    } catch(cause){setPayerError(errorText(cause))}
    finally{setPayerBusy(false)}
  }
  const save = async () => {
    if (!profile || !draft || !reason.trim()) return
    setSaving(true); setError('')
    try {
      await saveArchive(center, 'Patient', profile, draft, reason.trim(), saveKey.current)
      setDraft(null); feedback('Scheda paziente salvata.'); refresh()
    } catch (cause) { setError(errorText(cause)); feedback(errorText(cause), true) }
    finally { setSaving(false) }
  }
  const addNote = async () => {
    if (!note.trim()) return
    setNoteBusy(true); setError('')
    try {
      await ops('notes.add_note', { patient: patient.name, center, content: note.trim(), private: notePrivate ? 1 : 0, corrects }, true)
      setNote(''); setCorrects(null); setNotePrivate(false); feedback(corrects ? 'Rettifica registrata.' : 'Nota registrata.'); refresh()
    } catch (cause) { setError(errorText(cause)); feedback(errorText(cause), true) }
    finally { setNoteBusy(false) }
  }
  const correct = (row: Row, privateNote: boolean) => { setCorrects(String(row.name)); setNote(String(row.content ?? '')); setNotePrivate(privateNote) }

  const hasKnownName = Boolean(profile || patient.patient_name || patient.first_name || patient.last_name)
  const header = <header className="patient-page-header"><button type="button" className="patient-back" onClick={onClose}>← Torna ai pazienti</button><h1>{appointment ? 'Dettaglio seduta' : hasKnownName ? patientLabel : 'Scheda paziente'}{!appointment && boot.centers.length > 1 && <span className="site-pill" title={centerNameFor(center, boot.centers)}>{shortSiteFor(center, boot.centers)}</span>}</h1></header>
  if (!profile) return <article className="patient-detail-page">
    {header}
    {loading && <p className="panel-loading" role="status">Caricamento scheda paziente…</p>}
    {error && <p className="inline-error" role="alert">{error}</p>}
  </article>
  return <><article className="patient-detail-page" data-active-tab={tab}>
    {header}
    {!appointment && <nav className="patient-page-tabs" aria-label="Sezioni della scheda paziente">{tabs.map(next => <button type="button" key={next} aria-current={tab === next ? 'page' : undefined} onClick={() => setTab(next)}>{next}</button>)}</nav>}
    {appointment ? <section className="detail-section patient-appointment-detail">
      <button ref={backButton} className="patient-back" type="button" onClick={returnToPatient}>← Torna alla scheda paziente</button>
      <h3>{serviceLabel(appointment.cc_service_label) || 'Seduta'}</h3>
      <dl className="property-list">
        <div><dt>Paziente</dt><dd>{patientLabel}</dd></div>
        <div><dt>Data e ora</dt><dd>{displayDate(appointment.appointment_date)} · {time(appointment.appointment_time)}</dd></div>
        <div><dt>Professionista</dt><dd>{practitionerNameFor(String(appointment.practitioner ?? ''), boot.practitioners, String(appointment.practitioner_name ?? ''))}</dd></div>
        <div><dt>Stato</dt><dd>{closureName(appointment.cc_closure_state)}</dd></div>
      </dl>
      <h3>Eventi della seduta</h3>
      {eventsError && <p className="inline-error" role="alert">{eventsError}</p>}
      {!events && !eventsError && <p role="status">Caricamento eventi…</p>}
      {events && <AppointmentTimeline rows={events} paymentLabels={boot.payment_labels} />}
    </section> : <>
    {error && <p className="inline-error" role="alert">{error}</p>}
    {profile && <section className="detail-section patient-tab-summary"><h3>Anagrafica</h3>{historical && <p className="scope-note" role="status">Questa scheda è in archivio. Per usarla di nuovo, assegna il paziente alla sede.</p>}<dl className="property-list"><div><dt>Nome</dt><dd>{patientIdentityPart(profile.first_name) || '—'}</dd></div><div><dt>Cognome</dt><dd>{patientIdentityPart(profile.last_name) || '—'}</dd></div>{address && <div><dt>Indirizzo di residenza</dt><dd>{address}</dd></div>}<div><dt>Email</dt><dd>{profile.email || '—'}</dd></div><div><dt>Telefono</dt><dd>{profile.phone || '—'}</dd></div><div><dt>Cellulare</dt><dd>{profile.mobile || '—'}</dd></div>{manager && <div><dt>Intestatario fiscale</dt><dd>{profile.fiscal_customer_label || 'Da collegare'}</dd></div>}{manager && <div><dt>Preferenza per il Sistema Tessera Sanitaria</dt><dd>{tsPreferenceLabel(profile.cc_ts_preference)}</dd></div>}</dl>{manager && <p className="scope-note">La preferenza del paziente non cambia le scelte sulle singole spese. Nessun invio.</p>}{manager && <Disclosure summary="Storico preferenza TS">{tsHistoryError && <p className="inline-error" role="alert">{tsHistoryError}</p>}{tsHistory.map((event, index) => <p key={index}>{displayDate(event.event_time)} · {auditActorName(event.actor)}: {tsPreferenceLabel(event.before)} → {tsPreferenceLabel(event.after)}</p>)}{!tsHistoryError && !tsHistory.length && <p>Nessuna variazione registrata.</p>}</Disclosure>}{manager && !historical && <div className="button-group"><Button variant="secondary" onClick={() => { saveKey.current = requestKey(); setDraft({ ...profile, first_name: patientIdentityPart(profile.first_name), last_name: patientIdentityPart(profile.last_name) }); setReason(''); setError('') }}>Modifica scheda</Button><Button variant="secondary" onClick={() => {
  payerKey.current=requestKey();setPayerMode(profile.fiscal_payer_external?'existing':'self')
  setPayerCustomer(profile.fiscal_customer||'');setPayerReason('');setPayerError('');setPayerOpen(true)
}}>Modifica intestatario fiscale</Button></div>}
    {manager && !historical && <BillingDetails key={JSON.stringify([center,profile.name,profile.fiscal_customer,profile.billing])} center={center} profile={profile} feedback={feedback} refresh={refresh} />}
    </section>}
    {profile && <div className="patient-tab-assignments"><PatientAssignments boot={boot} patient={patient.name} center={center} feedback={feedback} onSuccess={refresh} /></div>}
    {history && <><section className="detail-section patient-tab-sessions"><h3>Sedute {history.total_appointments ? `(${history.total_appointments})` : ''}</h3>
      {history.total_pages && history.total_pages > 1 ? (
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '12px' }}>
          <Button variant="secondary" disabled={visiblePage <= 1} onClick={() => setHistoryPage(visiblePage - 1)}>Precedente</Button>
          <span style={{ fontSize: '13px', color: '#64748b' }}>Pagina {visiblePage} di {history.total_pages}</span>
          <Button variant="secondary" disabled={visiblePage >= history.total_pages} onClick={() => setHistoryPage(visiblePage + 1)}>Successiva</Button>
        </div>
      ) : null}
      {history.truncated && !history.total_pages && <p className="scope-note">Mostrate le prime 100 sedute.</p>}
      {history.appointments.length ? history.appointments.map(row => <button className="patient-history-item" type="button" data-appointment={String(row.name)} key={String(row.name)} onClick={event => openAppointment(row, event.currentTarget)}><strong>{displayDate(row.appointment_date)} · {time(row.appointment_time)} · {serviceLabel(row.cc_service_label) || 'Seduta'}</strong><small>{closureName(row.cc_closure_state)} · {practitionerNameFor(String(row.practitioner ?? ''), boot.practitioners, String(row.practitioner_name ?? ''))}</small><span>Apri eventi</span></button>) : <p className="scope-note">Nessuna seduta nel centro.</p>}</section>
      <section className="detail-section patient-tab-assignments"><h3>Storico delle assegnazioni</h3>{history.assignment_events?.length ? <div className="timeline">{history.assignment_events.map((row, index) => <article key={index} className="note"><strong>{row.active ? 'Assegnazione attivata' : 'Assegnazione revocata'} · {practitionerNameFor(String(row.practitioner ?? ''), boot.practitioners)}</strong><small>{displayDate(row.event_time)}</small><Disclosure summary="Dettagli dell’evento"><p>Operatore: {auditActorName(row.actor)}</p><p>Motivo: {String(row.reason ?? '—')}</p></Disclosure></article>)}</div> : <p className="scope-note">Nessun evento di assegnazione disponibile.</p>}</section>
      <section className="detail-section patient-tab-notes"><h3>Note organizzative</h3><NoteHistory rows={history.organizational_notes} onCorrect={historical ? undefined : row => correct(row, false)} />{professional && <><h3>Note professionali riservate</h3><NoteHistory rows={history.private_notes} privateNotes onCorrect={historical ? undefined : row => correct(row, true)} /></>}{!historical && <form onSubmit={event => { event.preventDefault(); void addNote() }}><h3>{corrects ? `Rettifica di una nota ${notePrivate ? 'professionale riservata' : 'organizzativa'}` : 'Nuova nota'}</h3>{!corrects && professional && <fieldset className="note-kind"><legend>Tipo di nota</legend><label><input type="radio" name="note-kind" checked={!notePrivate} onChange={() => setNotePrivate(false)} /> Organizzativa</label><label><input type="radio" name="note-kind" checked={notePrivate} onChange={() => setNotePrivate(true)} /> Professionale riservata</label></fieldset>}<p className="scope-note" role="status">{notePrivate ? 'La nota riservata è visibile soltanto al professionista autorizzato.' : 'La nota organizzativa è visibile ai ruoli autorizzati nel centro.'} {corrects ? 'La rettifica conserva il tipo e la versione precedente nello storico.' : 'Per correggere una nota salvata, usa Rettifica.'}</p><Field label={corrects ? 'Testo della rettifica' : 'Testo della nota'} required><textarea value={note} onChange={event => setNote(event.target.value)} required maxLength={100000} /></Field><FormError error={error} /><div className="form-actions">{corrects && <Button type="button" variant="secondary" onClick={() => { setCorrects(null); setNote(''); setNotePrivate(false) }}>Annulla rettifica</Button>}<Button type="submit" disabled={noteBusy || !note.trim()}>{noteBusy ? 'Salvataggio…' : corrects ? 'Registra rettifica' : 'Aggiungi nota'}</Button></div></form>}</section>
      <div className="patient-tab-packages"><PatientPackages boot={boot} patient={patient.name} center={center} packages={history.packages} feedback={feedback} onSuccess={refresh} readOnly={historical} /></div>
    </>}
    {canViewPayments && (tab === 'Riepilogo' || tab === 'Pagamenti') && <section className="detail-section" aria-label="Situazione economica del paziente">
      <PatientBilling patient={patient.name} center={center} canWrite={Boolean(financeBoot?.can_write)} feedback={feedback} onChange={refresh} />
      {onOpenReport && <Button variant="secondary" onClick={() => onOpenReport(patient.name)}>Report del paziente</Button>}
    </section>}
    </>}
  </article>{draft && <Modal title="Modifica paziente" onClose={() => setDraft(null)}><form onSubmit={event => { event.preventDefault(); void save() }}><Field label="Nome" required><input required value={draft.first_name ?? ''} onChange={event => { saveKey.current = requestKey(); setDraft({ ...draft, first_name: event.target.value }) }} /></Field><Field label="Cognome"><input value={draft.last_name ?? ''} onChange={event => { saveKey.current = requestKey(); setDraft({ ...draft, last_name: event.target.value }) }} /></Field><Field label="Email"><input type="email" value={draft.email ?? ''} onChange={event => { saveKey.current = requestKey(); setDraft({ ...draft, email: event.target.value }) }} /></Field><Field label="Cellulare"><input type="tel" value={draft.mobile ?? ''} onChange={event => { saveKey.current = requestKey(); setDraft({ ...draft, mobile: event.target.value }) }} /></Field><Field label="Telefono"><input type="tel" value={draft.phone ?? ''} onChange={event => { saveKey.current = requestKey(); setDraft({ ...draft, phone: event.target.value }) }} /></Field><Field label="Preferenza per il Sistema Tessera Sanitaria"><select value={draft.cc_ts_preference ?? ''} onChange={event => { saveKey.current = requestKey(); setDraft({ ...draft, cc_ts_preference: event.target.value }) }}><option value="">Informazione non registrata</option><option value="No Opposition">Non si oppone alla trasmissione</option><option value="Opposed">Si oppone alla trasmissione</option></select></Field><Field label="Motivo" required><textarea required maxLength={500} value={reason} onChange={event => { saveKey.current = requestKey(); setReason(event.target.value) }} /></Field><FormError error={error} /><div className="form-actions"><Button type="button" variant="secondary" onClick={() => setDraft(null)}>Annulla</Button><Button type="submit" disabled={saving}>{saving ? 'Salvataggio…' : 'Salva'}</Button></div></form></Modal>}{payerOpen && <Modal title="Intestatario fiscale" onClose={() => setPayerOpen(false)}><form onSubmit={e => {e.preventDefault();void savePayer()}}>
  <p className="scope-note">Puoi cambiare intestatario anche dopo il solo primo colloquio gratuito. Una prenotazione a pagamento o un documento economico bloccano la modifica in entrambe le sedi.</p>
  <fieldset className="payer-options">
    <legend>Chi è l'intestatario fiscale?</legend>
    <label><input type="radio" name="edit-payer-mode" checked={payerMode==='self'} onChange={() => {setPayerMode('self');payerKey.current=requestKey()}} /> Il paziente stesso</label>
    <label><input type="radio" name="edit-payer-mode" checked={payerMode==='existing'} onChange={() => {setPayerMode('existing');payerKey.current=requestKey()}} /> Un'altra persona già registrata</label>
    <label><input type="radio" name="edit-payer-mode" checked={payerMode==='new'} onChange={() => {setPayerMode('new');payerKey.current=requestKey()}} /> Una nuova persona</label>
  </fieldset>
  {payerMode==='existing' && <>
    <Field label="Cerca intestatario"><input value={payerSearch} onChange={e => {setPayerSearch(e.target.value);payerKey.current=requestKey()}} /></Field>
    <Field label="Seleziona intestatario fiscale" required><select required value={payerCustomer} onChange={e => {setPayerCustomer(e.target.value);payerKey.current=requestKey()}}><option value="">Seleziona una persona</option>{payerChoices.map(row => <option value={row.name} key={row.name}>{row.label}{row.tax_hint?' · '+row.tax_hint:''}</option>)}</select></Field>
  </>}
  {payerMode==='new' && <>
    <Field label="Nome intestatario" required><input required maxLength={140} value={payerFirst} onChange={e => {setPayerFirst(e.target.value);payerKey.current=requestKey()}} /></Field>
    <Field label="Cognome intestatario" required><input required maxLength={140} value={payerLast} onChange={e => {setPayerLast(e.target.value);payerKey.current=requestKey()}} /></Field>
    {!profile?.demo_billing && <Field label="Codice fiscale intestatario" required><input required maxLength={16} minLength={16} value={payerTaxId} onChange={e => {setPayerTaxId(e.target.value);payerKey.current=requestKey()}} /></Field>}
  </>}
  <Field label="Motivo della modifica" required><textarea required value={payerReason} onChange={e => {setPayerReason(e.target.value);payerKey.current=requestKey()}} maxLength={500} /></Field>
  <FormError error={payerError} />
  <div className="form-actions"><Button type="button" variant="secondary" onClick={() => setPayerOpen(false)}>Annulla</Button><Button type="submit" disabled={payerBusy || !payerReason.trim() || (payerMode==='existing'&&!payerCustomer) || (payerMode==='new'&&(!payerFirst.trim()||!payerLast.trim()||(!profile?.demo_billing&&!payerTaxId.trim())))}>{payerBusy?'Salvataggio…':'Salva intestatario'}</Button></div>
</form></Modal>}</>
}
