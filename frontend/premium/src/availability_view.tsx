import { useEffect, useState } from 'react'
import { Pencil, Plus } from 'lucide-react'
import { type Boot, type Row, ops, schedule, romeToday, displayDate, time } from './api'
import { getCached, setCached } from './view_cache'
import { type Feedback, Button, Chip, DateInput, Time24Input, Empty, Field, FormError, Heading, Modal, SiteBadges, SiteFilterPills, useAction } from './ui'
import { centerName, practitionerName, shortSiteFor, sortCenters } from './display_names'

const weekdays = [['Monday', 'Lunedì'], ['Tuesday', 'Martedì'], ['Wednesday', 'Mercoledì'], ['Thursday', 'Giovedì'], ['Friday', 'Venerdì'], ['Saturday', 'Sabato'], ['Sunday', 'Domenica']]
const dayOrder: Record<string, number> = { Monday: 1, Tuesday: 2, Wednesday: 3, Thursday: 4, Friday: 5, Saturday: 6, Sunday: 7 }
type Slot = { day: string; from_time: string; to_time: string }

const sortSlots = (slots: Slot[]) => {
  return [...slots].sort((a, b) => {
    const da = dayOrder[a.day] ?? 99
    const db = dayOrder[b.day] ?? 99
    if (da !== db) return da - db
    return a.from_time.localeCompare(b.from_time)
  })
}

const groupSlotsByDay = (slots: Slot[]): { day: string; label: string; intervals: string[] }[] => {
  const sorted = sortSlots(slots)
  const map = new Map<string, string[]>()
  for (const s of sorted) {
    if (!map.has(s.day)) map.set(s.day, [])
    map.get(s.day)!.push(`${time(s.from_time)}–${time(s.to_time)}`)
  }
  const result: { day: string; label: string; intervals: string[] }[] = []
  for (const [dayKey, dayLabel] of weekdays) {
    if (map.has(dayKey)) {
      result.push({ day: dayKey, label: dayLabel, intervals: map.get(dayKey)! })
    }
  }
  return result
}

export function Availability({ boot, center, feedback }: { boot: Boot; center: string; feedback: Feedback }) {
  const allPractitioners = boot.all_practitioners?.length ? boot.all_practitioners : boot.practitioners
  const [siteFilter, setSiteFilter] = useState(() => boot.centers.length > 1 ? '*' : center)
  const [modalCenter, setModalCenter] = useState(center)
  const actorScope = boot.actor?.user || center
  const queryCenter = boot.centers.length > 1 ? siteFilter : center
  const availCacheKey = `availability:${actorScope}:${queryCenter}`
  const initialAvail = getCached<Row[]>(availCacheKey)
  const [rows, setRows] = useState<Row[]>(() => initialAvail ?? [])
  const [loading, setLoading] = useState(() => !initialAvail)
  const [loadError, setLoadError] = useState('')
  const [form, setForm] = useState<'schedule' | 'absence' | 'cancel' | null>(null)
  const [target, setTarget] = useState('')
  const [practitioner, setPractitioner] = useState(allPractitioners[0]?.name ?? '')
  useEffect(() => { if (boot.centers.length <= 1) setSiteFilter(center) }, [boot.centers.length, center])
  const [weekday, setWeekday] = useState('Monday')
  const [startTime, setStartTime] = useState('09:00')
  const [endTime, setEndTime] = useState('12:00')
  const [startDate, setStartDate] = useState(romeToday())
  const [endDate, setEndDate] = useState(romeToday())
  const [reason, setReason] = useState('')
  const [draftSlots, setDraftSlots] = useState<Slot[]>([])
  const [originalSlots, setOriginalSlots] = useState<Slot[]>([])
  const [expectedModified, setExpectedModified] = useState('')
  const [reviewed, setReviewed] = useState(false)
  const [reload, setReload] = useState(0)
  const { busy, error, run } = useAction(feedback, () => { setForm(null); setReload(value => value + 1) })

  useEffect(() => {
    if (!queryCenter) return
    const cached = reload === 0 ? getCached<Row[]>(availCacheKey) : undefined
    let live = true
    if (cached) { setRows(cached); setLoading(false); setLoadError('') }
    else { setLoading(true); setLoadError('') }
    ops<Row[]>('workspace.schedules', { center: queryCenter })
      .then(value => { if (live) { setRows(value); setLoadError(''); setCached(availCacheKey, value) } })
      .catch(cause => { if (live) { setRows([]); setLoadError(cause instanceof Error ? cause.message : 'Disponibilità non disponibile.') } })
      .finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [center, queryCenter, availCacheKey, reload])

  const resetSchedule = (person: string, site: string) => {
    const existing = rows.find(row => row.practitioner === person && (!row.center || row.center === site))
    const slots = sortSlots(((existing?.time_slots as Slot[] | undefined) ?? []).map(slot => ({
      day: slot.day, from_time: time(slot.from_time), to_time: time(slot.to_time)
    })))
    setOriginalSlots(slots)
    setDraftSlots(slots.map(slot => ({ ...slot })))
    setExpectedModified(existing ? String(existing.modified ?? '') : '')
    setReviewed(false)
  }
  const open = (kind: 'schedule' | 'absence' | 'cancel', professional = allPractitioners[0]?.name ?? '', absence = '', site = siteFilter !== '*' ? siteFilter : center, initialDay = 'Monday') => {
    const resolvedSite = site || center
    setModalCenter(resolvedSite); setForm(kind); setPractitioner(professional); setTarget(absence); setReason('')
    if (kind === 'schedule') { setWeekday(initialDay); resetSchedule(professional, resolvedSite) }
    if (kind === 'absence') {
      setStartDate(romeToday()); setEndDate(romeToday())
      setStartTime('09:00'); setEndTime('12:00')
    }
  }
  const editSlot = (index: number, patch: Partial<Slot>) => {
    setDraftSlots(current => current.map((slot, i) => i === index ? { ...slot, ...patch } : slot))
    setReviewed(false)
  }
  const timeValid = (value: string) => /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(value)
  const slotsValid = draftSlots.length > 0 && draftSlots.every(slot => timeValid(slot.from_time) && timeValid(slot.to_time) && slot.from_time < slot.to_time) &&
    !draftSlots.some((slot, index) => draftSlots.some((other, second) => index !== second && slot.day === other.day && slot.from_time < other.to_time && slot.to_time > other.from_time))
  const scheduleChanged = JSON.stringify(draftSlots) !== JSON.stringify(originalSlots)
  const isManagerOrSec = boot.roles.includes('CC Manager') || boot.roles.includes('CC Secretariat')
  const daySlots = draftSlots.map((slot, index) => ({ slot, index })).filter(entry => entry.slot.day === weekday)
  const save = () => {
    if (form === 'cancel') return run(() => schedule('availability.cancel_absence', { availability: target, reason }, true), 'Assenza annullata.')
    if (form === 'absence') return run(() => schedule('availability.create_absence', { practitioner, center: modalCenter, start_date: startDate, end_date: endDate, start_time: startTime, end_time: endTime, reason }, true), 'Assenza registrata.')
    // Send the complete reviewed snapshot: all other weekdays and multiple daily slots stay intact.
    if (!reviewed || !slotsValid || !scheduleChanged || loading || loadError) return Promise.resolve(false)
    return run(() => schedule('availability.set_schedule', {
      practitioner, center: modalCenter, time_slots: draftSlots, reason, expected_modified: expectedModified
    }, true), 'Orario aggiornato.')
  }
  return <>
    <Heading eyebrow="AREA OPERATIVA" title="Disponibilità" subtitle="Orari ricorrenti e assenze dei professionisti." action={<div className="button-group"><Button variant="secondary" onClick={() => setReload(value => value + 1)}>Aggiorna</Button><Button variant="secondary" onClick={() => open('absence')}>Registra assenza</Button><Button disabled={loading || !!loadError} onClick={() => open('schedule')}><Pencil size={17} aria-hidden="true" /> Modifica orario</Button></div>} />
    <section className="panel"><div className="panel-toolbar"><div className="panel-title"><h2>Orari del centro</h2><p>Fasce settimanali e assenze dei professionisti{siteFilter === '*' ? ' · tutte le sedi' : ` · ${shortSiteFor(siteFilter, boot.centers)}`}.</p></div><div className="toolbar-right"><SiteFilterPills value={siteFilter} onChange={setSiteFilter} centers={boot.centers} label="Filtra disponibilità per sede" /></div></div>
      {loadError && <p className="inline-error" role="alert">{loadError}</p>}
      {loading ? <p className="panel-loading" role="status">Caricamento…</p> : !rows.length ? <Empty title="Nessun orario configurato" /> : <div className="schedule-grid availability-grid">{rows.map(row => {
        const professional = allPractitioners.find(value => value.name === row.practitioner)
        const rowCenter = String(row.center || (siteFilter !== '*' ? siteFilter : center))
        const absences = (row.absences as Row[] | undefined) ?? []
        const displayName = practitionerName(professional ?? { name: String(row.practitioner), practitioner_name: String(row.practitioner) })
        return <article className="schedule-card" key={String(row.name)}>
          <div className="schedule-card-head">
            <div className="schedule-card-person">
              <span className="avatar">{displayName.slice(0, 2).toLocaleUpperCase('it-IT')}</span>
              <div>
                <h3>{displayName}</h3>
                {boot.centers.length > 1 && <SiteBadges centers={[rowCenter]} allCenters={boot.centers} />}
              </div>
            </div>
            <Button variant="ghost" onClick={() => open('schedule', String(row.practitioner), '', rowCenter)} aria-label={`Modifica disponibilità di ${displayName}`}><Pencil size={15} aria-hidden="true" /></Button>
          </div>
          <div className="site-hours-grid">
            {groupSlotsByDay((row.time_slots as Slot[] | undefined) ?? []).map(group => (
              <button type="button" className="site-hour-btn" key={group.day} onClick={() => open('schedule', String(row.practitioner), '', rowCenter, group.day)} title={`Modifica ${group.label} di ${displayName}`}>
                <strong>{group.label}</strong>
                <span>{group.intervals.join(', ')}</span>
                <Pencil aria-hidden="true" />
              </button>
            ))}
          </div>
          {absences.length > 0 && <div className="schedule-absences"><Chip tone="warn">{absences.length} {absences.length === 1 ? 'assenza' : 'assenze'}</Chip>{absences.map(absence => <div key={String(absence.name)} className="schedule-absence"><span>{displayDate(absence.start_date)} – {displayDate(absence.end_date || absence.start_date)} · {time(absence.start_time)}–{time(absence.end_time)}</span><Button variant="ghost" onClick={() => open('cancel', String(row.practitioner), String(absence.name), rowCenter)}>Annulla assenza</Button></div>)}</div>}
        </article>
      })}</div>}
    </section>
    {form && <Modal title={form === 'schedule' ? 'Modifica disponibilità' : form === 'absence' ? 'Registra assenza' : 'Annulla assenza'} onClose={() => setForm(null)}><form onSubmit={event => { event.preventDefault(); void save() }}>
      {form !== 'cancel' && boot.centers.length > 1 && <Field label="Sede" required><select value={modalCenter} onChange={e => { setModalCenter(e.target.value); if (form === 'schedule') resetSchedule(practitioner, e.target.value) }}>{sortCenters(boot.centers).map(c => <option key={c.name} value={c.name}>{centerName(c)}</option>)}</select></Field>}
      {form === 'cancel' ? <p>L'assenza selezionata sarà annullata. Indica il motivo per conservarlo nel registro.</p> : <Field label="Professionista" required><select disabled={!isManagerOrSec} value={practitioner} onChange={event => { setPractitioner(event.target.value); if (form === 'schedule') resetSchedule(event.target.value, modalCenter) }}>{allPractitioners.map(value => <option key={value.name} value={value.name}>{practitionerName(value)}</option>)}</select></Field>}
      {form === 'schedule' && <>
        <Field label="Giorno da modificare" required><select value={weekday} onChange={event => { setWeekday(event.target.value); setReviewed(false) }}>{weekdays.map(day => <option key={day[0]} value={day[0]}>{day[1]}</option>)}</select></Field>
        <div className="schedule-editor">
          <p className="scope-note">Fasce attuali del giorno selezionato. Modifica, aggiungi o rimuovi solo quelle necessarie.</p>
          {daySlots.map(({ slot, index }) => <div className="schedule-editor-slot" key={index}>
            <Field label={`Dalle (fascia ${daySlots.findIndex(item => item.index === index) + 1})`} required><Time24Input value={slot.from_time} onChange={value => editSlot(index, { from_time: value })} /></Field>
            <Field label="Alle" required><Time24Input value={slot.to_time} onChange={value => editSlot(index, { to_time: value })} /></Field>
            <Button type="button" variant="secondary" onClick={() => { setDraftSlots(current => current.filter((_, i) => i !== index)); setReviewed(false) }}>Rimuovi</Button>
          </div>)}
          {!daySlots.length && <p>Nessuna fascia prevista per questo giorno.</p>}
          <Button type="button" variant="secondary" onClick={() => { setDraftSlots(current => sortSlots([...current, { day: weekday, from_time: '09:00', to_time: '12:00' }])); setReviewed(false) }}><Plus size={16} /> Aggiungi fascia</Button>
          {!slotsValid && <p className="inline-error" role="alert">Controlla gli orari: usa HH:mm (24 ore), intervalli validi e senza sovrapposizioni. Mantieni almeno una fascia settimanale.</p>}
          <div className="schedule-comparison-card">
            <strong>Confronto orario settimanale:</strong>
            <div className="schedule-comparison-grid">
              <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 6, padding: '8px 12px' }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: '#64748b', display: 'block', marginBottom: 4 }}>Orario precedente</span>
                {groupSlotsByDay(originalSlots).length ? (
                  <ul style={{ margin: 0, paddingLeft: 16, fontSize: 13, lineHeight: 1.5 }}>
                    {groupSlotsByDay(originalSlots).map(g => (
                      <li key={g.day}><strong>{g.label}:</strong> {g.intervals.join(', ')}</li>
                    ))}
                  </ul>
                ) : <span style={{ fontSize: 12, color: '#94a3b8' }}>Nessuna fascia configurata</span>}
              </div>
              <div style={{ background: '#fff', border: '1px solid #cbd5e1', borderRadius: 6, padding: '8px 12px' }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: '#0f172a', display: 'block', marginBottom: 4 }}>Nuovo orario proposto</span>
                {groupSlotsByDay(draftSlots).length ? (
                  <ul style={{ margin: 0, paddingLeft: 16, fontSize: 13, lineHeight: 1.5 }}>
                    {groupSlotsByDay(draftSlots).map(g => (
                      <li key={g.day}><strong>{g.label}:</strong> {g.intervals.join(', ')}</li>
                    ))}
                  </ul>
                ) : <span style={{ fontSize: 12, color: '#ef4444' }}>Nessuna fascia configurata</span>}
              </div>
            </div>
          </div>
          <label className="checkbox-row"><input type="checkbox" checked={reviewed} onChange={event => setReviewed(event.target.checked)} /> Ho confrontato le fasce precedenti con quelle nuove e confermo la modifica.</label>
        </div>
      </>}
      {form === 'absence' && <div className="form-grid"><Field label="Dal" required><DateInput value={startDate} onChange={setStartDate} required /></Field><Field label="Al" required><DateInput value={endDate} onChange={setEndDate} required /></Field></div>}
      {form === 'absence' && <div className="form-grid"><Field label="Dalle" required><Time24Input value={startTime} onChange={setStartTime} /></Field><Field label="Alle" required><Time24Input value={endTime} onChange={setEndTime} /></Field></div>}
      <Field label="Motivo" required><textarea required value={reason} onChange={event => setReason(event.target.value)} maxLength={2000} /></Field><FormError error={error} /><div className="form-actions"><Button type="button" variant="secondary" onClick={() => setForm(null)}>Indietro</Button><Button type="submit" disabled={busy || !reason.trim() || (form === 'schedule' && (!slotsValid || !reviewed || !scheduleChanged))}>{busy ? 'Salvataggio…' : 'Conferma'}</Button></div>
    </form></Modal>}
  </>
}
