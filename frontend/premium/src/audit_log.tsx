import { useEffect, useState } from 'react'
import dayjs from 'dayjs'
import { type Row, call, displayDate, romeToday } from './api'
import { getCached, setCached } from './view_cache'
import { Disclosure, type Feedback, Button, DataTable, DateInput, Field, Heading } from './ui'
import { auditActorName } from './display_names'

const labels: Record<string, string> = {
  APPOINTMENT_BOOKED: 'Prenotazione creata', APPOINTMENT_RESCHEDULED: 'Prenotazione spostata',
  SESSION_CANCELLED: 'Seduta cancellata', SESSION_CLOSED: 'Seduta chiusa',
  SESSION_REOPENED: 'Seduta riaperta', ORGANIZATIONAL_NOTE_CREATED: 'Nota organizzativa registrata',
  PRIVATE_NOTE_CREATED: 'Nota professionale registrata', PACKAGE_ISSUED: 'Pacchetto emesso',
  CENTER_MEMBERSHIP: 'Appartenenza al centro', PRACTITIONER_STATE: 'Stato professionista', PATIENT_ASSIGNMENT: 'Assegnazione paziente',
  RECEIPT_POSTED: 'Pagamento registrato', PROFESSIONAL_RULE_CONFIGURED: 'Regola compenso configurata',
  SCHEDULE_CHANGED: 'Orario aggiornato', ABSENCE_CREATED: 'Assenza registrata',
  ABSENCE_CANCELLED: 'Assenza annullata', SESSION_AUTO_LOCKED: 'Chiusura seduta bloccata automaticamente',
  SESSION_LATE_COMPLETED: 'Chiusura tardiva seduta',
  PATIENT_INTAKE_CREATED: 'Paziente registrato', PRINCIPAL_REPLACED: 'Account professionista sostituito',
  CENTER_OPERATIONAL_STATE: 'Stato della seduta del centro aggiornato',
  PREMIUM_MASTER_CREATED: 'Scheda archivio creata', PREMIUM_MASTER_UPDATED: 'Scheda archivio aggiornata',
  OPERATIONAL_SETTLEMENT: 'Incasso operativo registrato', ECONOMIC_WAIVER: 'Deroga economica registrata',
  PAYMENT_AGREEMENT_RECORDED: 'Accordo di pagamento registrato', PAYMENT_BLOCK_NOTIFIED: 'Blocco pagamento notificato',
  PAYMENT_BLOCK_OVERRIDDEN: 'Deroga al blocco pagamento registrata',
  NOTIFICATION_RETRY: 'Notifica ritentata', BOOKING_CONFIRMATION_RETRIED: 'Conferma prenotazione ritentata',
  BOOKING_CONFIRMATION_FAILED: 'Conferma prenotazione non riuscita', BOOKING_CONFIRMATION_SIMULATED: 'Conferma prenotazione simulata',
  RECEIVABLE_DRAFTED: 'Fattura paziente preparata', RECEIVABLE_SUBMITTED: 'Fattura paziente confermata',
  RECEIVABLE_AMENDED: 'Fattura paziente rettificata', RECEIVABLE_CANCELLED: 'Fattura paziente annullata',
  PAYABLE_DRAFT_REVIEWED: 'Fattura fornitore rivista', PAYABLE_SUBMITTED: 'Fattura fornitore confermata',
  PAYABLE_AMENDED: 'Fattura fornitore rettificata', PAYABLE_CANCELLED: 'Fattura fornitore annullata',
  BANK_MOVEMENT_IMPORTED: 'Movimento bancario importato', BANK_MOVEMENT_RECONCILED: 'Movimento bancario riconciliato',
  BANK_MOVEMENT_CANCELLED: 'Movimento bancario annullato',
  ADMIN_EXCEPTION_DETECTED: 'Condizione amministrativa rilevata', ADMIN_EXCEPTION_MANAGED: 'Condizione amministrativa gestita',
  ADMIN_EXCEPTION_REFRESHED: 'Condizione amministrativa aggiornata', ADMIN_EXCEPTION_AUTO_CLOSED: 'Condizione amministrativa chiusa automaticamente',
  PROFESSIONAL_EXPECTATION_OVERRIDDEN: 'Compenso professionista rettificato', PROFESSIONAL_INVOICE_COMPARED: 'Fattura professionista confrontata',
  PROFESSIONAL_SUPPLIER_MAPPED: 'Fornitore professionista collegato', PROFESSIONAL_UNPAID_THRESHOLD_CONFIGURED: 'Soglia insoluti professionista configurata',
  PATIENT_CUSTOMER_MAPPED: 'Intestatario fiscale collegato', CENTER_BANK_CONFIGURED: 'Conto bancario del centro configurato',
  ACCOUNTING_CENTER_MAPPED: 'Centro contabile collegato', INCOMING_SUPPLIER_MAPPED: 'Fornitore fattura in ingresso collegato',
  INCOMING_XML_RETAINED: 'XML fattura in ingresso conservato', FINANCIAL_DOCUMENT_ATTACHED: 'Documento finanziario allegato',
  FISCAL_PAYLOAD_PREPARED: 'Dati fiscali preparati', ECONOMIC_SOURCE_CAPTURED: 'Prestazione registrata',
  CREDIT_DRAFTED: 'Nota di credito preparata', SUPPLIER_PAYMENT_POSTED: 'Pagamento fornitore registrato',
  SDI_SIMULATED_QUEUED: 'Invio SdI simulato accodato', SDI_SIMULATED_RESULT: 'Esito SdI simulato registrato',
  SDI_SIMULATED_INBOUND_RETAINED: 'Risposta SdI simulata conservata',
  TS_SIMULATED_SUBMITTED: 'Invio TS simulato registrato', TS_SIMULATED_RESULT: 'Esito TS simulato registrato',
  TS_SYNTHETIC_INPUT_REVIEWED: 'Dati TS sintetici rivisti', PUBLIC_FIRST_MEETING_ASSIGNMENT: 'Primo incontro assegnato',
  PUBLIC_FIRST_MEETING_MODE: 'Modalità del primo incontro registrata',
  PUBLIC_FIRST_MEETING_POTENTIAL_DUPLICATE: 'Anagrafica da verificare per il primo incontro',
  BOOKING_CONFIRMATION_QUEUED: 'Conferma del primo incontro preparata',
  EXPENSE_ACCOUNT_CONFIGURED: 'Categoria di spesa aggiornata'
}
const eventName = (value: unknown) => labels[String(value)] ?? 'Modifica registrata'
const systemReasons: Record<string, string> = {
  '07:00 local cutoff catch-up': 'Chiusura automatica alla scadenza delle 07:00 (ora di Roma)',
  'Scheduled administrative condition reconciliation': 'Verifica automatica delle condizioni amministrative',
  'Scheduled payment-rule catch-up': 'Verifica automatica delle regole di pagamento'
}
const publicBookingActor = 'cc-public-booking-service@example.invalid'
const publicBookingReasons: Record<string, string> = {
  'First-meeting ingress': 'Richiesta di primo incontro ricevuta dal modulo pubblico',
  'First-meeting confirmation': 'Gestione della conferma del primo incontro',
  'First-meeting confirmation stored without dispatch': 'Conferma del primo incontro conservata senza invio',
  'First-meeting confirmation enqueued for dispatch': 'Conferma del primo incontro in attesa di invio',
  'Segreteria triage required: public first meeting with existing email identity': 'Email già presente. La segreteria deve verificare l’anagrafica.'
}
const reasonName = (row: Row) => {
  const raw = String(row.reason ?? '—'), event = String(row.event_type ?? '')
  const noteType = event === 'ORGANIZATIONAL_NOTE_CREATED' ? 'organizzativa' : event === 'PRIVATE_NOTE_CREATED' ? 'professionale riservata' : ''
  if (noteType && raw === 'Protected note entry') return `Registrazione di nota ${noteType}`
  if (noteType && raw === 'Protected note revision') return `Rettifica di nota ${noteType}`
  if (row.actor === publicBookingActor) return publicBookingReasons[raw] ?? raw
  if (String(row.actor) === 'cc-automation-service@example.invalid') return systemReasons[raw] ?? raw
  return raw
}
const referenceKinds: Record<string, string> = {
  'Patient Appointment': 'Seduta', 'CC Center Membership': 'Accesso alla sede',
  'CC Economic Source': 'Prestazione', 'CC Operational Receipt': 'Incasso',
  'CC Center Service': 'Servizio della sede', 'Healthcare Practitioner': 'Professionista', 'Practitioner Schedule': 'Orario professionista', 'Practitioner Availability': 'Assenza professionista',
  'Patient': 'Paziente', 'CC Administrative Exception': 'Segnalazione amministrativa',
  'CC Protected Note': 'Nota', 'CC Patient Assignment': 'Assegnazione paziente',
  'Sales Invoice': 'Fattura', 'Purchase Invoice': 'Fattura ricevuta', 'Payment Entry': 'Pagamento'
}
const referenceLabel = (row: Row) => {
  const name = String(row.reference_name || '')
  const kind = String(row.reference_doctype || '')
  if (['Sales Invoice', 'Purchase Invoice'].includes(kind)) return name || '—'
  if (kind === 'Payment Entry') return /^ACC-PAY-/i.test(name) ? 'Pagamento registrato' : (name || 'Pagamento')
  if (row.event_type === 'CENTER_MEMBERSHIP') return 'Accesso alla sede'
  if (row.event_type === 'EXPENSE_ACCOUNT_CONFIGURED') {
    const title = parse(row.after_state).label || parse(row.before_state).label
    return typeof title === 'string' && title.trim() ? title : 'Categoria di spesa'
  }
  if (kind === 'CC Booking Confirmation') return 'Conferma del primo incontro'
  if (!name || /^SYNTHETIC[-_ ]|^CC-HTTP-|^CC-[a-f0-9]{8,}$|^HLC-APP-|^ACC-PAY-|^[a-z0-9]{10}$|^[a-f0-9]{24,}$/i.test(name))
    return referenceKinds[kind] || 'Scheda collegata'
  return name
}
const authorLabel = (value: unknown) => value === publicBookingActor ? 'Prenotazione pubblica' : value === 'Administrator' ? 'Amministratore' : auditActorName(value)
const eventStamp = (value: unknown) => {
  const raw = String(value ?? '')
  return raw ? `${displayDate(raw)}${raw.length >= 16 ? ' · ' + raw.slice(11, 16) : ''}` : 'Data non disponibile'
}
const parse = (value: unknown): Row => {
  try { const parsed = JSON.parse(String(value ?? '{}')); return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Row : {} }
  catch { return {} }
}

interface ScheduleSlot {
  day: string
  from_time: string
  to_time: string
}

const dayOrder = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const dayNamesItalian: Record<string, string> = {
  Monday: 'Lunedì',
  Tuesday: 'Martedì',
  Wednesday: 'Mercoledì',
  Thursday: 'Giovedì',
  Friday: 'Venerdì',
  Saturday: 'Sabato',
  Sunday: 'Domenica'
}

const parseSlots = (val: unknown): ScheduleSlot[] | null => {
  if (val == null || val === '') return []
  let arr: unknown = val
  if (typeof val === 'string') {
    try { arr = JSON.parse(val) }
    catch { return null }
  }
  if (!Array.isArray(arr)) return null
  const valid: ScheduleSlot[] = []
  for (const item of arr) {
    if (item && typeof item === 'object') {
      const row = item as Record<string, unknown>
      const day = String(row.day ?? '').trim()
      const from = String(row.from_time ?? '').trim()
      const to = String(row.to_time ?? '').trim()
      if (day) {
        valid.push({
          day,
          from_time: from.length >= 5 ? from.slice(0, 5) : from,
          to_time: to.length >= 5 ? to.slice(0, 5) : to
        })
      }
    }
  }
  return valid
}

const groupSlotsByDay = (slots: ScheduleSlot[]): Record<string, string[]> => {
  const map: Record<string, string[]> = {}
  for (const slot of slots) {
    if (!map[slot.day]) map[slot.day] = []
    const formatted = slot.from_time && slot.to_time ? `${slot.from_time} – ${slot.to_time}` : (slot.from_time || '—')
    map[slot.day].push(formatted)
  }
  for (const day of Object.keys(map)) {
    map[day].sort()
  }
  return map
}

interface ScheduleDayChange {
  day: string
  dayItalian: string
  beforeText: string
  afterText: string
}

const diffSchedule = (beforeSlots: ScheduleSlot[] | null, afterSlots: ScheduleSlot[] | null) => {
  if (beforeSlots === null || afterSlots === null) {
    return { changes: [] as ScheduleDayChange[], status: 'malformed' as const }
  }
  if (beforeSlots.length === 0 && afterSlots.length === 0) {
    return { changes: [] as ScheduleDayChange[], status: 'empty' as const }
  }

  const beforeGroup = groupSlotsByDay(beforeSlots)
  const afterGroup = groupSlotsByDay(afterSlots)

  const allDaysSet = new Set([...Object.keys(beforeGroup), ...Object.keys(afterGroup)])
  const allDays = Array.from(allDaysSet).sort((a, b) => {
    const idxA = dayOrder.indexOf(a)
    const idxB = dayOrder.indexOf(b)
    return (idxA !== -1 ? idxA : 99) - (idxB !== -1 ? idxB : 99)
  })

  const changes: ScheduleDayChange[] = []
  for (const day of allDays) {
    const bSlots = beforeGroup[day] || []
    const aSlots = afterGroup[day] || []
    const bStr = bSlots.join(', ')
    const aStr = aSlots.join(', ')
    if (bStr !== aStr) {
      changes.push({
        day,
        dayItalian: dayNamesItalian[day] || day,
        beforeText: bStr || 'Nessuna fascia oraria',
        afterText: aStr || 'Nessuna fascia oraria'
      })
    }
  }

  if (changes.length === 0) {
    return { changes: [] as ScheduleDayChange[], status: 'identical' as const }
  }

  return { changes, status: 'ok' as const }
}
const words: Record<string, string> = { appointment: 'seduta', patient: 'paziente', practitioner: 'professionista', center: 'centro', time: 'ora', date: 'data', paid: 'pagata', economic: 'economico', closure: 'chiusura', state: 'stato', status: 'stato', service: 'servizio', price: 'prezzo', currency: 'valuta', reason: 'motivo', duration: 'durata', package: 'pacchetto', supplier: 'fornitore', amount: 'importo', previous: 'precedente', new: 'nuovo' }
const fieldLabels: Record<string, string> = {
  appointment_time: 'Ora seduta',
  appointment_date: 'Data seduta',
  start_date: 'Data inizio',
  end_date: 'Data fine',
  start_time: 'Ora inizio',
  end_time: 'Ora fine',
  from_time: 'Ora inizio',
  to_time: 'Ora fine',
  docstatus: 'Stato del documento', label: 'Nome', mode: 'Modalità', director: 'Direttore',
  cc_price_snapshot: 'Tariffa della seduta', cc_currency_snapshot: 'Valuta', cc_service_label: 'Servizio',
  duration: 'Durata in minuti', price: 'Prezzo', state: 'Stato',
  amount_cents: 'Importo in centesimi', active: 'Attivo', enabled: 'Abilitato',
  payment_method: 'Metodo di pagamento', owner: 'Autore', name: 'Riferimento',
  from_state: 'Stato precedente', to_state: 'Nuovo stato', note_type: 'Tipo di nota'
}
const label = (key: string, event: string) => {
  const lower = key.toLowerCase()
  if (event === 'CENTER_MEMBERSHIP' && lower === 'active') return 'Stato appartenenza'
  if (fieldLabels[lower]) return fieldLabels[lower]
  if (fieldLabels[key]) return fieldLabels[key]
  return key.split('_').map(word => words[word.toLowerCase()] ?? word).join(' ')
}
const textValue = (key: string, value: unknown, event: string, present: boolean) => {
  if (!present) return 'Non registrato'
  if (value == null || value === '') return 'Non indicato'
  if (key.toLowerCase() === 'docstatus') {
    const num = Number(value)
    if (num === 0) return 'Bozza'
    if (num === 1) return 'Confermato'
    if (num === 2) return 'Annullato'
  }
  if (event === 'CENTER_MEMBERSHIP' && key.toLowerCase() === 'active' && [0, 1, '0', '1', true, false].includes(value as never))
    return Number(value) === 1 ? 'Attivo' : 'Disattivo'
  if (typeof value === 'boolean') return value ? 'Sì' : 'No'
  if (typeof value === 'object') return 'Dati registrati: vedi dettagli tecnici'
  const text = String(value)
  if (key === 'mode' && event.startsWith('PUBLIC_FIRST_MEETING_'))
    return text === 'sede' ? 'In sede' : text === 'online' ? 'Online' : text
  if (key === 'state' && event.startsWith('BOOKING_CONFIRMATION_')) {
    const states: Record<string, string> = {Pending: 'In attesa', 'Simulated Sent': 'Invio simulato', Failed: 'Non riuscita', Sent: 'Inviata'}
    return states[text] ?? 'Stato da verificare'
  }
  if (key.includes('time') && /^\d\d:\d\d:\d\d$/.test(text)) return text.slice(0, 5)
  if (key.includes('date') && /^\d{4}-\d\d-\d\d/.test(text)) return displayDate(text)
  return text
}

export function AuditLog({ feedback }: { feedback: Feedback }) {
  const [start, setStart] = useState(dayjs(romeToday()).startOf('month').format('YYYY-MM-DD'))
  const [end, setEnd] = useState(romeToday())
  const [reference, setReference] = useState('')
  const [query, setQuery] = useState('')
  const [offset, setOffset] = useState(0)
  const auditCacheKey = `audit:${start}:${end}:${query}:${offset}`
  const initialAudit = getCached<{ events: Row[]; has_more: boolean }>(auditCacheKey)
  const [rows, setRows] = useState<Row[]>(() => initialAudit?.events ?? [])
  const [hasMore, setHasMore] = useState(() => Boolean(initialAudit?.has_more))
  const [selected, setSelected] = useState<Row | null>(null)
  const [scope, setScope] = useState<'staff' | 'all' | 'system'>('staff')
  const [loading, setLoading] = useState(() => !initialAudit)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    const cached = getCached<{ events: Row[]; has_more: boolean }>(auditCacheKey)
    if (cached) {
      setRows(cached.events); setHasMore(cached.has_more); setError(''); setLoading(false)
    } else {
      setLoading(true); setError('')
    }
    call<{ events: Row[]; has_more: boolean }>('security.audit_view.events', { start, end, reference: query, offset })
      .then(result => {
        if (!live) return
        setRows(result.events); setHasMore(result.has_more); setError(''); setLoading(false)
        setCached(auditCacheKey, result)
      })
      .catch(e => { if (live) { setRows([]); const message = e instanceof Error ? e.message : 'Registro non disponibile.'; setError(message); setLoading(false); feedback(message, true) } })
    return () => { live = false }
  }, [start, end, query, offset, auditCacheKey])
  const isSchedule = selected?.event_type === 'SCHEDULE_CHANGED'
  const scheduleDiff = isSchedule ? diffSchedule(parseSlots(selected?.before_state), parseSlots(selected?.after_state)) : null
  const before = selected && !isSchedule ? parse(selected.before_state) : {}
  const after = selected && !isSchedule ? parse(selected.after_state) : {}
  const changes = Array.from(new Set([...Object.keys(before), ...Object.keys(after)])).filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]))

  // The intake also records internal linkage and replay keys. Keep those values in
  // the authorized diagnostics and show only the booking facts in the summary.
  const bookingFields = ['mode', 'director', 'appointment_date', 'appointment_time', 'cc_service_label',
    'duration', 'cc_price_snapshot', 'cc_currency_snapshot', 'price', 'state']
  const visibleChanges = selected?.actor === publicBookingActor ? changes.filter(key => bookingFields.includes(key)) : changes
  const diagnosticChanges = changes.filter(key => !visibleChanges.includes(key))
  useEffect(() => {
    if (!selected) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setSelected(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selected])

  if (selected) {
    return <section className="panel audit-detail-page" role="dialog" aria-label={eventName(selected.event_type)}>
      <header className="patient-page-header">
        <button type="button" className="patient-back" onClick={() => setSelected(null)} aria-label="Chiudi">← Torna al registro</button>
        <h1>{eventName(selected.event_type)}</h1>
      </header>
      <div className="detail-section">
        <div className="detail-summary">
          <p>{eventStamp(selected.event_time)} · {authorLabel(selected.actor)}</p>
          <p>Riferimento: {referenceLabel(selected)}</p>
        </div>
        <h3>Motivo</h3>
        <p>{reasonName(selected)}</p>
        <Disclosure summary="Dettagli tecnici">
          <p>Tipo evento: {String(selected.event_type ?? '—')}</p><p>Riferimento originale: {String(selected.reference_name ?? '—')}</p>
          <p>Autore originale: {String(selected.actor ?? '—')}</p>
          <p>Tipo riferimento: {String(selected.reference_doctype ?? '—')}</p>
          {diagnosticChanges.map(key => <p key={key}><b>{key}</b> · {JSON.stringify(before[key] ?? null)} → {JSON.stringify(after[key] ?? null)}</p>)}
        </Disclosure>
        {reasonName(selected) !== String(selected.reason ?? '—') && (
          <Disclosure summary="Motivo originale registrato">
            <p>{String(selected.reason)}</p>
          </Disclosure>
        )}
        <h3>Cosa è cambiato</h3>
        {isSchedule && scheduleDiff ? (
          scheduleDiff.status === 'malformed' ? <p>Dati dell’orario non disponibili o non conformi.</p> :
          scheduleDiff.status === 'empty' ? <p>Nessuna fascia oraria definita.</p> :
          scheduleDiff.status === 'identical' ? <p>Nessuna variazione di orario registrata.</p> :
          <div className="audit-changes">{scheduleDiff.changes.map(c => <div key={c.day}><strong>{c.dayItalian}</strong><p><span>Prima:</span> {c.beforeText}</p><p><span>Dopo:</span> {c.afterText}</p></div>)}</div>
        ) : visibleChanges.length ? (
          <div className="audit-changes">{visibleChanges.map(key => <div key={key}><strong>{label(key, String(selected.event_type ?? ''))}</strong><p><span>Prima:</span> {textValue(key, before[key], String(selected.event_type ?? ''), Object.prototype.hasOwnProperty.call(before, key))}</p><p><span>Dopo:</span> {textValue(key, after[key], String(selected.event_type ?? ''), Object.prototype.hasOwnProperty.call(after, key))}</p></div>)}</div>
        ) : (
          <p>{diagnosticChanges.length ? 'I riferimenti della registrazione sono disponibili nei dettagli tecnici.' : 'Dettaglio della modifica non disponibile in forma comparabile.'}</p>
        )}
        <p className="scope-note">L’evento originale resta nel registro.</p>
      </div>
    </section>
  }

  const isSystemRow = (row: Row) => String(row.actor) === 'cc-automation-service@example.invalid'
  const systemCount = rows.filter(isSystemRow).length
  const staffCount = rows.length - systemCount
  const visibleRows = scope === 'all' ? rows : scope === 'system' ? rows.filter(isSystemRow) : rows.filter(r => !isSystemRow(r))

  return <><Heading eyebrow="GESTIONE" title="Registro modifiche" subtitle="Cronologia delle modifiche effettuate dal personale del centro." />
    <section className="panel audit-table">
      <div className="panel-toolbar audit-filters">
        <div className="panel-title">
          <h2>Attività registrate</h2>
          <p>{scope === 'staff' ? 'Visualizzate le sole modifiche operative dello staff.' : scope === 'system' ? 'Visualizzati solo gli eventi automatici di sistema.' : 'Visualizzati tutti gli eventi (staff e sistema).'}</p>
        </div>
        <div className="toolbar-right">
          <Field label="Dal"><DateInput value={start} onChange={value => { setStart(value); setOffset(0) }} required /></Field>
          <Field label="Al"><DateInput value={end} onChange={value => { setEnd(value); setOffset(0) }} required /></Field>
        </div>
      </div>
      <div className="audit-subbar">
        <div className="audit-segmented" role="group" aria-label="Filtro origine eventi">
          <button type="button" aria-pressed={scope === 'staff'} onClick={() => setScope('staff')}>Modifiche staff{!loading || rows.length > 0 ? ` (${staffCount})` : ''}</button>
          <button type="button" aria-pressed={scope === 'all'} onClick={() => setScope('all')}>Tutti gli eventi{!loading || rows.length > 0 ? ` (${rows.length})` : ''}</button>
          <button type="button" aria-pressed={scope === 'system'} onClick={() => setScope('system')}>Sistema{!loading || rows.length > 0 ? ` (${systemCount})` : ''}</button>
        </div>
        <form className="audit-search-inline" onSubmit={e => { e.preventDefault(); setQuery(reference); setOffset(0) }}>
          <Field label="Riferimento documento"><input value={reference} onChange={e => setReference(e.target.value)} maxLength={140} placeholder="Paziente, fattura o codice" /></Field>
          <Button type="submit" variant="secondary">Cerca</Button>
        </form>
      </div>
      {scope === 'staff' && systemCount > 0 && !loading && !error && <div className="audit-system-banner">
        <span>{systemCount} {systemCount === 1 ? 'evento automatico di sistema nascosto' : 'eventi automatici di sistema nascosti'} (es. chiusure delle 07:00).</span>
        <Button type="button" variant="ghost" onClick={() => setScope('all')}>Mostra tutti</Button>
      </div>}
      {error && <p className="inline-error" role="alert">{error}</p>}{!error && (loading ? <p className="panel-loading" role="status">Caricamento eventi…</p> : <DataTable rows={visibleRows} emptyTitle={scope === 'staff' && systemCount > 0 ? 'Nessuna modifica manuale in questo periodo' : 'Nessun evento registrato'} emptyDetail={scope === 'staff' && systemCount > 0 ? 'Usa "Tutti gli eventi" per consultare le operazioni automatiche di sistema.' : 'Prova ad ampliare le date o rimuovere il filtro di ricerca.'} columns={[{ key: 'event_type', label: 'Evento', render: value => <strong>{eventName(value)}</strong> }, { key: 'event_time', label: 'Quando', render: eventStamp }, { key: 'actor', label: 'Autore', render: authorLabel }, { key: 'reference_name', label: 'Oggetto', render: (_value, row) => referenceLabel(row) }, { key: 'reason', label: 'Motivo', render: (_value, row) => <span className="audit-reason-cell">{reasonName(row)}</span> }]} onRow={setSelected} />)}
      <div className="audit-pager"><Button variant="secondary" disabled={offset === 0} onClick={() => setOffset(value => Math.max(0, value - 100))}>Precedenti</Button><span>Pagina {Math.floor(offset / 100) + 1}</span><Button variant="secondary" disabled={!hasMore} onClick={() => setOffset(value => value + 100)}>Successivi</Button></div>
    </section></>
}
