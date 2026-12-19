import { MailTemplates } from './mail_templates'
import { CompensationPanel } from './compensation'
import { ReportDashboard } from './report_dashboard'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Calendar, dayjsLocalizer, Views } from 'react-big-calendar'
import dayjs from 'dayjs'
import 'dayjs/locale/it'
import { Bell, CalendarCheck, WalletCards, Plus, ChevronDown, ChevronLeft, ChevronRight, RefreshCw, Filter, Download, CalendarDays, Check, Search, ArrowRight, UserRound, Clock3 } from 'lucide-react'
import { type Appointment, type AgendaSlot, type AgendaResource, type Boot, type FinanceBoot, type Patient, type Practitioner, type ReschedulePaymentBlock, type Row, ops, finance, schedule, call, requestKey, romeToday, displayDate, money, time, parseRomeAppointmentUtcMs, computeCancellationNotice } from './api'
import { getCached, setCached } from './view_cache'
import { Disclosure, type Feedback, Button, Chip, DataTable, DateInput, Drawer, Empty, Field, FormError, Heading, Metric, Modal, SearchableSelect, SiteBadges, SiteFilterPills, Time24Input, dateColumn, moneyColumn, useAction } from './ui'
import { PatientAssignments } from './patient_assignments'
import { PatientPackages, availableUnitLabel } from './patient_packages'
import { PatientDetail } from './patient_detail'
import { FinanceReports, FinanceReportsPage } from './finance_reports'
import { NoteHistory } from './note_history'
import { AppointmentTimeline } from './appointment_timeline'
import { ServiceSettings } from './service_settings'
import { DaySlotCell, DaySlotContext, daySlotMap } from './day_slots'
import { WeekGrid, appointmentStatus, eventAppearance } from './week_grid'
import { DayClosureModal } from './day_closure'
import { demoPatient, demoText, syntheticCode, serviceLabel } from './demo_labels'
import { centerName, centerNameFor, closureName, economyName, paymentMethodLabel, practitionerName, practitionerNameFor, auditActorName, shortSiteFor, sortCenters } from './display_names'
export { paymentMethodLabel }

dayjs.locale('it')
const localizer = dayjsLocalizer(dayjs)
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const wallDate = (date: string, clock = '00:00') => { const [y, m, d] = date.slice(0, 10).split('-').map(Number); const [h, min] = clock.slice(0, 5).split(':').map(Number); return new Date(y, m - 1, d, h || 0, min || 0) }
const fullName = (row: Appointment) => demoPatient(row.patient, row.patient_name, row.patient_first_name, row.patient_last_name)

type Context = { boot: Boot; center: string; feedback: Feedback }
const monthLabel = (date: Date) => new Intl.DateTimeFormat('it-IT', { month: 'long', year: 'numeric', timeZone: 'Europe/Rome' }).format(date)
const getError = (e: unknown) => e instanceof Error ? e.message : 'Caricamento non riuscito.'
const professionalAuditNames: Record<string, string> = { first_name: 'nome', middle_name: 'secondo nome', last_name: 'cognome', email: 'email', mobile_phone: 'cellulare', residence_phone: 'telefono', office_phone: 'telefono ufficio', practitioner_type: 'tipo professionista', hospital: 'struttura', gender: 'genere', department: 'reparto', designation: 'qualifica', creazione: 'creazione', stato: 'stato', accesso: 'accesso personale' }
const csvUrl = (method: string, params: Row) => '/api/method/centrochange_core.' + method + '?' + new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v ?? '')]))

function CalendarPopover({ current, onSelect, onClose }: { current: Date; onSelect: (d: Date) => void; onClose: () => void }) {
  const [viewDate, setViewDate] = useState(current)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); onClose() } }
    const handleClickOutside = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose() }
    document.addEventListener('keydown', handleKeyDown)
    document.addEventListener('mousedown', handleClickOutside)
    return () => { document.removeEventListener('keydown', handleKeyDown); document.removeEventListener('mousedown', handleClickOutside) }
  }, [onClose])
  const startOfMonth = dayjs(viewDate).startOf('month')
  const daysInMonth = startOfMonth.daysInMonth()
  const startDayOfWeek = (startOfMonth.day() + 6) % 7
  const days: (number | null)[] = []
  for (let i = 0; i < startDayOfWeek; i++) days.push(null)
  for (let i = 1; i <= daysInMonth; i++) days.push(i)
  const monthName = new Intl.DateTimeFormat('it-IT', { month: 'long', year: 'numeric' }).format(viewDate)
  const weekdays = ['Lu', 'Ma', 'Me', 'Gi', 'Ve', 'Sa', 'Do']
  const todayStr = romeToday()
  const currentStr = iso(current)
  const pickDay = (dayNum: number) => {
    const chosen = dayjs(viewDate).date(dayNum).hour(12).minute(0).second(0).toDate()
    onSelect(chosen); onClose()
  }
  return <div className="calendar-popover" ref={ref} role="dialog" aria-label="Seleziona data">
    <div className="calendar-popover-header">
      <button type="button" className="icon-button bordered" aria-label="Mese precedente" onClick={() => setViewDate(dayjs(viewDate).subtract(1, 'month').toDate())}><ChevronLeft size={16} /></button>
      <strong style={{ textTransform: 'capitalize' }}>{monthName}</strong>
      <button type="button" className="icon-button bordered" aria-label="Mese successivo" onClick={() => setViewDate(dayjs(viewDate).add(1, 'month').toDate())}><ChevronRight size={16} /></button>
    </div>
    <div className="calendar-popover-grid">
      {weekdays.map(w => <div key={w} className="calendar-popover-weekday">{w}</div>)}
      {days.map((d, i) => {
        if (d === null) return <div key={`empty-${i}`} />
        const thisDateStr = dayjs(viewDate).date(d).format('YYYY-MM-DD')
        const isToday = thisDateStr === todayStr
        const isSelected = thisDateStr === currentStr
        return <button type="button" key={d} aria-current={isToday ? 'date' : undefined} aria-pressed={isSelected} aria-label={displayDate(thisDateStr)} className={`calendar-popover-day ${isSelected ? 'selected' : ''} ${isToday ? 'today' : ''}`} onClick={() => pickDay(d)}>{d}</button>
      })}
    </div>
  </div>
}

function PractitionerMultiSelect({
  practitioners,
  selected,
  onChange
}: {
  practitioners: Practitioner[]
  selected: string[]
  onChange: (selected: string[]) => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const ref = useRef<HTMLDivElement>(null)
  const isAll = selected.length === 0 || selected.length === practitioners.length

  useEffect(() => {
    if (!open) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        setOpen(false)
        ref.current?.querySelector<HTMLButtonElement>('.practitioner-filter-trigger')?.focus()
      }
    }
    const handleClickOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    const timer = setTimeout(() => {
      document.addEventListener('click', handleClickOutside)
    }, 0)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('keydown', handleKeyDown)
      document.removeEventListener('click', handleClickOutside)
    }
  }, [open])

  const filtered = practitioners.filter(p => {
    if (!query.trim()) return true
    const q = query.toLowerCase()
    return practitionerName(p).toLowerCase().includes(q) || p.name.toLowerCase().includes(q)
  })

  const toggle = (id: string) => {
    if (isAll) {
      onChange([id])
    } else {
      if (selected.includes(id)) {
        const next = selected.filter(x => x !== id)
        onChange(next)
      } else {
        const next = [...selected, id]
        onChange(next.length === practitioners.length ? [] : next)
      }
    }
  }

  const selectAll = () => {
    onChange([])
    setQuery('')
  }

  const label = isAll
    ? `Tutti i professionisti (${practitioners.length})`
    : selected.length === 1
      ? practitionerName(practitioners.find(p => p.name === selected[0]) ?? { name: selected[0], practitioner_name: selected[0] } as Practitioner)
      : `${selected.length} professionisti selezionati`

  return (
    <div className="practitioner-multi-wrap" ref={ref}>
      <button
        type="button"
        className="button secondary practitioner-filter-trigger"
        onClick={() => setOpen(o => !o)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Filtro professionisti"
      >
        <Filter size={15} />
        <span className="filter-label-text">{label}</span>
      </button>
      {open && (
        <div className="practitioner-multi-popover" role="dialog" aria-label="Seleziona professionisti">
          <div className="multi-popover-search">
            <Search size={14} className="search-icon" />
            <input
              type="text"
              placeholder="Cerca professionista…"
              value={query}
              onChange={e => setQuery(e.target.value)}
              aria-label="Cerca professionista"
              autoFocus
            />
          </div>
          <div className="multi-popover-actions">
            <button type="button" className="text-button" onClick={selectAll}>Tutti</button>

          </div>
          <div className="multi-popover-list" role="group" aria-label="Elenco professionisti">
            {filtered.length === 0 ? (
              <div className="multi-popover-empty">Nessun professionista trovato</div>
            ) : (
              filtered.map(p => {
                const checked = selected.includes(p.name)
                return (
                  <label key={p.name} className="multi-popover-item">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggle(p.name)}
                      aria-label={practitionerName(p)}
                    />
                    <span className="p-avatar">{(practitionerName(p) || p.name).slice(0, 2).toUpperCase()}</span>
                    <span className="p-name">{practitionerName(p)}</span>
                  </label>
                )
              })
            )}
          </div>
          {!isAll && selected.length > 0 && (
            <div className="multi-popover-chips">
              {selected.map(id => {
                const p = practitioners.find(x => x.name === id)
                return (
                  <span key={id} className="chip-badge">
                    {p ? practitionerName(p) : id}
                    <button type="button" onClick={() => toggle(id)} aria-label={`Rimuovi ${p ? practitionerName(p) : id}`}>×</button>
                  </span>
                )
              })}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

const SERVICE_PALETTE = ['#2075b9', '#167956', '#b4690e', '#6d4fc2', '#0e7490', '#9f3f5f']
function serviceColor(row: { name?: unknown; cc_service_color?: unknown; cc_service_label?: unknown; configured_first_meeting_mode?: unknown; public_first_meeting_mode?: unknown }): string {
  const explicit = String(row.cc_service_color || '').trim()
  if (explicit && explicit.toLowerCase() !== '#7891a4') return explicit
  if (row.configured_first_meeting_mode || row.public_first_meeting_mode) return '#2075b9'
  const key = String(row.cc_service_label || row.name || '')
  let hash = 0
  for (let i = 0; i < key.length; i++) hash = ((hash << 5) - hash + key.charCodeAt(i)) | 0
  return SERVICE_PALETTE[Math.abs(hash) % SERVICE_PALETTE.length]
}

export function Agenda({ boot, center, agendaCenter, onAgendaCenterChange, feedback, refreshBoot, financeBoot, onOpenPatientPayments }: Context & {
  refreshBoot: () => Promise<void>;
  agendaCenter: string;
  onAgendaCenterChange?: (next: string) => void;
  financeBoot?: FinanceBoot | null;
  onOpenPatientPayments?: (patientId: string, site:string) => void;
}) {
  const isManager = boot.roles.includes('CC Manager')
  const isSecretariat = boot.roles.includes('CC Secretariat')
  const isProfessional = boot.roles.includes('CC Professional') && !isManager && !isSecretariat

  type AgendaSnapshot = { appointments: Appointment[]; practitioners?: (Practitioner & {centers?:string[]})[]; slots: AgendaSlot[]; truncated?: boolean }
  const actorScope = boot.actor?.user || center
  const [date, setDate] = useState(() => wallDate(romeToday(), '12:00'))
  const [mode, setMode] = useState<'day' | 'week'>('week')
  const start = mode === 'week' ? dayjs(date).subtract((date.getDay() + 6) % 7, 'day').toDate() : date
  const end = mode === 'week' ? dayjs(start).add(6, 'day').toDate() : date
  const startIso = iso(start)
  const endIso = iso(end)
  const scopedCenters = agendaCenter === '*' ? boot.centers.map(c => c.name) : [agendaCenter]
  const scopeKey = JSON.stringify(scopedCenters)
  const [selectedPractitioners, setSelectedPractitioners] = useState<string[]>([])
  const agendaCacheKey = `agenda:${actorScope}:${agendaCenter}:${startIso}:${endIso}:${selectedPractitioners.join(',')}`
  const schedulesCacheKey = `agenda-schedules:${actorScope}:${scopeKey}`
  const initialAgenda = getCached<AgendaSnapshot>(agendaCacheKey)
  const [rows, setRows] = useState<Appointment[]>(() => initialAgenda?.appointments ?? [])
  const [renderedStart, setRenderedStart] = useState<Date>(() => start)
  const [selected, setSelected] = useState<Appointment | null>(null)
  const [booking, setBooking] = useState(false)
  const [bookingPractitioner, setBookingPractitioner] = useState('')
  const [bookingCenter, setBookingCenter] = useState(center)
  const [bookingSlot, setBookingSlot] = useState<AgendaSlot | null>(null)
  const [slots, setSlots] = useState<AgendaSlot[]>(() => initialAgenda?.slots ?? [])
  const [slotsLoading, setSlotsLoading] = useState(() => !initialAgenda)
  const [slotError, setSlotError] = useState('')
  const [roster, setRoster] = useState<(Practitioner & {centers?: string[]})[]>(() => initialAgenda?.practitioners || boot.practitioners)
  const [closureCenter,setClosureCenter] = useState(center)
  const [dayClosureOpen, setDayClosureOpen] = useState(() => Boolean(new URLSearchParams(location.search).get('close_day')))
  const [dayClosureInitialDate, setDayClosureInitialDate] = useState<string | undefined>(() => new URLSearchParams(location.search).get('close_day') || undefined)
  useEffect(() => { const url = new URL(location.href); if (url.searchParams.has('close_day')) { url.searchParams.delete('close_day'); history.replaceState(null, '', url) } }, [])
  const [loading, setLoading] = useState(() => !initialAgenda)
  const [refreshing, setRefreshing] = useState(false)
  const hasLoadedRef = useRef(Boolean(initialAgenda))
  const [error, setError] = useState('')
  useEffect(() => { setSelectedPractitioners([]) }, [agendaCenter])
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [onlyActive, setOnlyActive] = useState(false)
  const [schedules, setSchedules] = useState<Row[]>(() => getCached<Row[]>(schedulesCacheKey) ?? [])
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let live = true
    const cachedSchedules = reload === 0 ? getCached<Row[]>(schedulesCacheKey) : undefined
    if (cachedSchedules) setSchedules(cachedSchedules)
    Promise.all(scopedCenters.filter(Boolean).map(async site =>
      (await ops<Row[]>('workspace.schedules', { center: site })).map(row => ({ ...row, center:site }))
    )).then(groups => {
      if (!live) return
      const flat = groups.flat()
      setSchedules(flat)
      setCached(schedulesCacheKey, flat)
    }).catch(() => {})
    return () => { live = false }
  }, [scopeKey, schedulesCacheKey, reload])

  useEffect(() => {
    if (!agendaCenter) return
    let live = true
    const cached = reload === 0 ? getCached<AgendaSnapshot>(agendaCacheKey) : undefined
    if (cached) {
      setRows(cached.appointments)
      setRoster(cached.practitioners || boot.practitioners)
      setSlots(cached.slots)
      setRenderedStart(start)
      setError(cached.truncated ? `Visualizzate le prime ${cached.appointments.length} sedute. Restringi il periodo o filtra per professionista.` : '')
      setSlotError('')
      setLoading(false)
      setSlotsLoading(false)
      setRefreshing(false)
      hasLoadedRef.current = true
    } else if (hasLoadedRef.current) {
      setRefreshing(true); setSlotsLoading(true); setError(''); setSlotError('')
    } else {
      setLoading(true); setSlotsLoading(true); setError(''); setSlotError('')
    }
    const query = {center:agendaCenter, start:startIso, end:endIso, practitioner:selectedPractitioners.join(',') || undefined}
    const agendaReq = ops<{ appointments: Appointment[]; practitioners?: (Practitioner & {centers?:string[]})[]; truncated: boolean }>('workspace.agenda', query)
    const slotsReq = ops<{slots: AgendaSlot[]}>('workspace.agenda_slots', query).then(data => {
      if (!Array.isArray(data?.slots)) throw new Error('Dati disponibilità mancanti')
      return data.slots
    })
    Promise.allSettled([agendaReq, slotsReq]).then(([agendaRes, slotsRes]) => {
      if (!live) return
      if (agendaRes.status === 'fulfilled') {
        const data = agendaRes.value
        const nextSlots = slotsRes.status === 'fulfilled' ? slotsRes.value : []
        setRows(data.appointments)
        setRoster(data.practitioners || boot.practitioners)
        setSlots(nextSlots)
        setRenderedStart(start)
        setError(data.truncated ? `Visualizzate le prime ${data.appointments.length} sedute. Restringi il periodo o filtra per professionista.` : '')
        setSlotError(slotsRes.status === 'rejected' ? 'Disponibilità non caricata. Aggiorna l’agenda per verificare gli orari prenotabili.' : '')
        if (slotsRes.status === 'fulfilled') {
          setCached(agendaCacheKey, { appointments: data.appointments, practitioners: data.practitioners, slots: nextSlots, truncated: data.truncated })
        }
      } else {
        setRows([])
        setSlots([])
        setRenderedStart(start)
        setError(getError(agendaRes.reason))
        setSlotError('')
      }
      hasLoadedRef.current = true
      setLoading(false)
      setSlotsLoading(false)
      setRefreshing(false)
    })
    return () => { live = false }
  }, [agendaCenter, startIso, endIso, selectedPractitioners, reload, agendaCacheKey])
  const isAll = !selectedPractitioners.length || selectedPractitioners.length === roster.length
  const chosenProfessionals = isAll ? roster : roster.filter(p => selectedPractitioners.includes(p.name))
  const resourceId = (site:string, professional:string) => JSON.stringify([site, professional])
  const allResources: AgendaResource[] = chosenProfessionals.flatMap(p => {
    const centers = new Set([...(p.centers || [center]), ...rows.filter(r => r.practitioner === p.name).map(r => r.cc_center)])
    return scopedCenters.filter(site => centers.has(site)).map(site => ({id:resourceId(site,p.name), practitioner:p.name, center:site, title:practitionerName(p), centerLabel:scopedCenters.length>1 ? centerNameFor(site, boot.centers) : ''}))
  })
  const activeResourceIds = new Set([
    ...rows.map(r => resourceId(r.cc_center, r.practitioner)),
    ...slots.map(s => resourceId(s.center, s.practitioner)),
  ])
  const resources: AgendaResource[] = onlyActive && activeResourceIds.size > 0
    ? allResources.filter(r => activeResourceIds.has(r.id))
    : allResources
  const effectivePractitioners = chosenProfessionals.map(p => p.name)
  const displayedRows = rows.filter(r => scopedCenters.includes(r.cc_center) && effectivePractitioners.includes(r.practitioner))
  const events = displayedRows.map(r => ({ id:r.name, title:[time(r.appointment_time),fullName(r),serviceLabel(r.cc_service_label) || 'Seduta',appointmentStatus(r)].filter(Boolean).join(' · '), start:wallDate(r.appointment_date,r.appointment_time), end:dayjs(wallDate(r.appointment_date,r.appointment_time)).add(Number(r.duration || 60),'minute').toDate(), resourceId:resourceId(r.cc_center,r.practitioner), row:r }))
  const bookingPractitionerId = chosenProfessionals.length === 1 ? chosenProfessionals[0].name : ''
  const openSlot = (slot:AgendaSlot) => {
    setBookingCenter(slot.center); setBookingSlot(slot); setBookingPractitioner(slot.practitioner); setBooking(true)
  }
  const daySlots = useMemo(() => daySlotMap(mode === 'day' ? slots : []), [slots,mode])
  const dayCellCapacity = Math.max(1, ...Array.from(daySlots.values(), group => group.length))
  const dayMin = wallDate(iso(date), '07:00'), dayMax = wallDate(iso(date), '21:00')
  if (mode === 'day') {
    const dayStart = wallDate(iso(date)), dayEnd = wallDate(iso(date),'23:59')
    const times = [...slots.filter(slot=>slot.appointment_date===iso(date)).map(slot=>wallDate(slot.appointment_date,slot.appointment_time)), ...events.flatMap(event=>[event.start,event.end])]
    for (const at of times) {
      if (at >= dayStart && at < dayMin) dayMin.setHours(at.getHours(),0)
      if (at >= dayMax) {
        const nextHour = new Date(at)
        nextHour.setMinutes(60,0,0)
        dayMax.setTime(Math.min(dayEnd.getTime(),nextHour.getTime()))
      }
    }
  }
  const gridStart = refreshing ? renderedStart : start
  const days = Array.from({ length: 7 }, (_, index) => dayjs(gridStart).add(index, 'day').toDate())
  const visitCount = displayedRows.length
  const completed = displayedRows.filter(r => !!r.cc_performed && r.status !== 'Cancelled').length
  const nowRome = dayjs()
  const toClose = displayedRows.filter(r => {
    if (r.cc_performed || r.status === 'Cancelled') return false
    const end = dayjs(`${r.appointment_date}T${r.appointment_time || '00:00:00'}`).add(Number(r.duration || 60), 'minute')
    return !end.isAfter(nowRome)
  }).length
  const step = (n: number) => setDate(dayjs(date).add(n * (mode === 'week' ? 7 : 1), 'day').toDate())
  const refresh = () => { setSelected(null); setBooking(false); setReload(x => x + 1); void refreshBoot() }

  return <><Heading eyebrow="AREA OPERATIVA" title="Agenda" subtitle={`${displayDate(iso(start))}${mode === 'week' ? ' – ' + displayDate(iso(end)) : ''}  ·  ${monthLabel(date)}`} action={<div className="button-group">{isProfessional && <Button variant="secondary" onClick={() => { setClosureCenter(agendaCenter==='*'?center:agendaCenter); setDayClosureInitialDate(undefined); setDayClosureOpen(true) }}><Check size={16} /> Chiudi la mia giornata</Button>}<Button onClick={() => { setBookingCenter(agendaCenter === '*' ? center : agendaCenter); setBookingSlot(null); setBookingPractitioner(bookingPractitionerId); setBooking(true) }}><Plus size={18} /> Nuova prenotazione</Button></div>} />
    {isProfessional && toClose > 0 && <div className="alert info" role="status" style={{ marginBottom: 16 }}>Hai {toClose} {toClose === 1 ? 'seduta da chiudere' : 'sedute da chiudere'} per oggi o arretrate da completare. Usa il pulsante «Chiudi la mia giornata» in alto per procedere.</div>}
    <div className={`metrics-grid${refreshing ? ' panel-refreshing' : ''}`}><Metric label="Sedute nel periodo" value={loading ? '—' : visitCount} tone="blue" /><Metric label="Sedute svolte" value={loading ? '—' : completed} tone="green" /><Metric label="Sedute da chiudere" value={loading ? '—' : toClose} tone="amber" /><Metric label="Professionisti" value={loading ? '—' : chosenProfessionals.length} tone="purple" /></div>
    <section className="panel calendar-panel">{refreshing && <div className="panel-refresh-bar" aria-hidden="true" />}<div className="panel-toolbar"><div className="toolbar-left"><div className="segmented"><button aria-pressed={mode === 'day'} className={mode === 'day' ? 'selected' : ''} onClick={() => setMode('day')}>Giorno</button><button aria-pressed={mode === 'week'} className={mode === 'week' ? 'selected' : ''} onClick={() => setMode('week')}>Settimana</button></div><button className="icon-button bordered" title="Precedente" aria-label="Periodo precedente" onClick={() => step(-1)}><ChevronLeft /></button><button className="icon-button bordered" title="Successivo" aria-label="Periodo successivo" onClick={() => step(1)}><ChevronRight /></button><Button variant="secondary" onClick={() => setDate(wallDate(romeToday(), '12:00'))}>Oggi</Button><div className="calendar-popover-wrap"><Button variant="secondary" onClick={() => setCalendarOpen(open => !open)} aria-expanded={calendarOpen} aria-label="Apri calendario"><CalendarDays size={16} /> Scegli data</Button>{calendarOpen && <CalendarPopover current={date} onSelect={setDate} onClose={() => setCalendarOpen(false)} />}</div></div><div className="toolbar-right">{boot.centers.length > 1 && onAgendaCenterChange && <label className="inline-site-select"><span className="sr-only">Sede agenda</span><select aria-label="Sede agenda" value={agendaCenter} onChange={e => onAgendaCenterChange(e.target.value)}><option value="*">Tutte le sedi</option>{sortCenters(boot.centers).map(c => <option key={c.name} value={c.name}>{centerName(c)}</option>)}</select><ChevronDown size={15} aria-hidden="true" /></label>}{isProfessional ? <span className="agenda-practitioner-label">Professionista: <strong>{practitionerName(boot.practitioners[0] ?? { name: effectivePractitioners[0], practitioner_name: 'Mio profilo' } as Practitioner)}</strong></span> : <PractitionerMultiSelect practitioners={roster} selected={selectedPractitioners} onChange={setSelectedPractitioners} />}{roster.length > 1 && <label className="agenda-active-filter" title="Mostra solo professionisti con sedute o orari prenotabili nel periodo"><input type="checkbox" checked={onlyActive} onChange={e => setOnlyActive(e.target.checked)} /><span>Solo attivi</span></label>}<button className="icon-button bordered" title="Aggiorna" aria-label="Aggiorna agenda" onClick={() => setReload(x => x + 1)}><RefreshCw /></button></div></div>
      {!loading && !refreshing && !slotsLoading && !error && !slotError && resources.length > 0 && !slots.length && <div className="agenda-slot-status" role="status"><CalendarDays size={16} aria-hidden="true" /><span>{mode === 'week' ? 'Nessun orario prenotabile in questa settimana.' : 'Nessun orario prenotabile in questo giorno.'}</span><Button variant="ghost" onClick={() => step(1)}>{mode === 'week' ? 'Settimana successiva' : 'Giorno successivo'}</Button></div>}
      {error && <p className="inline-error" role="alert">{error}</p>}{slotError && <p className="inline-error" role="status">{slotError}</p>}
      {loading ? <div className="calendar-loading" role="status">Caricamento agenda…</div> : !resources.length ? <Empty title="Nessun professionista disponibile" detail="Verifica l'assegnazione al centro selezionato." /> : <div className={refreshing ? 'panel-refreshing' : undefined}>{mode === 'week' ? <WeekGrid days={days.map(iso)} resources={resources} rows={displayedRows} slots={slots} schedules={schedules} onSelect={setSelected} onBook={openSlot} /> : <div className="calendar-wrap calendar-day" style={{'--day-cell-capacity':dayCellCapacity,'--day-resource-count':resources.length} as React.CSSProperties}><DaySlotContext.Provider value={{cells:daySlots,openSlot,resourceLabels:new Map(resources.map(r=>[r.id,[r.title,r.centerLabel].filter(Boolean).join(' · ')]))}}><Calendar components={{timeSlotWrapper:DaySlotCell}} localizer={localizer} culture="it" events={events} resources={resources} resourceIdAccessor="id" resourceTitleAccessor={r => [r.title,r.centerLabel?.replace(/^Centro Change\s*[—–-]\s*/i,'')].filter(Boolean).join('\n')} view={Views.DAY} date={date} onNavigate={setDate} onView={v => setMode(v === Views.WEEK ? 'week' : 'day')} toolbar={false} popup min={dayMin} max={dayMax} step={30} timeslots={2} startAccessor="start" endAccessor="end" onSelectEvent={e => setSelected(e.row)} eventPropGetter={e => eventAppearance(e.row)} messages={{ noEventsInRange: 'Nessuna seduta nel periodo', showMore: count => `+ ${count} altre`, allDay: 'Tutto il giorno' }} /></DaySlotContext.Provider></div>}</div>}
    </section>{booking && <BookingInCenter boot={boot} center={bookingCenter} onCenter={value => { setBookingCenter(value); setBookingSlot(null); setBookingPractitioner('') }} initialSlot={bookingSlot} onClose={() => setBooking(false)} onSuccess={refresh} feedback={feedback} date={bookingSlot?.appointment_date || iso(date)} initialPractitioner={bookingPractitioner} />}{selected && <SiteContext boot={boot} financeBoot={financeBoot} withFinance center={selected.cc_center} title="Seduta" onClose={()=>setSelected(null)}>{(site,f)=><AppointmentDetail row={selected} boot={site} center={selected.cc_center} onClose={() => setSelected(null)} onSuccess={refresh} feedback={feedback} financeBoot={f} onOpenPatientPayments={onOpenPatientPayments} onOpenDayClosure={d => { setClosureCenter(selected.cc_center); setSelected(null); setDayClosureInitialDate(d); setDayClosureOpen(true) }} />}</SiteContext>}{dayClosureOpen && <SiteContext boot={boot} center={closureCenter} title="Chiudi la mia giornata" onClose={()=>setDayClosureOpen(false)}>{site=><DayClosureModal onOpenPatientPayments={financeBoot?.can_write ? onOpenPatientPayments : undefined} boot={site} center={closureCenter} initialDate={dayClosureInitialDate} onClose={() => setDayClosureOpen(false)} onSuccess={() => { setDayClosureOpen(false); refresh() }} feedback={feedback} />}</SiteContext>}</>
}

type BookingProps = { boot: Boot; center:string; onCenter:(center:string) => void; initialSlot: AgendaSlot | null; onClose: () => void; onSuccess: () => void; feedback: Feedback; date: string; initialPractitioner?: string }

function SiteContext({boot,center,title,onClose,financeBoot,withFinance=false,children}: {
  boot:Boot; center:string; title:string; onClose:()=>void; financeBoot?:FinanceBoot|null; withFinance?:boolean
  children:(site:Boot,finance:FinanceBoot|null)=>React.ReactNode
}) {
  const [remote,setRemote] = useState<{boot:Boot;finance:FinanceBoot|null} | null>(null)
  const [error,setError] = useState('')
  useEffect(() => {
    let live = true
    setError(''); setRemote(null)
    if (center !== boot.center) Promise.all([
      ops<Boot>('workspace.bootstrap', {center}),
      withFinance ? finance<FinanceBoot>('reporting.bootstrap',{center}).catch(()=>null) : null
    ]).then(([b,f])=>{if(live)setRemote({boot:b.is_manager && !b.roles.includes('CC Manager') ? {...b,roles:[...b.roles,'CC Manager']} : b,finance:f})}).catch(e=>{if(live)setError(getError(e))})
    return () => { live=false }
  }, [boot.center, center, withFinance])
  if(boot.center===center)return <>{children(boot,financeBoot || null)}</>
  if(remote?.boot.center===center)return <>{children(remote.boot,remote.finance)}</>
  return <Modal title={title} onClose={onClose}>{error ? <FormError error={error} /> : <p role="status">Caricamento della sede…</p>}</Modal>
}

function BookingInCenter(props:BookingProps) {
  return <SiteContext boot={props.boot} center={props.center} title="Nuova prenotazione" onClose={props.onClose}>{site=><Booking key={props.center} {...props} boot={site}/>}</SiteContext>
}

function Booking({ boot, center, onCenter, initialSlot, onClose, onSuccess, feedback, date, initialPractitioner = '' }: BookingProps) {
  const keys = useRef<Record<string, string>>({})
  const canAssign = boot.roles.includes('CC Manager') || Boolean(boot.is_manager)
  const [assignment,setAssignment] = useState<{patient:string; practitioner:string} | null>(null)
  const [patient, setPatient] = useState(boot.patients[0]?.name ?? '')
  const [practitioner, setPractitioner] = useState(initialPractitioner || boot.practitioners[0]?.name || '')
  const [service, setService] = useState(() => boot.services.find(s => (!initialSlot || initialSlot.services.includes(s.name)) && (!s.allowed_practitioners?.length || s.allowed_practitioners.includes(initialPractitioner || boot.practitioners[0]?.name)))?.name || '')
  const [day, setDay] = useState(date)
  const [clock, setClock] = useState(initialSlot?.appointment_time.slice(0,5) || '09:00')
  const scopedSlot = initialSlot && initialSlot.practitioner === practitioner && initialSlot.appointment_date === day && initialSlot.appointment_time.slice(0,5) === clock ? initialSlot : null
  const eligible = boot.services.filter(s => (!s.allowed_practitioners?.length || s.allowed_practitioners.includes(practitioner)) && (!scopedSlot || scopedSlot.services.includes(s.name)))
  const effectiveService = eligible.find(s => s.name === service)?.name || ''
  const [query,setQuery] = useState('')
  const [matches,setMatches] = useState<Patient[]>([])
  const [searchError,setSearchError] = useState('')
  useEffect(() => {
    let live = true
    setMatches([]); setSearchError('')
    if(!query.trim()) return
    const timer=setTimeout(() => ops<{patients:Patient[]}>('workspace.patient_search', {center,query}).then(data => { if(live) setMatches(data.patients) }).catch(e => { if(live) setSearchError(getError(e)) }),200)
    return () => { live=false; clearTimeout(timer) }
  }, [query,center])
  const patientOptions = [...new Map([...boot.patients,...matches].map(p => [p.name,p])).values()]
  const [reason, setReason] = useState('')
  const [packageName, setPackageName] = useState('')
  const { busy, error, run } = useAction(feedback, onSuccess)
  const selectedService = eligible.find(s => s.name === effectiveService)
  const packages = boot.packages.filter(r => r.patient === patient && r.service_item === selectedService?.cc_service_item && (!r.practitioner || r.practitioner === practitioner) && Number(r.available) > 0)
  const selectedPackage = packages.find(p => String(p.name) === packageName)
  const duration = selectedService?.duration ?? 60
  const currency = String(selectedService?.cc_currency_snapshot || 'EUR')
  const listPrice = selectedService?.cc_price_snapshot != null ? Number(selectedService.cc_price_snapshot) : null
  const packageUnitsAvailable = selectedPackage ? Number(selectedPackage.available) : 0
  const packageUnitsAfter = selectedPackage ? Math.max(0, packageUnitsAvailable - 1) : 0
  const amountDue = selectedPackage ? 0 : listPrice

  const assignPatient = canAssign && assignment?.patient === patient && assignment?.practitioner === practitioner
  const submit = () => {
    const payload = { patient, practitioner, center, ...(assignPatient ? {assign_patient:1} : {}), appointment_type: effectiveService, appointment_date: day, appointment_time: clock, patient_package: selectedPackage?.name || null, reason: reason.trim() || 'Prenotazione ordinaria' }
    const key = JSON.stringify(payload)
    return run(() => schedule('booking.book', { ...payload, request_key: keys.current[key] ??= requestKey() }, true), 'Prenotazione registrata.')
  }
  return <Modal title="Nuova prenotazione" onClose={onClose}><form onSubmit={e => { e.preventDefault(); void submit() }}><div className="form-grid"><Field label="Sede"><select value={center} onChange={e => onCenter(e.target.value)}>{boot.centers.map(c => <option key={c.name} value={c.name}>{centerNameFor(c.name,boot.centers)}</option>)}</select></Field><SearchableSelect label="Paziente" onQueryChange={setQuery} options={patientOptions.map(p => ({ value: p.name, searchText:p.name, label: demoPatient(p.name, p.patient_name, p.first_name, p.last_name) }))} value={patient} onChange={value => { setPatient(value); setAssignment(null) }} required /><SearchableSelect label="Professionista" options={(boot.all_practitioners?.length ? boot.all_practitioners.filter(p => !p.centers?.length || p.centers.includes(center)) : boot.practitioners).map(p => ({ value: p.name, label: practitionerName(p) }))} value={practitioner} onChange={value => { setPractitioner(value); setAssignment(null) }} required /><SearchableSelect label="Servizio" options={eligible.map(s => ({ value: s.name, label: serviceLabel(s.cc_service_label) || s.name }))} value={effectiveService} onChange={setService} required /><SearchableSelect label="Pacchetto" options={packages.map(p => ({ value: String(p.name), label: `${demoText(p.label || p.name)} · ${availableUnitLabel(Number(p.available))}` }))} value={packageName} onChange={setPackageName} empty="Nessun pacchetto" /><Field label="Data" required><DateInput value={day} onChange={setDay} required /></Field><Field label="Ora" required><Time24Input value={clock} onChange={setClock} required /></Field></div>
  {canAssign && <div className="booking-assignment">
    <label className="settings-check"><input type="checkbox" checked={Boolean(assignPatient)} disabled={!patient || !practitioner}
      onChange={event => setAssignment(event.target.checked ? {patient,practitioner} : null)} /> Assegna il paziente a questo professionista</label>
    <p className="scope-note">Puoi prenotare la seduta mantenendo le assegnazioni attuali. Se selezioni la casella, il professionista verrà aggiunto alle assegnazioni attive del paziente in questa sede.</p>
  </div>}
  <div className="booking-summary-card">
    <div className="booking-summary-row"><span><strong>Servizio:</strong> {serviceLabel(selectedService?.cc_service_label) || selectedService?.name || '—'}</span><span><strong>Durata:</strong> {duration} min</span></div>
    <div className="booking-summary-row"><span><strong>Prezzo di listino</strong> {listPrice != null ? money(listPrice, currency) : '—'}</span><span><strong>{!selectedPackage && duration === 45 && listPrice === 44 && currency === 'EUR' ? 'Tariffa della seduta (da pagare alla seduta):' : 'Importo previsto per la seduta:'}</strong> <strong style={{ color: amountDue === 0 ? '#15803d' : '#0f172a' }}>{amountDue != null ? money(amountDue, currency) : '—'}</strong></span></div>
    {selectedPackage && (
      <div className="booking-package-card">
        <div><strong>Copertura pacchetto:</strong> {demoText(selectedPackage.label || selectedPackage.name)}</div>
        <div style={{ marginTop: 4 }}>• Unità disponibili: <strong>{packageUnitsAvailable}</strong> {packageUnitsAvailable === 1 ? 'seduta' : 'sedute'}</div>
        <div>• Unità da riservare: <strong>1</strong> seduta</div>
        <div>• Disponibilità residua prevista: <strong>{packageUnitsAfter}</strong> {packageUnitsAfter === 1 ? 'seduta' : 'sedute'}</div>
        <div style={{ marginTop: 6, fontSize: 11, color: '#047857' }}>Una seduta resta riservata nel pacchetto. Verrà scalata alla chiusura.</div>
      </div>
    )}
  </div>
  <Field label="Nota organizzativa (facoltativa)"><textarea value={reason} onChange={e => setReason(e.target.value)} maxLength={2000} rows={3} /></Field><FormError error={error || searchError} /><div className="form-actions"><Button type="button" variant="secondary" onClick={onClose}>Annulla</Button><Button disabled={busy || !patient || !practitioner || !effectiveService} type="submit">{busy ? 'Salvataggio…' : 'Conferma prenotazione'}</Button></div></form></Modal>
}



function AppointmentDetail({
  row,
  boot,
  center,
  onClose,
  onSuccess,
  feedback,
  onOpenDayClosure,
  financeBoot,
  onOpenPatientPayments
}: {
  row: Appointment;
  boot: Boot;
  center: string;
  onClose: () => void;
  onSuccess: () => void;
  feedback: Feedback;
  onOpenDayClosure?: (date: string) => void;
  financeBoot?: FinanceBoot | null;
  onOpenPatientPayments?: (patientId: string, site:string) => void;
}) {
  const overrideKeys = useRef<Record<string, string>>({})
  const [tab, setTab] = useState<'Seduta' | 'Storico' | 'Note'>('Seduta')
  const [history, setHistory] = useState<Row | null>(null)
  const [historyPage,setHistoryPage]=useState(1)
  const [historyError,setHistoryError]=useState('')
  const [historyRetry,setHistoryRetry]=useState(0)
  const [events, setEvents] = useState<Row[] | null>(null)
  const [eventsError, setEventsError] = useState('')
  const [action, setAction] = useState('')
  const [reason, setReason] = useState('')
  const [moveDate, setMoveDate] = useState(row.appointment_date)
  const [moveTime, setMoveTime] = useState(time(row.appointment_time))
  const [paymentBlock, setPaymentBlock] = useState<ReschedulePaymentBlock | null>(null)
  const [overrideReason, setOverrideReason] = useState('')
  const [overrideDue, setOverrideDue] = useState('')
  const [moveBusy, setMoveBusy] = useState(false)
  const [moveError, setMoveError] = useState('')
  const [paid, setPaid] = useState(Boolean(row.cc_paid))
  const [paymentMethod, setPaymentMethod] = useState('')
  const [note, setNote] = useState('')
  const [privateNote, setPrivateNote] = useState(false)
  const [corrects, setCorrects] = useState<string | null>(null)
  const { busy, error, run } = useAction(feedback, onSuccess)

  const canViewPayments = Boolean(
    financeBoot &&
    !boot.roles.includes('CC Professional') &&
    boot.roles.some(r => ['CC Manager', 'CC Secretariat', 'CC Finance', 'CC Accountant'].includes(r))
  )
  const [paymentPos, setPaymentPos] = useState<{
    blocked: boolean;
    debts: Array<{ doctype: string; name: string; amount: number; currency: string; due_date: string }>;
    agreement?: { mode: string; due_date?: string } | null;
  } | null>(null)
  const [paymentPosLoading, setPaymentPosLoading] = useState(false)

  useEffect(() => {
    if (!canViewPayments || !row.patient) return
    let live = true
    setPaymentPosLoading(true)
    finance<{ blocked: boolean; debts: any[]; agreement?: any }>('collections.position', { patient: row.patient, center })
      .then(res => { if (live) setPaymentPos(res) })
      .catch(() => { if (live) setPaymentPos(null) })
      .finally(() => { if (live) setPaymentPosLoading(false) })
    return () => { live = false }
  }, [canViewPayments, row.patient, center])
  useEffect(() => {
    if (tab === 'Seduta') return
    let live = true
    setHistory(null)
    setHistoryError('')
    ops<Row>('workspace.patient_history', { patient: row.patient, center, page:historyPage, page_length:25 })
      .then(value => { if (live) setHistory(value) })
      .catch(e => { if (live) setHistoryError(getError(e)) })
    return () => { live = false }
  }, [tab, row.patient, center, historyPage, historyRetry])
  useEffect(() => {
    if (tab !== 'Storico') return
    let live = true
    setEvents(null); setEventsError('')
    ops<Row[]>('workspace.appointment_events', { appointment: row.name })
      .then(value => { if (live) setEvents(value) })
      .catch(e => { if (live) setEventsError(getError(e)) })
    return () => { live = false }
  }, [tab, row.name])
  const administrative = boot.roles.some(r => ['CC Manager', 'CC Secretariat'].includes(r))
  const finalized = ['Closed', 'Auto Locked'].includes(row.cc_closure_state ?? '')
  const mutable = !finalized && !['Cancelled', 'No Show'].includes(row.status)
  const nowRome = romeToday()
  const clockRome = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date())
  const futureSlot = row.appointment_date > nowRome || (row.appointment_date === nowRome && time(row.appointment_time) > clockRome)
  const [startHour, startMinute] = time(row.appointment_time).split(':').map(Number)
  const [nowHour, nowMinute] = clockRome.split(':').map(Number)
  const sessionEnded = row.appointment_date < nowRome || (row.appointment_date === nowRome &&
    startHour * 60 + startMinute + Number(row.duration || 60) <= nowHour * 60 + nowMinute)
  const actions = [
    ...(mutable && sessionEnded && (row.status !== 'Closed' || row.cc_closure_state === 'Reopened') ? [{ id: 'close', label: 'Chiudi seduta' }] : []),
    ...(mutable && futureSlot ? [{ id: 'move', label: 'Sposta' }] : []),
    ...(mutable && !row.cc_performed ? [{ id: 'cancel', label: 'Cancella' }] : []),
    ...(administrative && finalized ? [{ id: 'reopen', label: 'Riapri la chiusura' }] : []),
    ...(administrative && ['Due', 'Package Covered'].includes(row.cc_economic_state ?? '') ? [{ id: 'waive', label: 'Rinuncia economica' }] : [])
  ]
  const submit = async () => {
    if (action === 'move') {
      setMoveBusy(true); setMoveError('')
      const args = { appointment: row.name, appointment_date: moveDate, appointment_time: moveTime, reason }
      try {
        await schedule('booking.reschedule', args, true)
        feedback('Prenotazione spostata.'); setAction(''); onSuccess()
      } catch (cause) {
        const message = getError(cause)
        if (message.includes('Serve una verifica dei pagamenti prima della prossima seduta')) {
          try {
            const block = await schedule<ReschedulePaymentBlock>('booking.reschedule_payment_blockers', {
              appointment: row.name, appointment_date: moveDate, appointment_time: moveTime
            })
            if (block.blocked) { setPaymentBlock(block); setOverrideDue(moveDate); setOverrideReason('') }
            else setMoveError('La posizione dei pagamenti è cambiata. Riprova lo spostamento.')
          } catch (previewError) { setMoveError(getError(previewError)) }
        } else setMoveError(message)
      } finally { setMoveBusy(false) }
      return
    }
    if (action === 'close' && paid && !boot.payment_methods.includes(paymentMethod)) {
      feedback('Seleziona un metodo di pagamento valido.', true)
      return
    }
    const args = action === 'close' ? { appointment: row.name, paid: paid ? 1 : 0, mode_of_payment: paid ? paymentMethod : null, reason } : { appointment: row.name, reason }
    if (await run(() => ops(`lifecycle.${action}`, args, true))) setAction('')
  }
  const authorizeAndMove = async () => {
    if (!paymentBlock?.can_override) return
    setMoveBusy(true); setMoveError('')
    const args = { appointment: row.name, appointment_date: moveDate, appointment_time: moveTime, reason,
      override_reason: overrideReason, due_date: overrideDue,
      expected_references: paymentBlock.debts.map(debt => ({ reference_doctype: debt.reference_doctype, reference_name: debt.reference_name })) }
    const key = JSON.stringify(args)
    try {
      await schedule('booking.reschedule_with_payment_override', { ...args, request_key: overrideKeys.current[key] ??= requestKey() }, true)
      setPaymentBlock(null); setAction(''); feedback('Deroga registrata e prenotazione spostata.'); onSuccess()
    } catch (cause) { setMoveError(getError(cause)) }
    finally { setMoveBusy(false) }
  }
  const entries = (key: string) => Array.isArray(history?.[key]) ? history[key] as Row[] : []
  const historyCurrent=Number(history?.page || historyPage)
  const historyPages=Number(history?.total_pages || 1)
  const historyFailure=historyError&&<><FormError error={historyError}/><Button variant="secondary" onClick={()=>setHistoryRetry(v=>v+1)}>Riprova</Button></>
  const [cancelNowMs, setCancelNowMs] = useState(Date.now())
  useEffect(() => {
    if (action !== 'cancel') return
    setCancelNowMs(Date.now())
    const timer = setInterval(() => setCancelNowMs(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [action])
  const { isTimely: isTimelyNotice, noticeDisplay } = computeCancellationNotice(row.appointment_date, row.appointment_time, cancelNowMs)
  return <><Drawer title={fullName(row)} onClose={onClose}><div className="detail-summary"><Chip tone={row.status === 'Cancelled' ? 'bad' : row.cc_performed ? 'good' : 'blue'}>{row.status === 'Cancelled' ? (row.cc_late_cancellation ? 'Cancellata tardiva (< 48h)' : 'Cancellata tempestiva (≥ 48h)') : row.cc_performed ? 'Svolta' : 'Prenotata'}</Chip><h3>{serviceLabel(row.cc_service_label) || 'Seduta'}</h3><p><CalendarDays size={16} /> {displayDate(row.appointment_date)} · {time(row.appointment_time)}</p><p><UserRound size={16} /> {practitionerNameFor(row.practitioner, boot.practitioners, row.practitioner_name)}</p><p><Clock3 size={16} /> {row.duration} min · {money(row.cc_price_snapshot, row.cc_currency_snapshot || 'EUR')}</p>{canViewPayments && (
    <div className={`appointment-payment-summary ${!paymentPos ? 'warn' : paymentPos.blocked ? 'bad' : paymentPos.debts.length > 0 ? 'warn' : 'good'}`}>
      <div className="payment-summary-header">
        {paymentPosLoading ? (
          <span>Caricamento situazione pagamenti…</span>
        ) : paymentPos ? (
          <span>
            {demoPatient(row.patient, row.patient_name)} — {paymentPos.debts.length === 0
              ? 'Nessuna seduta da saldare · Posizione regolare'
              : `${paymentPos.debts.filter(d => d.doctype === 'Patient Appointment').length} ${paymentPos.debts.filter(d => d.doctype === 'Patient Appointment').length === 1 ? 'seduta da saldare' : 'sedute da saldare'} · ${money(paymentPos.debts.filter(d => d.doctype === 'Patient Appointment').reduce((sum, d) => sum + Number(d.amount || 0), 0))}${paymentPos.debts.filter(d => d.doctype === 'Sales Invoice').length > 0 ? ` (${paymentPos.debts.filter(d => d.doctype === 'Sales Invoice').length} fatt. aperte)` : ''}${paymentPos.blocked ? ' · Blocco prenotazioni' : ''}`}
          </span>
        ) : (
          <span>Verifica pagamenti paziente disponibile</span>
        )}
      </div>
      {onOpenPatientPayments && (
        <button
          type="button"
          className="payment-link-btn"
          onClick={() => {
            onClose()
            onOpenPatientPayments(row.patient,center)
          }}
        >
          Apri pagamenti e fatture →
        </button>
      )}
    </div>
  )}</div><div className="detail-tabs" role="tablist">{(['Seduta', 'Storico', 'Note'] as const).map(t => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t}</button>)}</div>
    {tab === 'Seduta' && <><div className="detail-section"><h3>Stato della seduta</h3><p>Conferma se la seduta si è svolta e se va addebitata.</p><p>Chiusura della seduta: {closureName(row.cc_closure_state)}<br />Addebito: {economyName(row.cc_economic_state)}</p>{row.status === 'Cancelled' && <p className="scope-note">{row.cc_late_cancellation ? 'Disdetta tardiva (comunicata a meno di 48 ore dalla seduta).' : 'Disdetta tempestiva (comunicata con almeno 48 ore di preavviso).'}{row.cc_economic_state === 'Waived' ? ' Applicata deroga economica autorizzata.' : ''}</p>}{row.cc_closure_state === 'Auto Locked' && !administrative && <><p className="scope-note">La giornata è chiusa. Puoi ancora indicare se la seduta si è svolta.</p>{onOpenDayClosure && <div style={{ marginTop: 8 }}><Button variant="secondary" onClick={() => onOpenDayClosure(row.appointment_date)}>Completa seduta arretrata</Button></div>}</>}<div className="action-grid">{actions.map(a => <Button key={a.id} variant={a.id === 'close' ? 'primary' : a.id === 'cancel' ? 'danger' : 'secondary'} onClick={() => setAction(a.id)}>{a.label}</Button>)}</div></div>{action && <form className="action-form" onSubmit={e => { e.preventDefault(); void submit() }}><h3>{actions.find(a => a.id === action)?.label}</h3>{action === 'cancel' && <div className="cancellation-preview-card" style={{ background: 'var(--surface-sunken, #f8fafc)', border: '1px solid var(--border-subtle, #e2e8f0)', borderRadius: 8, padding: 14, marginBottom: 16 }}><div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, flexWrap: 'wrap', gap: 6 }}><span style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-muted, #64748b)' }}>Preavviso stimato: <strong>{noticeDisplay}</strong></span><Chip tone={isTimelyNotice ? 'good' : 'warn'}>{isTimelyNotice ? 'Disdetta tempestiva (≥ 48h)' : 'Disdetta tardiva (< 48h)'}</Chip></div><div style={{ fontSize: '0.9rem', lineHeight: 1.45, marginBottom: 8, color: 'var(--text-main, #0f172a)' }}>{isTimelyNotice ? <p style={{ margin: 0 }}><strong>Esito previsto:</strong> Cancellazione con preavviso pari o superiore a 48 ore. La seduta risulterà <strong>non dovuta</strong> e l’eventuale quota pacchetto riservata verrà rilasciata alla disponibilità del paziente.</p> : <p style={{ margin: 0 }}><strong>Esito previsto:</strong> Cancellazione con preavviso inferiore a 48 ore. La seduta verrà registrata come <strong>disdetta tardiva</strong> con tariffa a carico del paziente o consumo della quota pacchetto (importo dovuto secondo tariffa o pacchetto), salvo eventuale deroga economica motivata autorizzata da Segreteria o Direzione.</p>}</div><p className="scope-note" style={{ margin: 0, fontSize: '0.78rem' }}>Orario italiano. Il preavviso definitivo viene verificato quando confermi la cancellazione.</p></div>}{action === 'waive' && <p className="scope-note">La deroga annulla l’addebito o restituisce una seduta al pacchetto. La disdetta tardiva resta nello storico.</p>}{action === 'move' && <div className="form-grid"><Field label="Nuova data"><DateInput value={moveDate} onChange={value => { setMoveDate(value); setPaymentBlock(null) }} required /></Field><Field label="Nuova ora"><Time24Input value={moveTime} onChange={value => { setMoveTime(value); setPaymentBlock(null) }} required /></Field></div>}{action === 'close' && <><label className="checkbox-row"><input type="checkbox" checked={paid} onChange={e => { setPaid(e.target.checked); setPaymentMethod('') }} /> Pagata</label>{paid && <><Field label="Metodo di pagamento" required><select value={paymentMethod} onChange={e => setPaymentMethod(e.target.value)} required><option value="">Seleziona un metodo</option>{boot.payment_methods.map(p => <option key={p} value={p}>{paymentMethodLabel(p, boot.payment_labels)}</option>)}</select></Field><p className="scope-note">Il pagamento sarà visibile nella scheda paziente. Puoi preparare la fattura in seguito.</p></>}</>}<Field label="Motivo" required><textarea value={reason} onChange={e => setReason(e.target.value)} required maxLength={2000} /></Field><FormError error={action === 'move' ? moveError : error} /><div className="form-actions"><Button type="button" variant="secondary" onClick={() => { setAction(''); setPaymentBlock(null) }}>Annulla</Button><Button disabled={busy || moveBusy} type="submit">{busy || moveBusy ? 'Salvataggio…' : 'Conferma'}</Button></div></form>}</>}
    {tab === 'Storico' && <div className="detail-section"><h3>Eventi della seduta</h3><p className="scope-note">Modifiche e motivi relativi a questa seduta. Le versioni delle note sono nella scheda Note.</p>{eventsError && <p className="inline-error" role="alert">{eventsError}</p>}{!events && !eventsError ? <p role="status">Caricamento eventi…</p> : events && <AppointmentTimeline rows={events} paymentLabels={boot.payment_labels} />}<h3>Sedute del paziente</h3>
      {historyFailure}
      {historyPages>1 && <nav aria-label="Pagine dello storico sedute" className="button-group">
        <Button variant="secondary" disabled={historyCurrent<=1} onClick={()=>setHistoryPage(historyCurrent-1)}>Precedente</Button>
        <span aria-live="polite">Pagina {historyCurrent} di {historyPages}</span>
        <Button variant="secondary" disabled={historyCurrent>=historyPages} onClick={()=>setHistoryPage(historyCurrent+1)}>Successiva</Button>
      </nav>}
      {!historyError&&(!history ? <p role="status">Caricamento sedute…</p> : entries('appointments').length ? <div className="timeline">{entries('appointments').map((a, i) => <article key={i}><strong>{displayDate(a.appointment_date)} · {serviceLabel(a.cc_service_label) || 'Seduta'}</strong><span>{closureName(a.cc_closure_state)} · {economyName(a.cc_economic_state)}</span></article>)}</div> : <Empty title="Nessuna seduta nel centro" />)}<h3>Pacchetti</h3>{entries('packages').map((p, i) => <p key={i}>{demoText(p.label)} · Residue: {String(p.remaining)}</p>)}</div>}
    {tab === 'Note' && <div className="detail-section">{historyFailure}<h3>Note organizzative</h3><NoteHistory rows={entries('organizational_notes')} onCorrect={n => { setNote(String(n.content ?? '')); setPrivateNote(false); setCorrects(String(n.name)) }} />{boot.roles.includes('CC Professional') && <><h3>Note riservate</h3><NoteHistory rows={entries('private_notes')} privateNotes onCorrect={n => { setNote(String(n.content ?? '')); setPrivateNote(true); setCorrects(String(n.name)) }} /></>}<form onSubmit={e => { e.preventDefault(); void run(() => ops('notes.add_note', { patient: row.patient, center, content: note, private: privateNote ? 1 : 0, corrects }, true), 'Nota registrata.') }}><Field label={corrects ? "Rettifica nota" : "Nuova nota"}><textarea required value={note} onChange={e => setNote(e.target.value)} maxLength={100000} /></Field>{boot.roles.includes('CC Professional') && <label className="checkbox-row"><input type="checkbox" checked={privateNote} onChange={e => setPrivateNote(e.target.checked)} /> Nota professionale riservata</label>}<FormError error={error} /><Button disabled={busy || !note} type="submit">{corrects ? "Registra rettifica" : "Aggiungi nota"}</Button></form></div>}
  </Drawer>{paymentBlock && <Modal title="Verifica pagamenti prima dello spostamento" onClose={() => { setPaymentBlock(null); setMoveError('') }}><p className="scope-note">La prenotazione resta invariata finché la verifica non viene completata.</p>{paymentBlock.can_override ? <form onSubmit={e => { e.preventDefault(); void authorizeAndMove() }}><p>Posizioni che impediscono lo spostamento:</p><ul className="payment-block-list">{paymentBlock.debts.map((debt, index) => <li key={`${debt.reference_doctype}:${debt.reference_name}`}><strong>{debt.reference_doctype === 'Sales Invoice' ? 'Fattura' : 'Seduta non fatturata'} {index + 1}</strong><span>{money(debt.amount, debt.currency)} · scadenza {displayDate(debt.due_date)} · {centerNameFor(debt.center, boot.centers)}</span></li>)}</ul><p className="scope-note">Debito, fatture e scadenze originarie restano conservati nello storico.</p><Field label="Motivazione della deroga" required><textarea value={overrideReason} onChange={e => setOverrideReason(e.target.value)} required maxLength={2000} /></Field><Field label="Nuova scadenza" required><DateInput value={overrideDue} onChange={setOverrideDue} required /></Field><FormError error={moveError} /><div className="form-actions"><Button type="button" variant="secondary" onClick={() => { setPaymentBlock(null); setMoveError('') }}>Annulla</Button><Button disabled={moveBusy || !overrideReason.trim() || !overrideDue} type="submit">{moveBusy ? 'Verifica in corso…' : 'Autorizza e procedi'}</Button></div></form> : <><p role="alert">Serve una verifica dei pagamenti. Contatta la segreteria o la Direzione: il tuo ruolo non può autorizzare una deroga.</p><div className="form-actions"><Button onClick={() => setPaymentBlock(null)}>Chiudi</Button></div></>}</Modal>}</>
}

const genderNames: Record<string, string> = {
  Male: 'Maschile', Female: 'Femminile', Other: 'Altro', Unknown: 'Non indicato',
  Nonbinary: 'Non binario', 'Non-binary': 'Non binario', 'Prefer not to say': 'Preferisce non indicarlo'
}
const genderName = (value: string) => genderNames[value] ?? value

function ProfessionalGender({center, value, onChange}: {center: string; value: string; onChange: (value: string) => void}) {
  const [values, setValues] = useState<string[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    ops<{genders: string[]}>('profiles.patient_creation_options', {center})
      .then(data => {if (live) setValues(data.genders)})
      .catch(() => {if (live) setError('Elenco dei generi non disponibile.')})
    return () => {live = false}
  }, [center])
  const options = value && !values.includes(value) ? [value, ...values] : values
  return <Field label="Genere"><select value={value} onChange={event => onChange(event.target.value)} disabled={Boolean(error)}>
    <option value="">Non indicato</option>
    {options.map(item => <option key={item} value={item}>{genderName(item)}</option>)}
  </select>{error && <small role="status">{error}</small>}</Field>
}

function NewPatient({ center, centers, onClose, onCreated }: { center: string; centers: Boot['centers']; onClose: () => void; onCreated: (patient: Patient) => void }) {
  const [targetCenter, setTargetCenter] = useState(center)
  const [draft, setDraft] = useState({ first_name: '', last_name: '', email: '', mobile: '', phone: '', sex: '', uid: '', ts_preference: '', reason: '' })
  const [genders, setGenders] = useState<string[]>([])
  const [operationalIntake, setOperationalIntake] = useState(false)
  const [presentationIntake, setPresentationIntake] = useState<boolean | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [payerMode, setPayerMode] = useState<'self' | 'existing' | 'new'>('self')
  const [payerCustomer, setPayerCustomer] = useState('')
  const [payerSearch, setPayerSearch] = useState('')
  const [payerOptions, setPayerOptions] = useState<Array<{name:string;label:string;tax_hint?:string}>>([])
  const [payerFirst, setPayerFirst] = useState('')
  const [payerLast, setPayerLast] = useState('')
  const [payerTaxId, setPayerTaxId] = useState('')
  const key = useRef(requestKey())
  useEffect(() => { let live = true; ops<{ genders: string[]; presentation_intake?: boolean; operational_intake?: boolean }>('profiles.patient_creation_options', { center: targetCenter }).then(result => { if (live) {setGenders(result.genders);setPresentationIntake(Boolean(result.presentation_intake));setOperationalIntake(Boolean(result.operational_intake))} }).catch(e => { if (live) setError(getError(e)) }); return () => { live = false } }, [targetCenter])
  useEffect(() => {
    if (payerMode !== 'existing') return
    let live = true
    ops<Array<{name:string;label:string;tax_hint?:string}>>('profiles.fiscal_payers', {center: targetCenter, search:payerSearch})
      .then(rows => { if (live) setPayerOptions(rows) })
      .catch(e => { if (live) setError(getError(e)) })
    return () => { live = false }
  }, [targetCenter, payerMode, payerSearch])
  const choosePayer = (mode: 'self' | 'existing' | 'new') => {
    key.current = requestKey(); setPayerMode(mode); setPayerCustomer(''); setError('')
  }
  const change = (field: keyof typeof draft, value: string) => { key.current = requestKey(); setDraft(old => ({ ...old, [field]: value })) }
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError('')
    try {
      const fiscal = payerMode === 'existing' ? {payer_mode:payerMode, payer_customer:payerCustomer}
        : payerMode === 'new' ? {payer_mode:payerMode, payer_first_name:payerFirst, payer_last_name:payerLast, payer_tax_id:payerTaxId}
        : {payer_mode:'self'}
      const result = await ops<{ name: string }>('workspace.create_patient', { center: targetCenter, ...draft, ...fiscal, practitioner: null, request_key: key.current }, true)
      onCreated({ name: result.name, patient_name: [draft.first_name, draft.last_name].filter(Boolean).join(' '), centers: [targetCenter], primary_center: targetCenter })
    } catch (e) { setError(getError(e)) } finally { setBusy(false) }
  }
  return <Modal title="Nuovo paziente" onClose={onClose}><form onSubmit={event => void submit(event)}>
    {presentationIntake === false && !operationalIntake && <p className="scope-note">Ambiente sintetico: nome e identificativo iniziano con SYNTHETIC; email solo example.invalid.</p>}
    {centers.length > 1 && <Field label="Sede di registrazione" required><select value={targetCenter} onChange={e => { key.current = requestKey(); setTargetCenter(e.target.value) }}>{sortCenters(centers).map(c => <option key={c.name} value={c.name}>{centerName(c)}</option>)}</select></Field>}
    <Field label="Nome" required><input required maxLength={140} value={draft.first_name} onChange={e => change('first_name', e.target.value)} /></Field>
    <Field label="Cognome"><input maxLength={140} value={draft.last_name} onChange={e => change('last_name', e.target.value)} /></Field>
    <Field label="Sesso anagrafico" required><select required value={draft.sex} onChange={e => change('sex', e.target.value)}><option value="">Seleziona</option>{genders.map(value => <option key={value} value={value}>{genderName(value)}</option>)}</select></Field>
    {presentationIntake === false && <>
      <Field label={operationalIntake ? "Identificativo paziente" : "Identificativo sintetico"} required><input required maxLength={140} value={draft.uid} onChange={e => change('uid', e.target.value)} /></Field>
      <Field label="Email"><input type="email" maxLength={140} value={draft.email} onChange={e => change('email', e.target.value)} /></Field>
      <Field label="Telefono"><input type="tel" maxLength={140} value={draft.phone} onChange={e => change('phone', e.target.value)} /></Field>
      <Field label="Cellulare"><input type="tel" maxLength={140} value={draft.mobile} onChange={e => change('mobile', e.target.value)} /></Field>
    </>}
    <fieldset className="detail-section">
      <legend><strong>Intestatario fiscale</strong></legend>
      <label><input type="radio" name="payer-mode" checked={payerMode === 'self'} onChange={() => choosePayer('self')} /> Il paziente stesso</label>
      <label><input type="radio" name="payer-mode" checked={payerMode === 'existing'} onChange={() => choosePayer('existing')} /> Un'altra persona già registrata</label>
      <label><input type="radio" name="payer-mode" checked={payerMode === 'new'} onChange={() => choosePayer('new')} /> Una nuova persona</label>
      {payerMode === 'self' && <p className="scope-note">I dati del paziente sono utilizzati anche per l'intestazione, senza ricompilarli.</p>}
      {payerMode === 'existing' && <>
        <Field label="Cerca intestatario fiscale"><input value={payerSearch} onChange={e => {setPayerSearch(e.target.value);key.current=requestKey()}} placeholder="Nome o identificativo fiscale" /></Field>
        <Field label="Seleziona intestatario fiscale" required><select required value={payerCustomer} onChange={e => {setPayerCustomer(e.target.value);key.current=requestKey()}}><option value="">Seleziona una persona</option>{payerOptions.map(row => <option value={row.name} key={row.name}>{row.label}{row.tax_hint ? ' · '+row.tax_hint : ''}</option>)}</select></Field>
      </>}
      {payerMode === 'new' && <>
        <Field label="Nome intestatario" required><input required maxLength={140} value={payerFirst} onChange={e => {setPayerFirst(e.target.value);key.current=requestKey()}} /></Field>
        <Field label="Cognome intestatario" required><input required maxLength={140} value={payerLast} onChange={e => {setPayerLast(e.target.value);key.current=requestKey()}} /></Field>
        {!presentationIntake && <Field label={operationalIntake?"Codice fiscale intestatario":"Identificativo fiscale intestatario"} required><input required minLength={operationalIntake?16:1} maxLength={operationalIntake?16:50} value={payerTaxId} onChange={e => {setPayerTaxId(e.target.value);key.current=requestKey()}} /></Field>}
      </>}
    </fieldset>
    <Field label="Sistema Tessera Sanitaria — trasmissione spese"><select value={draft.ts_preference} onChange={e => change('ts_preference', e.target.value)}><option value="">Informazione non registrata</option><option value="No Opposition">Non si oppone all'invio</option><option value="Opposed">Si oppone all'invio — non trasmettere</option></select></Field>
    <p className="scope-note">La preferenza non attiva invii e non modifica le scelte sulle singole spese.</p>
    <Field label="Motivo" required><textarea required maxLength={500} value={draft.reason} onChange={e => change('reason', e.target.value)} /></Field>
    <FormError error={error} /><div className="form-actions"><Button type="button" variant="secondary" onClick={onClose}>Annulla</Button><Button type="submit" disabled={busy || !genders.length || (payerMode === 'existing' && !payerCustomer) || (payerMode === 'new' && (!payerFirst.trim() || !payerLast.trim() || (!presentationIntake && !payerTaxId.trim())))}>{busy ? 'Salvataggio…' : 'Crea paziente'}</Button></div>
  </form></Modal>
}

export function Patients({ boot, center, feedback, refreshBoot, financeBoot, onOpenReport }: Context & {
  refreshBoot: () => Promise<void>;
  financeBoot?: FinanceBoot | null;
  onOpenReport?: (patientId?: string) => void;
}) {
  const [search, setSearch] = useState('')
  const [siteFilter, setSiteFilter] = useState(() => boot.centers.length > 1 ? '*' : center)
  const [creating, setCreating] = useState(false)
  const actorScope = boot.actor?.user || center
  const queryCenter = boot.centers.length > 1 ? siteFilter : center
  const cacheKey = `patients:${actorScope}:${queryCenter}:${search}`
  const initialPatients = getCached<{ patients: Patient[]; truncated: boolean }>(cacheKey)
  const [rows, setRows] = useState<Patient[]>(() => initialPatients?.patients ?? [])
  useEffect(() => { if (boot.centers.length <= 1) setSiteFilter(center) }, [boot.centers.length, center])
  const [selected, setSelected] = useState<Patient | null>(() => {
    const id = new URLSearchParams(location.search).get('patient')
    return id ? boot.patients.find(row => row.name === id) ?? { name: id, patient_name: '' } : null
  })
  const initialTab = new URLSearchParams(location.search).get('tab') as 'Riepilogo' | 'Sedute' | 'Assegnazioni' | 'Note' | 'Pacchetti' | 'Pagamenti' | null
  const listScroll = useRef(0)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(() => !initialPatients)
  const [truncated, setTruncated] = useState(() => Boolean(initialPatients?.truncated))
  useEffect(() => {
    const onBack = () => {
      const id = new URLSearchParams(location.search).get('patient')
      setSelected(id ? boot.patients.find(row => row.name === id) ?? { name: id, patient_name: '' } : null)
    }
    addEventListener('popstate', onBack)
    return () => removeEventListener('popstate', onBack)
  }, [boot.patients])
  const openPatient = (patient: Patient) => {
    listScroll.current = scrollY
    const url = new URL(location.href); url.searchParams.set('patient', patient.name); url.searchParams.delete('tab')
    history.pushState(null, '', url)
    setSelected(patient)
    window.scrollTo(0, 0)
  }
  const closePatient = () => {
    const url = new URL(location.href); url.searchParams.delete('patient'); url.searchParams.delete('tab')
    history.replaceState(null, '', url)
    setSelected(null)
    requestAnimationFrame(() => window.scrollTo(0, listScroll.current))
  }
  useEffect(() => {
    if (!queryCenter) return
    const term = search.trim().toLocaleLowerCase('it-IT')
    const aliases = term && (queryCenter === '*' || queryCenter === center) ? boot.patients.filter(row =>
      demoPatient(row.name, row.patient_name, row.first_name, row.last_name).toLocaleLowerCase('it-IT').includes(term)) : []
    const cached = getCached<{ patients: Patient[]; truncated: boolean }>(cacheKey)
    let live = true
    if (cached) {
      setRows(cached.patients); setTruncated(cached.truncated); setError(''); setLoading(false)
    } else {
      setRows([]); setLoading(true); setError(''); setTruncated(false)
    }
    ops<{ patients: Patient[]; truncated: boolean }>('workspace.patient_search', { center: queryCenter, query: search })
      .then(result => {
        if (!live) return
        const rawMerged = [...new Map([...result.patients, ...aliases].map(row => [row.name, row])).values()]
        const merged = queryCenter !== '*' && !term ? rawMerged.filter(row => row.active_assignment !== false) : rawMerged
        const sliced = merged.slice(0, 50)
        const isTruncated = result.truncated || merged.length > 50
        setRows(sliced); setTruncated(isTruncated); setError(''); setLoading(false)
        setCached(cacheKey, { patients: sliced, truncated: isTruncated })
      })
      .catch(cause => { if (live) { setRows([]); setError(getError(cause)); setLoading(false) } })
    return () => { live = false }
  }, [center, queryCenter, search, boot, cacheKey])
  const selectedPatientCenter = selected?.primary_center || selected?.centers?.[0] || (siteFilter !== '*' ? siteFilter : center)
  const patientColumns = [
    { key: 'patient_name', label: 'Paziente', render: (value: unknown, row: Row) => <strong>{demoPatient(row.name, value, row.first_name, row.last_name)}</strong> },
    ...(boot.centers.length > 1 ? [{ key: 'centers', label: 'Sede', render: (value: unknown, row: Row) => <SiteBadges centers={Array.isArray(value) ? value as string[] : undefined} allCenters={boot.centers} fallback={typeof row.primary_center === 'string' && row.active_assignment !== false ? row.primary_center : (siteFilter !== '*' && row.active_assignment !== false ? siteFilter : undefined)} /> }] : []),
    { key: 'active_assignment', label: 'Stato', render: (value: unknown) => value === false ? <Chip tone="warn">Storico</Chip> : <Chip tone="good">Attivo</Chip> },
    { key: 'name', label: '', render: () => <ArrowRight size={17} aria-hidden="true" /> }
  ]
  return selected ? <PatientDetail key={`${selectedPatientCenter}:${selected.name}`} boot={boot} financeBoot={financeBoot} patient={selected} center={selectedPatientCenter} feedback={feedback} initialTab={initialTab ?? undefined} onOpenReport={onOpenReport} onClose={closePatient} onSuccess={() => { void refreshBoot() }} /> : <><Heading eyebrow="AREA OPERATIVA" title="Pazienti" subtitle="Anagrafica unificata dei pazienti del centro." action={boot.roles.includes('CC Manager') ? <Button onClick={() => setCreating(true)}><Plus size={17} aria-hidden="true" /> Nuovo paziente</Button> : undefined} /><section className="panel"><div className="panel-toolbar"><div className="panel-title"><h2>Elenco pazienti</h2><p>{loading && !rows.length ? (siteFilter === '*' ? 'Tutte le sedi' : shortSiteFor(siteFilter, boot.centers)) : `${rows.length} ${rows.length === 1 ? 'paziente' : 'pazienti'}${siteFilter === '*' ? ' · tutte le sedi' : ` · ${shortSiteFor(siteFilter, boot.centers)}`}`}</p></div><div className="toolbar-right"><SiteFilterPills value={siteFilter} onChange={next => { setSiteFilter(next); setSearch('') }} centers={boot.centers} label="Filtra pazienti per sede" /><label className="search-inline"><Search size={17} /><input placeholder="Cerca per nome o codice" aria-label="Cerca pazienti" value={search} onChange={event => setSearch(event.target.value)} /></label></div></div>{loading && <p className="panel-loading" role="status">Caricamento pazienti…</p>}{error && <p className="inline-error" role="alert">{error}</p>}{truncated && <p className="scope-note">Mostrati i primi 50 risultati. Affina la ricerca.</p>}{!loading && !error && (rows.length ? <DataTable rows={rows as unknown as Row[]} columns={patientColumns} onRow={row => openPatient(row as Patient)} /> : <Empty title="Nessun paziente trovato nel centro." />)}</section>{creating && <NewPatient center={siteFilter !== '*' ? siteFilter : center} centers={boot.centers} onClose={() => setCreating(false)} onCreated={patient => { setCreating(false); openPatient(patient); void refreshBoot() }} />}</>
}

function NewProfessional({ center, centers, onClose, onCreated }: { center: string; centers: Boot['centers']; onClose: () => void; onCreated: (practitioner: Practitioner, firstAccessUrl?: string) => void }) {
  const [targetCenter, setTargetCenter] = useState(center)
  const [draft, setDraft] = useState({ first_name: '', middle_name: '', last_name: '', email: '', user: '', account_mode: 'new', mobile_phone: '', residence_phone: '', office_phone: '', practitioner_type: '', hospital: '', gender: '', reason: '' })
  const [accounts, setAccounts] = useState<{name:string; label:string}[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const key = useRef(requestKey())
  useEffect(() => { let live = true; ops<{name:string; label:string}[]>('profiles.practitioner_access_candidates', {center: targetCenter}).then(rows => { if (live) setAccounts(rows) }).catch(e => { if (live) setError(getError(e)) }); return () => { live = false } }, [targetCenter])
  const change = (field: keyof typeof draft, value: string) => { key.current = requestKey(); setDraft(old => ({ ...old, [field]: value })) }
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError('')
    try {
      const result = await ops<{ name: string; first_access_url?: string }>('profiles.practitioner_create', { center: targetCenter, ...draft, request_key: key.current }, true)
      onCreated({ name: result.name, practitioner_name: [draft.first_name, draft.last_name].filter(Boolean).join(' '), first_name: draft.first_name, last_name: draft.last_name, status: 'Active', centers: [targetCenter], primary_center: targetCenter }, result.first_access_url)
    } catch (e) { setError(getError(e)) } finally { setBusy(false) }
  }
  return <Modal title="Nuovo professionista" onClose={onClose}><form onSubmit={event => void submit(event)}>
    <p className="scope-note">Crea e attiva un account personale oppure associa un account autorizzato. Nessun invito viene inviato automaticamente.</p>
    {centers.length > 1 && <Field label="Sede" required><select value={targetCenter} onChange={e => { key.current = requestKey(); setTargetCenter(e.target.value) }}>{sortCenters(centers).map(c => <option key={c.name} value={c.name}>{centerName(c)}</option>)}</select></Field>}
    <Field label="Nome" required><input required maxLength={140} value={draft.first_name} onChange={e => change('first_name', e.target.value)} /></Field>
    <Field label="Secondo nome"><input maxLength={140} value={draft.middle_name} onChange={e => change('middle_name', e.target.value)} /></Field>
    <Field label="Cognome" required><input required maxLength={140} value={draft.last_name} onChange={e => change('last_name', e.target.value)} /></Field>
    <Field label="Email personale iniziale (contatto e accesso)" required><input required type="email" maxLength={140} value={draft.email} onChange={e => change('email', e.target.value)} /></Field>
    <Field label="Gestione account" required><select value={draft.account_mode} onChange={e => change('account_mode', e.target.value)}><option value="new">Crea account personale</option><option value="existing">Associa account autorizzato</option></select></Field>
    {draft.account_mode === 'existing' ? <><Field label="Account personale" required><select required value={draft.user} onChange={e => change('user', e.target.value)}><option value="">Seleziona</option>{accounts.map(account => <option key={account.name} value={account.name}>{account.label} — {account.name}</option>)}</select></Field>{!accounts.length && <p className="scope-note">Non ci sono account personali disponibili e autorizzati per il centro.</p>}</> : <p className="scope-note">Il professionista e il suo account saranno attivi. Il link di primo accesso sarà mostrato una sola volta.</p>}
    <Field label="Cellulare"><input type="tel" maxLength={140} value={draft.mobile_phone} onChange={e => change('mobile_phone', e.target.value)} /></Field>
    <Field label="Telefono"><input type="tel" maxLength={140} value={draft.residence_phone} onChange={e => change('residence_phone', e.target.value)} /></Field>
    <Field label="Telefono ufficio"><input type="tel" maxLength={140} value={draft.office_phone} onChange={e => change('office_phone', e.target.value)} /></Field>
    <Field label="Tipo professionista"><select value={draft.practitioner_type} onChange={e => change('practitioner_type', e.target.value)}><option value="">Non indicato</option><option value="Internal">Interno</option><option value="External">Esterno</option></select></Field>
    <Field label="Struttura"><input maxLength={140} value={draft.hospital} onChange={e => change('hospital', e.target.value)} /></Field>
    <ProfessionalGender center={targetCenter} value={draft.gender} onChange={value => change('gender', value)} />
    <Field label="Motivo" required><textarea required maxLength={500} value={draft.reason} onChange={e => change('reason', e.target.value)} /></Field>
    <FormError error={error} /><div className="form-actions"><Button type="button" variant="secondary" onClick={onClose}>Annulla</Button><Button type="submit" disabled={busy}>{busy ? 'Salvataggio…' : 'Crea e attiva'}</Button></div>
  </form></Modal>
}

export function Professionals({ boot, center, financeBoot, feedback }: { boot: Boot; center: string; financeBoot?: FinanceBoot | null; feedback: Feedback }) {
  const [query, setQuery] = useState('')
  const [siteFilter, setSiteFilter] = useState(() => boot.centers.length > 1 ? '*' : center)
  const [creating, setCreating] = useState(false)
  useEffect(() => { if (boot.centers.length <= 1) setSiteFilter(center) }, [boot.centers.length, center])
  const [firstAccess, setFirstAccess] = useState<{name:string; url:string} | null>(null)
  const listScroll = useRef(0)
  const actorScope = boot.actor?.user || center
  const queryCenter = boot.centers.length > 1 ? siteFilter : center
  const canReadProfile = boot.roles.includes('CC Manager') || boot.roles.includes('CC Professional')
  const term = query.trim()
  const listCacheKey = `professionals:${actorScope}:${queryCenter}:${term}`
  const initialProList = canReadProfile ? getCached<{ rows: Practitioner[]; has_more: boolean }>(listCacheKey) : undefined
  const [rows, setRows] = useState<Practitioner[]>(() => initialProList?.rows ?? [])
  const [hasMore, setHasMore] = useState(() => Boolean(initialProList?.has_more))
  const [selected, setSelected] = useState<Practitioner | null>(() => {
    const id = new URLSearchParams(location.search).get('practitioner')
    return id ? boot.practitioners.find(row => row.name === id) ?? { name: id, practitioner_name: '' } : null
  })
  const [detail, setDetail] = useState<Row | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(() => canReadProfile ? !initialProList : false)
  const [detailLoading, setDetailLoading] = useState(false)
  const [editing, setEditing] = useState(false)
  const [editFirst, setEditFirst] = useState('')
  const [editLast, setEditLast] = useState('')
  const [editExtras, setEditExtras] = useState<Row>({})
  const [profileHistory, setProfileHistory] = useState<Row[]>([])
  const [profileHistoryError, setProfileHistoryError] = useState('')
  const [editReason, setEditReason] = useState('')
  const [editBusy, setEditBusy] = useState(false)
  const [loginEditing, setLoginEditing] = useState(false)
  const [loginEmail, setLoginEmail] = useState('')
  const [loginReason, setLoginReason] = useState('')
  const [loginBusy, setLoginBusy] = useState(false)
  const loginKey = useRef('')
  const [regenEditing, setRegenEditing] = useState(false)
  const [regenReason, setRegenReason] = useState('')
  const [regenBusy, setRegenBusy] = useState(false)
  const regenKey = useRef('')
  const [stateEditing, setStateEditing] = useState(false)
  const [stateReason, setStateReason] = useState('')
  const [stateBusy, setStateBusy] = useState(false)
  const [linking, setLinking] = useState(false)
  const [linkUser, setLinkUser] = useState('')
  const [linkReason, setLinkReason] = useState('')
  const [linkConfirmEmail, setLinkConfirmEmail] = useState('')
  const [linkUsers, setLinkUsers] = useState<{name:string; label:string}[]>([])
  const [linkBusy, setLinkBusy] = useState(false)
  const editKeys = useRef<Record<string, string>>({})
  const searchGeneration = useRef(0)
  // term and canReadProfile resolved above for initial cache hydration
  useEffect(() => {
    const onBack = () => {
      setFirstAccess(null)
      const id = new URLSearchParams(location.search).get('practitioner')
      setSelected(id ? boot.practitioners.find(row => row.name === id) ?? { name: id, practitioner_name: '' } : null)
    }
    addEventListener('popstate', onBack)
    return () => removeEventListener('popstate', onBack)
  }, [boot.practitioners])
  useEffect(() => { setFirstAccess(null) }, [center])
  const openPractitioner = (row: Practitioner) => {
    setFirstAccess(null)
    listScroll.current = scrollY
    const url = new URL(location.href); url.searchParams.set('practitioner', row.name)
    history.pushState(null, '', url)
    setSelected(row); setDetail(null); setError(''); setEditing(false)
    window.scrollTo(0, 0)
  }
  const closePractitioner = () => {
    setFirstAccess(null)
    const url = new URL(location.href); url.searchParams.delete('practitioner')
    history.replaceState(null, '', url)
    setSelected(null); setDetail(null); setEditing(false)
    requestAnimationFrame(() => window.scrollTo(0, listScroll.current))
  }
  useEffect(() => {
    searchGeneration.current += 1
    if (!canReadProfile) {
      const needle = term.toLocaleLowerCase('it-IT')
      const source = boot.all_practitioners?.length ? boot.all_practitioners : boot.practitioners
      setRows(source.filter(row => (queryCenter === '*' || !row.centers?.length || row.centers.includes(queryCenter)) && practitionerName(row).toLocaleLowerCase('it-IT').includes(needle)))
      setHasMore(false); setError(''); setLoading(false)
      return
    }
    const cached = getCached<{ rows: Practitioner[]; has_more: boolean }>(listCacheKey)
    let live = true
    if (cached) {
      setRows(cached.rows); setHasMore(cached.has_more); setError(''); setLoading(false)
    } else {
      setRows([]); setHasMore(false); setError(''); setLoading(true)
    }
    const runFetch = () => {
      ops<{ rows: Practitioner[]; has_more: boolean }>('profiles.practitioners', { center: queryCenter, limit: 50, offset: 0, search: term })
        .then(result => {
          if (!live) return
          setRows(result.rows); setHasMore(result.has_more); setError('')
          setCached(listCacheKey, result)
        })
        .catch(cause => { if (live) { setRows([]); setError(getError(cause)) } })
        .finally(() => { if (live) setLoading(false) })
    }
    if (!term) {
      runFetch()
      return () => { live = false }
    }
    const timer = window.setTimeout(runFetch, 180)
    return () => { live = false; clearTimeout(timer) }
  }, [center, queryCenter, term, boot, canReadProfile, listCacheKey])
  const more = async () => {
    const queryCenter = boot.centers.length > 1 ? siteFilter : center
    const generation = searchGeneration.current
    setLoading(true); setError('')
    try {
      const result = await ops<{ rows: Practitioner[]; has_more: boolean }>('profiles.practitioners', { center: queryCenter, limit: 50, offset: rows.length, search: term })
      if (generation === searchGeneration.current) { setRows(current => [...current, ...result.rows]); setHasMore(result.has_more) }
    } catch (cause) { if (generation === searchGeneration.current) setError(getError(cause)) }
    finally { if (generation === searchGeneration.current) setLoading(false) }
  }
  const detailCenter = selected?.primary_center || selected?.centers?.[0] || (siteFilter !== '*' ? siteFilter : center)
  useEffect(() => {
    if (!selected || !canReadProfile) return
    const detailKey = `practitioner-detail:${actorScope}:${detailCenter}:${selected.name}`
    const cachedDetail = getCached<Row>(detailKey)
    let live = true
    if (cachedDetail) {
      setDetail(cachedDetail); setDetailLoading(false); setError('')
    } else {
      setDetailLoading(true); setError(''); setDetail(null)
    }
    ops<Row>('profiles.practitioner_detail', { center: detailCenter, name: selected.name })
      .then(value => { if (live) { setDetail(value); setCached(detailKey, value) } })
      .catch(cause => { if (live) { setDetail(null); setError(getError(cause)) } })
      .finally(() => { if (live) setDetailLoading(false) })
    return () => { live = false }
  }, [selected, detailCenter, canReadProfile, actorScope])
  useEffect(() => {
    if (!selected || !boot.roles.includes('CC Manager')) return
    let live = true
    setProfileHistory([]); setProfileHistoryError('')
    ops<Row[]>('profiles.practitioner_history', {center: detailCenter, name:selected.name}).then(rows => { if (!Array.isArray(rows)) throw new Error('Storico non disponibile'); if (live) setProfileHistory(rows) }).catch(e => { if (live) setProfileHistoryError(getError(e)) })
    return () => { live = false }
  }, [selected, detailCenter, boot.roles])
  const selectedStatus = String(detail?.status ?? selected?.status ?? '')
  return selected ? <article className="professional-detail-page"><header className="patient-page-header"><button className="patient-back" type="button" onClick={closePractitioner}>← Torna ai professionisti</button><h1>{practitionerName(selected)}</h1></header><div className="detail-summary"><Chip tone={!selectedStatus ? 'neutral' : selectedStatus !== 'Active' ? 'warn' : 'good'}>{!selectedStatus ? 'Stato non disponibile' : selectedStatus !== 'Active' ? 'Non attivo' : 'Attivo nel centro'}</Chip><p>Centro: {selected.centers?.length ? selected.centers.map(c => centerNameFor(c, boot.centers)).join(' · ') : centerNameFor(detailCenter, boot.centers)}</p>{detail && <p>{detail.user_id ? detail.account_enabled ? 'Account personale attivo' : 'Account personale non attivo' : 'Account personale non collegato'}</p>}{firstAccess?.name === selected.name && <div role="status"><p>Primo accesso: consegna il link al professionista tramite un canale riservato. Va aperto in una finestra riservata; sarà mostrato una sola volta.</p><input aria-label="Link personale di primo accesso" readOnly value={firstAccess.url} /><Button variant="secondary" onClick={() => setFirstAccess(null)}>Ho conservato il link</Button></div>}</div>{detailLoading && <p className="detail-section" role="status">Caricamento scheda…</p>}{error && <p className="detail-section inline-error" role="alert">{error}</p>}{detail && <section className="detail-section"><h2>Profilo</h2><dl className="property-list">{syntheticCode(detail.first_name) ? <div><dt>Identità</dt><dd>{practitionerName(selected)}</dd></div> : <><div><dt>Nome</dt><dd>{String(detail.first_name ?? '—')}</dd></div><div><dt>Secondo nome</dt><dd>{String(detail.middle_name || '—')}</dd></div><div><dt>Cognome</dt><dd>{String(detail.last_name ?? '—')}</dd></div></>}<div><dt>Cellulare</dt><dd>{String(detail.mobile_phone || '—')}</dd></div><div><dt>Telefono</dt><dd>{String(detail.residence_phone || '—')}</dd></div><div><dt>Telefono ufficio</dt><dd>{String(detail.office_phone || '—')}</dd></div><div><dt>Tipo professionista</dt><dd>{detail.practitioner_type === 'Internal' ? 'Interno' : detail.practitioner_type === 'External' ? 'Esterno' : 'Non indicato'}</dd></div><div><dt>Struttura</dt><dd>{String(detail.hospital || '—')}</dd></div><div><dt>Genere</dt><dd>{genderName(String(detail.gender || '—'))}</dd></div><div><dt>Email di contatto</dt><dd>{String(detail.email_id || '—')}</dd></div><div><dt>Email di accesso</dt><dd>{String(detail.login_email || '—')}</dd></div></dl>{boot.roles.includes('CC Manager') && <Disclosure summary="Storico modifiche">{profileHistoryError && <p role="alert">{profileHistoryError}</p>}{profileHistory.map((event,index) => <p key={index}>{displayDate(event.event_time)} · {auditActorName(event.actor)} · {Array.isArray(event.fields) ? event.fields.map(field => professionalAuditNames[String(field)] ?? 'altro dato').join(', ') : 'dati del profilo'}</p>)}{!profileHistoryError && !profileHistory.length && <p>Nessuna modifica registrata.</p>}</Disclosure>}<div className="button-group professional-actions">{boot.roles.includes('CC Manager') && detail.name === selected.name && <Button variant="secondary" onClick={() => { setEditFirst(syntheticCode(detail.first_name) ? '' : String(detail.first_name ?? '')); setEditLast(syntheticCode(detail.last_name) ? '' : String(detail.last_name ?? '')); setEditExtras({ ...Object.fromEntries(['middle_name','mobile_phone','residence_phone','office_phone','practitioner_type','hospital','gender'].map(k => [k, detail[k] ?? ''])), email: detail.email_id ?? '', contact_version: detail.contact_modified ?? '' }); setEditReason(''); setEditing(true) }}>Modifica professionista</Button>}{boot.roles.includes('CC Manager') && !detail.user_id && <Button variant="secondary" onClick={() => { setLinkUser(''); setLinkReason(''); setLinkConfirmEmail(''); setLinkUsers([]); setLinking(true); ops<{name:string; label:string}[]>('profiles.practitioner_access_candidates', {center: detailCenter, name:selected.name}).then(setLinkUsers).catch(cause => setError(getError(cause))) }}>Collega accesso personale</Button>}{linking && <form className="action-form" onSubmit={event => { event.preventDefault(); setLinkBusy(true); setError(''); ops('profiles.practitioner_link_user', {center: detailCenter, name:selected.name, user:linkUser, expected_version:String(detail.modified), reason:linkReason, confirm_email:linkConfirmEmail}, true).then(async () => { const fresh = await ops<Row>('profiles.practitioner_detail', {center: detailCenter, name:selected.name}); setDetail(fresh); setSelected({...selected}); setLinking(false) }).catch(cause => setError(getError(cause))).finally(() => setLinkBusy(false)) }}><p>Seleziona un utente personale già autorizzato per questo centro.</p><Field label="Utente personale" required><select required value={linkUser} onChange={event => setLinkUser(event.target.value)}><option value="">Seleziona</option>{linkUsers.map(user => <option key={user.name} value={user.name}>{user.label}</option>)}</select></Field>{!linkUsers.length && <p className="scope-note">Nessun utente professionista disponibile per questo centro.</p>}<Field label="Conferma email account" required><input type="email" required maxLength={140} value={linkConfirmEmail} onChange={event => setLinkConfirmEmail(event.target.value)} /></Field><Field label="Motivo del collegamento" required><textarea required maxLength={500} value={linkReason} onChange={event => setLinkReason(event.target.value)} /></Field><div className="form-actions"><Button type="button" variant="secondary" onClick={() => setLinking(false)}>Annulla</Button><Button type="submit" disabled={linkBusy || !linkUser}>{linkBusy ? 'Salvataggio…' : 'Collega accesso'}</Button></div></form>}{boot.roles.includes('CC Manager') && !!detail.user_id && !!detail.account_enabled && selectedStatus === 'Active' && <Button variant="secondary" onClick={() => { setLoginEmail(String(detail.login_email ?? '')); setLoginReason(''); loginKey.current = requestKey(); setLoginEditing(true) }}>Modifica email di accesso</Button>}{loginEditing && <form className="action-form" onSubmit={event => { event.preventDefault(); setFirstAccess(null); setLoginBusy(true); setError(''); ops('profiles.practitioner_change_login_email', {center: detailCenter, name:selected.name, email:loginEmail, expected_version:String(detail.modified), request_key:loginKey.current, reason:loginReason}, true).then(async () => { const fresh = await ops<Row>('profiles.practitioner_detail', {center: detailCenter, name:selected.name}); setFirstAccess(null); setDetail(fresh); setLoginEditing(false) }).catch(cause => setError(getError(cause))).finally(() => setLoginBusy(false)) }}><p>Il professionista sarà disconnesso e i link precedenti saranno invalidati. L’email di contatto resterà distinta.</p><Field label="Nuova email di accesso" required><input type="email" required maxLength={140} value={loginEmail} onChange={event => setLoginEmail(event.target.value)} /></Field><Field label="Motivo della modifica accesso" required><textarea required maxLength={500} value={loginReason} onChange={event => setLoginReason(event.target.value)} /></Field><div className="form-actions"><Button type="button" variant="secondary" onClick={() => setLoginEditing(false)}>Annulla</Button><Button type="submit" disabled={loginBusy}>{loginBusy ? 'Salvataggio…' : 'Conferma email di accesso'}</Button></div></form>}{boot.roles.includes('CC Manager') && !!detail.user_id && !!detail.account_enabled && selectedStatus === 'Active' && <Button variant="secondary" onClick={() => { setRegenReason(''); regenKey.current = requestKey(); setRegenEditing(true) }}>Rigenera link di primo accesso</Button>}{regenEditing && <form className="action-form" onSubmit={event => { event.preventDefault(); setFirstAccess(null); setRegenBusy(true); setError(''); ops<{first_access_url?:string; replay:boolean}>('profiles.practitioner_regenerate_access', {center: detailCenter, name:selected.name, expected_version:String(detail.modified), request_key:regenKey.current, reason:regenReason}, true).then(result => { if (result.first_access_url) setFirstAccess({name:selected.name, url:new URL(result.first_access_url, location.origin).href}); else setError('La richiesta è già stata eseguita: attendi un minuto prima di richiedere un nuovo link.'); setRegenEditing(false) }).catch(cause => setError(getError(cause))).finally(() => setRegenBusy(false)) }}><p>Il link precedente smetterà di funzionare. Il nuovo link apparirà una sola volta.</p><Field label="Motivo della rigenerazione" required><textarea required maxLength={500} value={regenReason} onChange={event => setRegenReason(event.target.value)} /></Field><div className="form-actions"><Button type="button" variant="secondary" onClick={() => setRegenEditing(false)}>Annulla</Button><Button type="submit" disabled={regenBusy}>{regenBusy ? 'Preparazione…' : 'Conferma rigenerazione'}</Button></div></form>}{boot.roles.includes('CC Manager') && <Button variant="secondary" onClick={() => { setStateReason(''); setStateEditing(true) }}>{selectedStatus === 'Active' ? 'Disattiva professionista' : 'Attiva professionista'}</Button>}{stateEditing && <form className="action-form" onSubmit={event => { event.preventDefault(); setStateBusy(true); setError(''); ops('profiles.practitioner_set_state', {center: detailCenter, name:selected.name, active:selectedStatus === 'Active' ? 0 : 1, expected_version:String(detail.modified), reason:stateReason}, true).then(async () => { const fresh = await ops<Row>('profiles.practitioner_detail', {center: detailCenter, name:selected.name}); setDetail(fresh); setSelected({...selected, status:String(fresh.status ?? '')}); setStateEditing(false) }).catch(cause => setError(getError(cause))).finally(() => setStateBusy(false)) }}><p>{detail.user_id ? 'La modifica dello stato coinvolge anche l’accesso personale collegato.' : 'La scheda non ha un account personale collegato.'}</p><Field label="Motivo del cambio stato" required><textarea required maxLength={500} value={stateReason} onChange={event => setStateReason(event.target.value)} /></Field><div className="form-actions"><Button type="button" variant="secondary" onClick={() => setStateEditing(false)}>Annulla</Button><Button type="submit" disabled={stateBusy}>{stateBusy ? 'Salvataggio…' : 'Conferma stato'}</Button></div></form>}{editing && <Modal title="Modifica professionista" onClose={() => setEditing(false)}><form className="action-form" onSubmit={event => { event.preventDefault(); setEditBusy(true); setError(''); const payload = {center: detailCenter, name:selected.name, first_name:editFirst, last_name:editLast, ...editExtras, expected_version:String(detail.modified), reason:editReason}; const key = JSON.stringify(payload); ops('profiles.practitioner_save', {...payload, request_key: editKeys.current[key] ??= requestKey()}, true).then(async () => { const fresh = await ops<Row>('profiles.practitioner_detail', {center: detailCenter, name:selected.name}); setDetail(fresh); setSelected({...selected, first_name:String(fresh.first_name ?? ''), last_name:String(fresh.last_name ?? ''), practitioner_name:String(fresh.practitioner_name ?? '')}); editKeys.current = {}; setEditing(false) }).catch(cause => setError(getError(cause))).finally(() => setEditBusy(false)) }}><h3>Modifica dati professionista</h3><FormError error={error} /><Field label="Nome" required><input value={editFirst} onChange={event => setEditFirst(event.target.value)} required /></Field><Field label="Cognome"><input value={editLast} onChange={event => setEditLast(event.target.value)} /></Field>{([['middle_name','Secondo nome'],['mobile_phone','Cellulare'],['residence_phone','Telefono'],['office_phone','Telefono ufficio'],['hospital','Struttura']] as const).map(([key,label]) => <Field key={key} label={label}><input value={String(editExtras[key] ?? '')} onChange={event => setEditExtras({...editExtras, [key]:event.target.value})} /></Field>)}<ProfessionalGender center={detailCenter} value={String(editExtras.gender || '')} onChange={value => setEditExtras({...editExtras, gender:value})} /><Field label="Email di contatto"><input type="email" maxLength={140} value={String(editExtras.email ?? '')} onChange={event => setEditExtras({...editExtras, email:event.target.value})} /></Field><Field label="Tipo professionista"><select value={String(editExtras.practitioner_type ?? '')} onChange={event => setEditExtras({...editExtras, practitioner_type:event.target.value})}><option value="">Non indicato</option><option value="Internal">Interno</option><option value="External">Esterno</option></select></Field><Field label="Motivo della modifica" required><textarea value={editReason} onChange={event => setEditReason(event.target.value)} required /></Field><div className="form-actions"><Button type="button" variant="secondary" onClick={() => setEditing(false)}>Annulla</Button><Button type="submit" disabled={editBusy}>{editBusy ? 'Salvataggio…' : 'Salva modifiche'}</Button></div></form></Modal>}</div></section>}{!canReadProfile && <section className="detail-section"><p>È disponibile la sola identità operativa autorizzata per questo centro.</p></section>}{financeBoot?.can_write && <CompensationPanel center={detailCenter} practitioner={selected.name} boot={financeBoot} feedback={feedback} />}</article> : <><Heading eyebrow="AREA OPERATIVA" title="Professionisti" subtitle="Team clinico e professionisti operativi del centro." action={boot.roles.includes('CC Manager') ? <Button onClick={() => setCreating(true)}><Plus size={17} aria-hidden="true" /> Nuovo professionista</Button> : undefined} />
    <section className="panel"><div className="panel-toolbar"><div className="panel-title"><h2>Elenco professionisti</h2><p>{loading && !rows.length ? (siteFilter === '*' ? 'Tutte le sedi' : shortSiteFor(siteFilter, boot.centers)) : `${rows.length} ${rows.length === 1 ? 'professionista' : 'professionisti'}${siteFilter === '*' ? ' · tutte le sedi' : ` · ${shortSiteFor(siteFilter, boot.centers)}`}${hasMore ? ' · altri disponibili' : ''}`}</p></div><div className="toolbar-right"><SiteFilterPills value={siteFilter} onChange={setSiteFilter} centers={boot.centers} label="Filtra professionisti per sede" /><label className="search-inline"><Search size={17} /><input type="search" value={query} onChange={event => setQuery(event.target.value)} aria-label="Cerca professionisti" placeholder="Cerca professionista" /></label></div></div>{loading && <p className="panel-loading" role="status">Caricamento professionisti…</p>}{error && <p className="inline-error" role="alert">{error}</p>}{!loading && !error && (rows.length ? <DataTable rows={rows as unknown as Row[]} columns={[{ key: 'practitioner_name', label: 'Professionista', render: (_value, row) => <strong>{practitionerName(row as Practitioner)}</strong> }, { key: 'status', label: 'Stato', render: (value) => value === 'Active' ? <Chip tone="good">Attivo</Chip> : value ? <Chip tone="neutral">Non attivo</Chip> : <Chip tone="neutral">Non disponibile</Chip> }, { key: 'centers', label: 'Sede', render: (value, row) => <SiteBadges centers={Array.isArray(value) ? value as string[] : undefined} allCenters={boot.centers} fallback={typeof row.primary_center === 'string' ? row.primary_center : (siteFilter !== '*' ? siteFilter : center)} /> }, { key: 'name', label: '', render: () => <ArrowRight size={17} aria-hidden="true" /> }]} onRow={row => openPractitioner(row as Practitioner)} /> : <Empty title={term ? 'Nessun risultato per questa ricerca.' : 'Nessun professionista disponibile nel centro.'} />)}{hasMore && <Button variant="secondary" disabled={loading} onClick={() => void more()}>Carica altri</Button>}</section>
    {creating && <NewProfessional center={siteFilter !== '*' ? siteFilter : center} centers={boot.centers} onClose={() => setCreating(false)} onCreated={(practitioner, link) => { setCreating(false); setRows(current => [practitioner, ...current]); openPractitioner(practitioner); if (link) setFirstAccess({name:practitioner.name, url:new URL(link, location.origin).href}) }} />}
  </>
}

export function ServiceCatalog({ boot, center, feedback, refreshBoot }: Context & {refreshBoot:()=>Promise<void>}) {
  const canConfigure = boot.roles.includes('CC Manager')
  const [settings,setSettings] = useState(false)
  const [query, setQuery] = useState('')
  const [siteFilter, setSiteFilter] = useState(() => boot.centers.length > 1 ? '*' : center)
  const [selected, setSelected] = useState<(typeof boot.services)[number] | null>(null)
  useEffect(() => { if (boot.centers.length <= 1) setSiteFilter(center) }, [boot.centers.length, center])
  const search = query.trim().toLocaleLowerCase('it-IT')
  const rawServices = (boot.all_services?.length ? boot.all_services : boot.services).filter(s =>
    siteFilter === '*' || !s.centers?.length || s.centers.includes(siteFilter)
  )
  // Group only server-validated public modes; keep canonical IDs for booking.
  const firstMeeting = rawServices.filter(service => service.configured_first_meeting_mode || service.public_first_meeting_mode)
  const configuredModes = new Set(firstMeeting.map(service => service.configured_first_meeting_mode || service.public_first_meeting_mode))
  const missingModes = !configuredModes.has('sede') || !configuredModes.has('online')
  const paid = rawServices.filter(service => !service.configured_first_meeting_mode && !service.public_first_meeting_mode && /^(?:Seduta|Seduta individuale|Seduta successiva|Seduta psicologica(?: successiva)?)$/i.test(String(service.cc_service_label || service.name).trim()) && Number(service.duration) === 45 && Number(service.cc_price_snapshot) === 44 && service.cc_currency_snapshot === 'EUR')
  const catalog = [...(firstMeeting.length ? [{...firstMeeting[0], cc_service_label: 'Primo colloquio conoscitivo'}] : []), ...rawServices.filter(s => !firstMeeting.includes(s)).map(s=>({...s,cc_service_label:serviceLabel(s.cc_service_label || s.name)}))]
  const services = catalog.filter(service => `${service.cc_service_label} ${(service.configured_first_meeting_mode || service.public_first_meeting_mode) ? firstMeeting.map(item => item.configured_first_meeting_mode || item.public_first_meeting_mode).join(' ') : ''}`.toLocaleLowerCase('it-IT').includes(search))

  if (settings && canConfigure) return <ServiceSettings center={center} feedback={feedback} onSaved={refreshBoot} onBack={()=>setSettings(false)} />
  if (selected) {
    const color = serviceColor(selected)
    const label = demoText(selected.cc_service_label || selected.name)
    const priceLabel = (selected.configured_first_meeting_mode || selected.public_first_meeting_mode)
      ? 'Gratuito'
      : money(selected.cc_price_snapshot, selected.cc_currency_snapshot || 'EUR')
    return <article className="detail-page-wrap service-detail-page" role="dialog" aria-label={label}>
      <button className="patient-back" type="button" onClick={() => setSelected(null)} aria-label="Chiudi">← Torna ai servizi</button>
      <div className="detail-split">
        <div className="detail-card">
          <div className="detail-card-head">
            <div>
              <h1><span className="service-dot" style={{ backgroundColor: color, width: '14px', height: '14px', marginRight: 0 }} />{label}</h1>
              <div className="button-group">
                <Chip tone="good">Servizio disponibile</Chip>
                <SiteBadges centers={selected.centers} allCenters={boot.centers} fallback={center} />
              </div>
            </div>
          </div>
          <div className="detail-kv-grid">
            <div className="detail-kv-box"><span>Durata seduta</span><strong>{selected.duration == null ? 'Da definire' : `${selected.duration} min`}</strong></div>
            <div className="detail-kv-box"><span>Prezzo per seduta</span><strong>{priceLabel}</strong></div>
          </div>
          <p className="detail-note-callout">Il prezzo vale per le nuove prenotazioni. Le sedute già fissate mantengono il prezzo originale.</p>
        </div>
        <aside className="detail-card detail-side-card">
          <div>
            <h4>Anteprima in agenda</h4>
            <div className="agenda-color-preview" style={{ borderLeftColor: color }}>{label}</div>
          </div>
          {boot.roles.includes('CC Manager') && <Button onClick={() => setSettings(true)}>Configura servizi</Button>}
        </aside>
      </div>
    </article>
  }

  return <><Heading eyebrow="AREA OPERATIVA" title="Servizi" subtitle="Prezzi, durata e colori in agenda." action={canConfigure && <Button onClick={()=>setSettings(true)}>Configura servizi</Button>} />
    <section className="panel service-catalog">{boot.roles.includes('CC Manager') && (missingModes || !paid.length) && <Disclosure className="catalog-diagnostics" summary="Verifica configurazione servizi">{missingModes && <p>Verifica entrambe le modalità del primo colloquio nel catalogo.</p>}{!paid.length && <p>Seduta 45 minuti / 44 € non configurata correttamente nel catalogo.</p>}</Disclosure>}<div className="panel-toolbar"><div className="panel-title"><h2>Servizi del centro</h2><p>{siteFilter === '*' ? 'Tutte le sedi' : centerNameFor(siteFilter, boot.centers)} · {services.length === catalog.length ? `${catalog.length} ${catalog.length === 1 ? 'servizio' : 'servizi'}` : `${services.length} di ${catalog.length} servizi trovati`}.</p></div><div className="toolbar-right"><SiteFilterPills value={siteFilter} onChange={setSiteFilter} centers={boot.centers} label="Filtra servizi per sede" /><label className="search-inline"><Search size={17} /><input type="search" value={query} onChange={e => setQuery(e.target.value)} aria-label="Cerca servizi" placeholder="Cerca servizio" /></label></div></div><DataTable rows={services as unknown as Row[]} emptyTitle={query ? 'Nessun servizio trovato' : 'Nessun elemento'} emptyDetail={query ? 'Modifica la ricerca o azzera i filtri.' : 'Nessun servizio disponibile per questo centro.'} columns={[{ key: 'cc_service_label', label: 'Servizio', render: (value, row) => <strong><span className="service-dot" style={{backgroundColor:serviceColor(row)}}/>{demoText(value || row.name)}</strong> }, ...(boot.centers.length > 1 ? [{ key: 'centers', label: 'Sedi', render: (value: unknown) => <SiteBadges centers={Array.isArray(value) ? value as string[] : undefined} allCenters={boot.centers} fallback={siteFilter !== '*' ? siteFilter : center} /> }] : []), { key: 'duration', label: 'Durata', render: value => value == null ? 'Da definire' : `${String(value)} min` }, { key: 'cc_price_snapshot', label: 'Tariffa', render: (value, row) => (row.configured_first_meeting_mode || row.public_first_meeting_mode) ? 'Gratis' : money(value, String(row.cc_currency_snapshot || 'EUR')) }]} onRow={row => setSelected(row as unknown as typeof selected)} /></section>
  </>
}

export { Availability } from './availability_view'

function LegacyReports({ boot, center, feedback, financeBoot, initialPatient }: Context & {
  financeBoot?: FinanceBoot | null;
  initialPatient?: string;
}) {
  const isManager = boot.roles.includes('CC Manager')
  const isSecretariat = boot.roles.includes('CC Secretariat')
  const isProfessional = boot.roles.includes('CC Professional') && !isManager && !isSecretariat
  const myPractitioner = isProfessional ? (boot.practitioners[0]?.name || '') : ''

  const [detailedReportOpen, setDetailedReportOpen] = useState(Boolean(initialPatient))
  const [detailedReportMode, setDetailedReportMode] = useState<'patients' | 'customers' | 'professionals'>(isProfessional ? 'professionals' : 'patients')
  const [detailedReportPatient, setDetailedReportPatient] = useState<string | undefined>(initialPatient)

  const [start, setStart] = useState(dayjs(romeToday()).startOf('month').format('YYYY-MM-DD'))
  const [end, setEnd] = useState(romeToday())
  const [startValid, setStartValid] = useState(true)
  const [endValid, setEndValid] = useState(true)
  const [preset, setPreset] = useState<'today' | 'week' | 'month' | 'last_month' | 'custom'>('month')
  const [data, setData] = useState<Row | null>(null)
  const [loading, setLoading] = useState(true)
  const [professionalOpen, setProfessionalOpen] = useState(false)
  const [professional, setProfessional] = useState(isProfessional ? myPractitioner : '')
  const [detailProfessional, setDetailProfessional] = useState(isProfessional ? myPractitioner : '')
  const [selectedKpi, setSelectedKpi] = useState<string>('all')
  const [selectedCurrency, setSelectedCurrency] = useState<string>('all')
  const [sessions, setSessions] = useState<Appointment[]>([])
  const [sessionsLoading, setSessionsLoading] = useState(false)
  const [sessionsError, setSessionsError] = useState('')
  const [page, setPage] = useState(1)
  const [totalPages, setTotalPages] = useState(1)
  const [totalSessions, setTotalSessions] = useState(0)
  const [selectedAppointment, setSelectedAppointment] = useState<Appointment | null>(null)
  const [reload, setReload] = useState(0)

  const [profSessions, setProfSessions] = useState<Appointment[]>([])
  const [profPage, setProfPage] = useState(1)
  const [profTotalPages, setProfTotalPages] = useState(1)
  const [profTotal, setProfTotal] = useState(0)
  const [profSummary, setProfSummary] = useState<Row | null>(null)
  const [profLoading, setProfLoading] = useState(false)
  const [profError, setProfError] = useState('')

  const applyPreset = (p: 'today' | 'week' | 'month' | 'last_month') => {
    setPreset(p)
    setPage(1)
    const today = dayjs(romeToday())
    if (p === 'today') {
      setStart(today.format('YYYY-MM-DD'))
      setEnd(today.format('YYYY-MM-DD'))
    } else if (p === 'week') {
      const mon = today.subtract((today.day() + 6) % 7, 'day')
      setStart(mon.format('YYYY-MM-DD'))
      setEnd(mon.add(6, 'day').format('YYYY-MM-DD'))
    } else if (p === 'month') {
      setStart(today.startOf('month').format('YYYY-MM-DD'))
      setEnd(today.format('YYYY-MM-DD'))
    } else if (p === 'last_month') {
      const prev = today.subtract(1, 'month')
      setStart(prev.startOf('month').format('YYYY-MM-DD'))
      setEnd(prev.endOf('month').format('YYYY-MM-DD'))
    }
  }

  const effectivePractitioner = isProfessional ? myPractitioner : professional
  const validPeriod = startValid && endValid && !!start && !!end && start <= end

  useEffect(() => {
    if (!center || !validPeriod) { setData(null); setLoading(false); return }
    let live = true
    setData(null); setLoading(true)
    const profParam = effectivePractitioner || undefined
    ops<Row>('reporting.summary', { center, start, end, practitioner: profParam })
      .then(r => { if (live) { setData(r); setLoading(false) } })
      .catch(e => { if (live) { setData(null); feedback(getError(e), true); setLoading(false) } })
    return () => { live = false }
  }, [center, start, end, effectivePractitioner, validPeriod, reload])

  useEffect(() => {
    if (!center || !validPeriod) { setSessions([]); setTotalSessions(0); setSessionsLoading(false); return }
    let live = true
    setSessions([]); setSessionsLoading(true)
    setSessionsError('')
    const profParam = effectivePractitioner || undefined
    const currParam = selectedCurrency !== 'all' ? selectedCurrency : undefined
    ops<{ appointments: Appointment[]; total: number; total_pages?: number }>('reporting.sessions', {
      center, start, end, practitioner: profParam, kpi: selectedKpi, currency: currParam, page, page_length: 50
    })
      .then(result => {
        if (live) {
          setSessions(result.appointments || [])
          setTotalSessions(result.total ?? (result.appointments || []).length)
          setTotalPages(result.total_pages ?? Math.max(1, Math.ceil((result.total ?? 0) / 50)))
          setSessionsLoading(false)
        }
      })
      .catch(cause => {
        if (live) {
          setSessions([])
          setTotalSessions(0)
          setTotalPages(1)
          setSessionsError(getError(cause) || 'Impossibile caricare il dettaglio delle sedute dal server.')
          setSessionsLoading(false)
        }
      })
    return () => { live = false }
  }, [center, start, end, effectivePractitioner, validPeriod, selectedKpi, selectedCurrency, page, reload])

  useEffect(() => {
    if (!center || !validPeriod || !professionalOpen || !detailProfessional) {
      setProfSessions([]); setProfSummary(null); setProfTotal(0); setProfTotalPages(1); setProfLoading(false)
      return
    }
    let live = true
    setProfLoading(true); setProfError(''); setProfSessions([]); setProfSummary(null)
    Promise.all([
      ops<{ appointments: Appointment[]; total: number; total_pages?: number }>('reporting.sessions', {
        center, start, end, practitioner: detailProfessional, kpi: 'all', page: profPage, page_length: 50
      }),
      ops<Row>('reporting.summary', { center, start, end, practitioner: detailProfessional })
    ]).then(([res, totals]) => {
      if (live) {
        setProfSessions(res.appointments || [])
        setProfTotal(res.total ?? 0)
        setProfTotalPages(res.total_pages ?? Math.max(1, Math.ceil((res.total ?? 0) / 50)))
        setProfSummary(totals)
        setProfLoading(false)
      }
    }).catch(err => {
      if (live) { setProfError(getError(err)); setProfSessions([]); setProfSummary(null); setProfTotal(0); setProfLoading(false) }
    })
    return () => { live = false }
  }, [center, start, end, validPeriod, professionalOpen, detailProfessional, profPage, reload])

  const currencies = data?.currencies as Record<string, Row> ?? {}
  const kpiLabel: Record<string, string> = {
    all: 'Tutte le sedute',
    performed: 'Sedute svolte',
    future: 'Appuntamenti futuri',
    to_close: 'Sedute da chiudere',
    operational_paid: 'Con pagamento registrato',
    operational_unpaid: 'Svolte senza pagamento',
    cancelled: 'Sedute annullate',
    due: 'Con tariffa prevista'
  }

  const exportUrl = csvUrl('operations.reporting.export_csv', {
    center, start, end, practitioner: effectivePractitioner || '', kpi: selectedKpi || 'all', currency: selectedCurrency !== 'all' ? selectedCurrency : ''
  })

  const professionalExportUrl = csvUrl('operations.reporting.export_csv', {
    center, start, end, practitioner: detailProfessional, kpi: 'all'
  })

  const selectKpi = (k: string, curr: string = 'all') => {
    setSelectedKpi(k)
    setSelectedCurrency(curr)
    setPage(1)
  }

  if (detailedReportOpen && financeBoot) {
    return (
      <FinanceReportsPage
        boot={financeBoot}
        center={center}
        start={start}
        end={end}
        feedback={feedback}
        initialMode={detailedReportMode}
        initialPatient={detailedReportPatient}
        onClose={() => {
          setDetailedReportOpen(false)
          setDetailedReportPatient(undefined)
        }}
      />
    )
  }

  return <><Heading eyebrow="AREA OPERATIVA" title="Report" subtitle="Controlla sedute, presenze e pagamenti." action={<div className="button-group"><Button variant="secondary" onClick={() => setProfessionalOpen(v => !v)}>Report professionista</Button>{financeBoot && !isProfessional && <Button variant="secondary" onClick={() => { setDetailedReportMode('customers'); setDetailedReportPatient(undefined); setDetailedReportOpen(true) }}>Report intestatari</Button>}<a className="button secondary" href={validPeriod && !loading && data && !data.truncated && !sessionsError && !sessionsLoading ? exportUrl : undefined} aria-disabled={!validPeriod || loading || !data || !!data.truncated || !!sessionsError || sessionsLoading} onClick={e => { if (!validPeriod || loading || !data || data.truncated || sessionsError || sessionsLoading) e.preventDefault() }}><Download size={17} /> {isProfessional ? 'Esporta le mie sedute' : 'Esporta CSV del centro'}</a></div>} />
    <section className="panel"><div className="panel-toolbar"><div className="panel-title"><h2>Riepilogo sedute e pagamenti</h2><p>Panoramica del periodo: sedute, pagamenti operativi e tariffe previste. Non rappresenta la contabilità né i compensi professionali.</p></div><div className="toolbar-right">{isProfessional ? <span className="agenda-practitioner-label">Report personale: <strong>{practitionerName(boot.practitioners[0] ?? { name: myPractitioner, practitioner_name: 'Mio profilo' } as Practitioner)}</strong></span> : <Field label="Professionista"><select aria-label="Filtro professionista" value={professional} onChange={event => { setProfessional(event.target.value); setPage(1) }}><option value="">Tutti i professionisti</option>{boot.practitioners.map(row => <option key={row.name} value={row.name}>{practitionerName(row)}</option>)}</select></Field>}<Field label="Dal"><DateInput value={start} onChange={v => { setStart(v); setPreset('custom'); setPage(1) }} onValidityChange={setStartValid} calendarLabel="data iniziale" resetKey={preset} required /></Field><Field label="Al"><DateInput value={end} onChange={v => { setEnd(v); setPreset('custom'); setPage(1) }} onValidityChange={setEndValid} calendarLabel="data finale" resetKey={preset} required /></Field></div></div>
      <div className="period-presets" role="group" aria-label="Scorciatoie periodo"><button type="button" className={preset === 'today' ? 'selected' : ''} onClick={() => applyPreset('today')}>Oggi</button><button type="button" className={preset === 'week' ? 'selected' : ''} onClick={() => applyPreset('week')}>Questa settimana</button><button type="button" className={preset === 'month' ? 'selected' : ''} onClick={() => applyPreset('month')}>Questo mese</button><button type="button" className={preset === 'last_month' ? 'selected' : ''} onClick={() => applyPreset('last_month')}>Mese scorso</button></div>
      {!validPeriod ? <p className="inline-error" role="alert">Periodo non valido: inserisci due date complete nel formato GG/MM/AAAA, con «Dal» precedente o uguale ad «Al». Report ed esportazioni sono sospesi.</p> : loading ? <p className="panel-loading">Caricamento…</p> : !Object.keys(currencies).length ? <Empty title="Nessun dato nel periodo" /> : Object.entries(currencies).map(([currency, r]) => <div className="report-currency" key={currency}>
        <div className="report-group">
          <h3 className="report-group-title">Sedute e appuntamenti ({currency === 'UNSET' ? 'Valuta da verificare' : currency})</h3>
          <div className="metrics-grid inset">
            <Metric label="Sedute totali" value={String(r.sessions ?? 0)} onClick={() => selectKpi('all', currency)} active={selectedKpi === 'all' && (selectedCurrency === currency || selectedCurrency === 'all')} />
            <Metric label="Sedute svolte" value={String(r.performed ?? 0)} tone="green" onClick={() => selectKpi('performed', currency)} active={selectedKpi === 'performed' && (selectedCurrency === currency || selectedCurrency === 'all')} />
            <Metric label="Appuntamenti futuri" value={String(r.future ?? 0)} tone="blue" onClick={() => selectKpi('future', currency)} active={selectedKpi === 'future' && (selectedCurrency === currency || selectedCurrency === 'all')} />
            <Metric label="Sedute da chiudere" value={String(r.to_close ?? 0)} tone="amber" onClick={() => selectKpi('to_close', currency)} active={selectedKpi === 'to_close' && (selectedCurrency === currency || selectedCurrency === 'all')} />
            <Metric label="Sedute annullate" value={String(r.cancelled ?? 0)} tone="purple" onClick={() => selectKpi('cancelled', currency)} active={selectedKpi === 'cancelled' && (selectedCurrency === currency || selectedCurrency === 'all')} />
          </div>
        </div>
        <div className="report-group">
          <h3 className="report-group-title">Pagamenti delle sedute</h3>
          <div className="metrics-grid inset">
            <Metric label="Con pagamento registrato" value={String(r.operational_paid ?? 0)} tone="green" onClick={() => selectKpi('operational_paid', currency)} active={selectedKpi === 'operational_paid' && (selectedCurrency === currency || selectedCurrency === 'all')} />
            <Metric label="Svolte senza pagamento" value={String(r.operational_unpaid ?? 0)} tone="amber" onClick={() => selectKpi('operational_unpaid', currency)} active={selectedKpi === 'operational_unpaid' && (selectedCurrency === currency || selectedCurrency === 'all')} />
            <Metric label="Con tariffa prevista" value={String(r.due ?? 0)} tone="purple" onClick={() => selectKpi('due', currency)} active={selectedKpi === 'due' && (selectedCurrency === currency || selectedCurrency === 'all')} />
            <Metric label="Valore tariffe previste" value={currency === 'UNSET' ? 'Da verificare' : money(r.due_snapshot_amount, currency)} tone="purple" />
          </div>
          <p className="scope-note">Il totale usa i prezzi delle sedute da addebitare. Gli incassi effettivi sono in Amministrazione.</p>
        </div>
      </div>)}{Boolean(data?.truncated) && <p className="inline-error" role="alert">Totali parziali: restringi il periodo. L'esportazione è sospesa.</p>}
      {validPeriod && <div className="report-drilldown"><div className="report-drilldown-header"><h3>Dettaglio sedute — {kpiLabel[selectedKpi] || 'Tutte'}{selectedCurrency !== 'all' && Object.keys(currencies).length > 1 ? ` (${selectedCurrency})` : ''} ({totalSessions})</h3><div className="button-group">{selectedCurrency !== 'all' && Object.keys(currencies).length > 1 && <Button variant="secondary" onClick={() => { setSelectedCurrency('all'); setPage(1) }}>Tutte le valute</Button>}<a className={`button secondary ${sessionsError || sessionsLoading ? 'disabled' : ''}`} href={sessionsError || sessionsLoading || loading || !data || !!data.truncated ? undefined : exportUrl} aria-disabled={sessionsLoading || loading || !data || !!sessionsError || !!data?.truncated} onClick={e => { if (sessionsError || sessionsLoading || loading || !data || data.truncated) e.preventDefault() }}><Download size={16} /> Esporta CSV ({kpiLabel[selectedKpi] || 'Filtro'}{selectedCurrency !== 'all' && Object.keys(currencies).length > 1 ? ` ${selectedCurrency}` : ''})</a></div></div>{sessionsLoading ? <p className="panel-loading" role="status">Caricamento sedute…</p> : sessionsError ? <p className="inline-error" role="alert">{sessionsError}</p> : !sessions.length ? <Empty title="Nessuna seduta per questo filtro" detail="Scegli un altro indicatore o cambia il periodo." /> : <><DataTable rows={sessions as unknown as Row[]} columns={[dateColumn('appointment_date', 'Data'), { key: 'appointment_time', label: 'Ora', render: time }, { key: 'patient_name', label: 'Paziente', render: (_v, row) => demoPatient(row.patient, row.patient_name, row.patient_first_name, row.patient_last_name) }, { key: 'practitioner_name', label: 'Professionista', render: (_v, row) => demoText(row.practitioner_name || row.practitioner) }, { key: 'cc_service_label', label: 'Servizio', render: v => serviceLabel(v) || 'Seduta' }, { key: 'status', label: 'Stato seduta', render: (v, row) => row.cc_performed ? 'Svolta' : (v === 'Cancelled' ? 'Annullata' : (row.cc_closure_state === 'Closed' ? 'Non svolta' : (row.cc_classified_future ? 'In programma' : (row.cc_closure_state === 'Auto Locked' ? 'Esito da registrare' : 'Da chiudere')))) }, { key: 'cc_paid', label: 'Pagamento operativo', render: (v, row) => { if (v) return <Chip tone="good">Registrato</Chip>; if (row.status === 'Cancelled') return <Chip tone="neutral">— (annullata)</Chip>; if (row.cc_classified_future) return <Chip tone="blue">In programma</Chip>; if (['Non Due', 'Waived', 'Package Covered'].includes(String(row.cc_economic_state))) return <Chip tone="neutral">Non dovuto</Chip>; if (row.cc_economic_state === 'Pending') return <Chip tone="neutral">Da definire</Chip>; return <Chip tone="warn">Da incassare</Chip> } }, { key: 'mode_of_payment', label: 'Metodo', render: v => v ? paymentMethodLabel(v, boot.payment_labels) : '—' }, { key: 'cc_price_snapshot', label: 'Tariffa prevista', render: (v, row) => v != null ? money(v, String(row.cc_currency_snapshot || 'EUR')) : '—' }]} onRow={row => setSelectedAppointment(row as unknown as Appointment)} />{totalPages > 1 && <div className="pagination-bar" role="navigation" aria-label="Paginazione sedute"><span>Pagina <strong>{page}</strong> di <strong>{totalPages}</strong> ({totalSessions} {totalSessions === 1 ? 'seduta' : 'sedute'})</span><div className="button-group"><Button variant="secondary" disabled={page <= 1 || sessionsLoading} onClick={() => setPage(p => Math.max(1, p - 1))}>Precedente</Button><Button variant="secondary" disabled={page >= totalPages || sessionsLoading} onClick={() => setPage(p => Math.min(totalPages, p + 1))}>Successiva</Button></div></div>}</>}</div>}
    </section>
    {professionalOpen && <section className="panel professional-report"><div className="panel-toolbar"><div className="panel-title"><h2>Attività del professionista</h2><p>Consulta le sedute di una persona senza modificare il filtro del riepilogo superiore. Il periodo è condiviso; non indica compensi pagati.</p></div><div className="toolbar-right"><Field label="Professionista"><select aria-label="Professionista report" value={detailProfessional} onChange={event => { setDetailProfessional(event.target.value); setProfPage(1) }}><option value="">Seleziona</option>{boot.practitioners.map(row => <option key={row.name} value={row.name}>{practitionerName(row)}</option>)}</select></Field><a className="button secondary" href={validPeriod && detailProfessional && !profLoading && !profError && profSummary && !profSummary.truncated ? professionalExportUrl : undefined} aria-disabled={!validPeriod || !detailProfessional || profLoading || !!profError || !profSummary || !!profSummary.truncated} onClick={event => { if (!validPeriod || !detailProfessional || profLoading || profError || !profSummary || profSummary.truncated) event.preventDefault() }}><Download size={16} /> Esporta CSV completo</a></div></div>{!validPeriod ? <p className="inline-error" role="alert">Correggi il periodo prima di visualizzare o esportare le sedute.</p> : !detailProfessional ? <Empty title="Seleziona un professionista" /> : profLoading ? <p className="panel-loading" role="status">Caricamento sedute…</p> : profError ? <p className="inline-error" role="alert">{profError}</p> : (() => {
      const professionalCurrencies = (profSummary?.currencies as Record<string, Row> | undefined) ?? {}
      const sum = (key: string) => Object.values(professionalCurrencies).reduce((value, item) => value + Number(item[key] ?? 0), 0)
      return <><div className="metrics-grid inset"><Metric label="Sedute nel periodo" value={String(profTotal)} /><Metric label="Sedute svolte" value={String(sum('performed'))} tone="green" /><Metric label="Sedute da chiudere" value={String(sum('to_close'))} tone="amber" /><Metric label="Sedute annullate" value={String(sum('cancelled'))} tone="purple" /></div>{Boolean(profSummary?.truncated) && <p className="inline-error" role="alert">Riepilogo parziale: restringi il periodo per consultare ed esportare dati completi.</p>}<DataTable rows={profSessions as unknown as Row[]} columns={[dateColumn('appointment_date', 'Data'), { key: 'appointment_time', label: 'Ora', render: time }, { key: 'patient_name', label: 'Paziente', render: (value, row) => demoPatient(row.patient, value, row.patient_first_name, row.patient_last_name) }, { key: 'cc_service_label', label: 'Servizio', render: v => serviceLabel(v) || 'Seduta' }, { key: 'status', label: 'Stato', render: (value, row) => row.cc_performed ? 'Svolta' : value === 'Cancelled' ? 'Annullata' : (row.cc_closure_state === 'Closed' ? 'Non svolta' : (row.cc_closure_state === 'Auto Locked' ? 'Esito da registrare' : (row.cc_classified_future ? 'In programma' : 'Da chiudere'))) }]} onRow={row => setSelectedAppointment(row as unknown as Appointment)} />{profTotalPages > 1 && <div className="pagination-bar" role="navigation" aria-label="Paginazione attività professionista"><span>Pagina {profPage} di {profTotalPages} · {profTotal} {profTotal === 1 ? 'seduta' : 'sedute'}</span><div className="button-group"><Button variant="secondary" disabled={profPage <= 1 || profLoading} onClick={() => setProfPage(p => Math.max(1, p - 1))}>Precedente</Button><Button variant="secondary" disabled={profPage >= profTotalPages || profLoading} onClick={() => setProfPage(p => Math.min(profTotalPages, p + 1))}>Successiva</Button></div></div>}</>
    })()}</section>}
    {selectedAppointment && <AppointmentDetail row={selectedAppointment} boot={boot} center={center} onClose={() => setSelectedAppointment(null)} onSuccess={() => { setSelectedAppointment(null); setReload(x => x + 1) }} feedback={feedback} financeBoot={financeBoot} />}
  </>
}

export function Reports(props: Context & { financeBoot?: FinanceBoot | null; initialPatient?: string }) {
  // The Owner-approved professional and customer dashboards are the only Report navigation.
  // Keep the patient-specific legacy deep link for existing patient payment/report workflows.
  if (props.initialPatient) return <LegacyReports {...props} />
  return <ReportDashboard boot={props.boot} financeBoot={props.financeBoot} center={props.center} feedback={props.feedback} />
}

export function Access({ center, feedback, boot }: Context) {
  const [siteFilter, setSiteFilter] = useState(() => new URLSearchParams(location.search).get('center') || (boot.centers.length > 1 ? '*' : center))
  const [modalCenter, setModalCenter] = useState(center)
  const actorScope = boot.actor?.user || center
  const queryCenter = boot.centers.length > 1 ? siteFilter : center
  const accessCacheKey = `access:${actorScope}:${queryCenter}`
  const [data, setData] = useState<Row | null>(() => getCached<Row>(accessCacheKey) ?? null)
  const [form, setForm] = useState<'membership' | 'practitioner' | null>(null)
  const [user, setUser] = useState('')
  const [practitioner, setPractitioner] = useState('')
  const [active, setActive] = useState('')
  const [reason, setReason] = useState('')
  const [confirmAccess, setConfirmAccess] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [reload, setReload] = useState(0)
  const { busy, error, run } = useAction(feedback, () => { setForm(null); setReload(x => x + 1) })
  useEffect(() => {
    if (!queryCenter) return
    const cached = reload === 0 ? getCached<Row>(accessCacheKey) : undefined
    let live = true
    if (cached) { setData(cached); setLoadError('') }
    else { setData(null); setLoadError('') }
    ops<Row>('workspace.management_context', { center: queryCenter })
      .then(r => { if (live) { setData(r); setLoadError(''); setCached(accessCacheKey, r) } })
      .catch(e => { if (live) { setData(null); const message = getError(e); setLoadError(message); feedback(message, true) } })
    return () => { live = false }
  }, [center, queryCenter, accessCacheKey, reload])
  const users = data?.users as Row[] ?? []
  const practitioners = data?.practitioners as Row[] ?? []
  const memberships = data?.memberships as Row[] ?? []
  const roleLabel: Record<string, string> = { 'CC Manager': 'Direzione', 'CC Professional': 'Professionista', 'CC Secretariat': 'Segreteria', 'CC Finance': 'Amministrazione', 'CC Accountant': 'Commercialista' }
  const userRoles = (row: Row) => ((row.roles as string[] | undefined) ?? []).map(role => roleLabel[role] || role).join(', ')
  const readableUser = (row: Row) => {
    const name = String(row.full_name ?? '').trim()
    const id = String(row.name ?? '')
    const label = name && name !== id && !syntheticCode(name) ? name : auditActorName(id)
    return userRoles(row) ? label + ' · ' + userRoles(row) : label
  }
  const selectedAccount = users.find(entry => entry.name === user)
  const currentMembership = memberships.find(entry => entry.user === user && (!entry.center || entry.center === modalCenter))
  const selectedPractitioner = practitioners.find(entry => entry.name === practitioner)
  const openForm = (next: 'membership' | 'practitioner') => {
    setModalCenter(siteFilter !== '*' ? siteFilter : center)
    setUser(''); setPractitioner(''); setActive(''); setReason(''); setConfirmAccess(false); setForm(next)
  }
  const submit = () => form === 'membership'
    ? call('security.lifecycle.set_membership', { user, center: modalCenter, active, reason }, true)
    : call('security.lifecycle.set_practitioner_state', { practitioner, active, reason }, true)
  return <><Heading eyebrow="GESTIONE" title="Gestione accessi" subtitle="Gestisci chi può accedere a ciascuna sede e lo stato dei professionisti." action={<div className="button-group"><Button variant="secondary" onClick={() => openForm('practitioner')}>Stato professionista</Button><Button onClick={() => openForm('membership')}><Plus size={17} /> Gestisci appartenenza</Button></div>} />
    <section className="panel access-memberships"><div className="panel-toolbar"><div className="panel-title"><h2>{siteFilter === '*' ? 'Appartenenze alle sedi' : `Appartenenze a ${centerNameFor(siteFilter, boot.centers)}`}</h2><p>Identità, ruolo e stato degli account del centro.</p></div>{boot.centers.length > 1 && <div className="toolbar-right"><label className="inline-site-select"><span className="sr-only">Sede appartenenze</span><select aria-label="Sede appartenenze" value={siteFilter} onChange={e => setSiteFilter(e.target.value)}><option value="*">Tutte le sedi</option>{sortCenters(boot.centers).map(c => <option key={c.name} value={c.name}>{centerName(c)}</option>)}</select><ChevronDown size={15} aria-hidden="true" /></label></div>}</div>{loadError ? <p className="inline-error" role="alert">{loadError}</p> : !data ? <p className="panel-loading" role="status">Caricamento…</p> : <DataTable rows={memberships} columns={[{ key: 'user', label: 'Utente', render: value => {
      const account = users.find(entry => entry.name === value)
      return account ? readableUser(account) : String(value ?? 'Utente non disponibile')
    } }, ...(siteFilter === '*' && boot.centers.length > 1 ? [{ key: 'center', label: 'Sede', render: (value: unknown) => value ? <span className="site-pill">{shortSiteFor(String(value), boot.centers)}</span> : '—' }] : []), { key: 'active', label: 'Stato appartenenza', render: value => <Chip tone={Number(value) === 1 ? 'good' : 'neutral'}>{Number(value) === 1 ? 'Attivo' : 'Disattivo'}</Chip> }]} />}</section>
    {form && <Modal title={form === 'membership' ? 'Appartenenza al centro' : 'Stato professionista'} onClose={() => setForm(null)}><form onSubmit={e => { e.preventDefault(); if (active && reason.trim() && (form === 'membership' ? user : practitioner)) { if (confirmAccess) void run(submit); else setConfirmAccess(true) } }}>
      <p className="scope-note">{form === 'membership' ? <>Sede interessata: <strong>{centerNameFor(modalCenter, boot.centers)}</strong>.</> : 'Lo stato modifica anche l’accesso dell’account del professionista, in tutte le sedi.'} La modifica viene registrata.</p>
      {confirmAccess ? <><p>Conferma: <strong>{form === 'membership' && selectedAccount ? readableUser(selectedAccount) : selectedPractitioner ? demoText(selectedPractitioner.practitioner_name) || String(selectedPractitioner.name) : '—'}</strong> · {active === '1' ? 'Attivo' : 'Disattivo'}.</p>{form === 'practitioner' && active === '0' && <p role="alert"><strong>La disattivazione riguarda tutte le sedi e l’account collegato.</strong></p>}<p>Motivo: {reason}</p></> : <>
      {form === 'membership' && boot.centers.length > 1 && <Field label="Sede" required><select value={modalCenter} onChange={e => setModalCenter(e.target.value)}>{sortCenters(boot.centers).map(c => <option key={c.name} value={c.name}>{centerName(c)}</option>)}</select></Field>}
      {form === 'membership' ? <SearchableSelect label="Account di accesso" options={users.map(u => ({ value: String(u.name), label: readableUser(u), searchText: String(u.name) }))} value={user} onChange={value => { setUser(value); setActive('') }} empty="Cerca un account" required /> : <SearchableSelect label="Professionista" options={practitioners.map(p => ({ value: String(p.name), label: demoText(p.practitioner_name) || String(p.name), searchText: `${p.name} ${p.first_name ?? ''} ${p.last_name ?? ''}` }))} value={practitioner} onChange={value => { setPractitioner(value); setActive('') }} empty="Cerca un professionista" required />}
      {form === 'membership' && selectedAccount && <p className="scope-note">Account: {readableUser(selectedAccount)}. Appartenenza attuale: <strong>{currentMembership ? Number(currentMembership.active) === 1 ? 'Attiva' : 'Disattiva' : 'Non presente in questa sede'}</strong>.</p>}
      {form === 'practitioner' && selectedPractitioner && <p className="scope-note">Stato attuale del professionista: <strong>{selectedPractitioner.status === 'Active' ? 'Attivo' : 'Non attivo'}</strong>.</p>}
      <Field label="Nuovo stato" required><select value={active} onChange={e => setActive(e.target.value)} required><option value="">Scegli lo stato da impostare</option><option value="1">Attivo</option><option value="0">Disattivo</option></select></Field>
      {active !== '' && <p className="scope-note" role={form === 'practitioner' && active === '0' ? 'alert' : undefined}>{form === 'practitioner' && active === '0' ? <strong>Attenzione: la disattivazione del professionista blocca il suo accesso e la sua operatività in tutte le sedi, non solo in quella selezionata.</strong> : active === '0' ? 'La disattivazione dell’appartenenza impedisce le operazioni in questa sede.' : 'L’attivazione rende disponibile la relativa appartenenza o stato, senza assegnare nuovi ruoli.'}</p>}
      <Field label="Motivo della modifica" required><textarea value={reason} onChange={e => setReason(e.target.value)} required maxLength={2000} /></Field></>}<FormError error={error} /><div className="form-actions"><Button type="button" variant="secondary" onClick={() => confirmAccess ? setConfirmAccess(false) : setForm(null)}>{confirmAccess ? 'Indietro' : 'Annulla'}</Button><Button type="submit" disabled={busy || !active || !reason.trim() || !(form === 'membership' ? user : practitioner)}>{busy ? 'Salvataggio…' : confirmAccess ? 'Conferma modifica' : 'Rivedi modifica'}</Button></div>
    </form></Modal>}</>
}

const formatIsoDateIt = (iso: string) => {
  const parts = iso.split('-')
  if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`
  return iso
}

const formatCurrencyIt = (amount: string, curr: string) => {
  const num = parseFloat(amount)
  const formattedNum = isNaN(num) ? amount.replace('.', ',') : num.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const symbol = curr === 'EUR' ? '€' : curr
  return `${formattedNum} ${symbol}`
}

export const translateRecipient = (value: unknown, boot?: Boot) => {
  const raw = String(value ?? '').trim()
  if (!raw || raw === '—') return '—'
  const alias = demoText(raw)
  if (alias && alias !== raw) return alias

  if (/^cc-http-.*-pro(\d+)@/i.test(raw) || /^pro(\d+)$/i.test(raw)) {
    const num = raw.match(/pro(\d+)/i)?.[1]
    return `Professionista ${num}`
  }
  if (/^cc-http-.*-manager@/i.test(raw) || /^manager$/i.test(raw)) {
    return 'Direzione'
  }
  if (/^cc-http-.*-secretariat@/i.test(raw) || /^secretariat$/i.test(raw)) {
    return 'Segreteria'
  }
  if (/^cc-http-.*-([msabcft])@example\.invalid$/i.test(raw)) {
    return auditActorName(raw)
  }
  if (raw === 'Administrator') return 'Amministratore'
  if (raw === 'Guest') return 'Destinatario non disponibile'
  if (boot?.practitioners) {
    const p = boot.practitioners.find(pr => pr.name === raw || pr.practitioner_name === raw)
    if (p) return practitionerName(p)
  }
  return raw
}

export const translateKind = (value: unknown) => {
  const k = String(value ?? '').trim()
  if (!k || k === '—') return '—'
  const map: Record<string, string> = {
    CLOSURE_REMINDER: 'Promemoria chiusura',
    'Payment Block': 'Verifica pagamenti',
    PAYMENT_BLOCK: 'Verifica pagamenti',
    SYNTHETIC_QUEUE: 'Coda interna di prova',
    LATE_RECOVERY: 'Recupero tardivo',
    PAYMENT_REMINDER: 'Sollecito pagamento'
  }
  if (map[k]) return map[k]
  return 'Comunicazione'
}

const translateNotification = (msg: unknown) => {
  let text = String(msg ?? '')
  if (text === 'Pending sessions require daily closure; open the authorized session workspace.') {
    return 'Ci sono sedute da chiudere. Apri l’Agenda per completare la chiusura.'
  }
  if (text === 'Synthetic pending closure') {
    return 'Promemoria: sedute in attesa di chiusura giornaliera.'
  }
  if (text === 'Synthetic unavailable recipient') {
    return 'Notifica interna: destinatario non attivo o non disponibile.'
  }
  if (text === 'Synthetic internal queue proof') {
    return 'Avviso di prova in attesa di consegna.'
  }
  if (text.includes('Recipient disabled')) {
    text = text.replace(/Recipient disabled(\s+or not found)?/gi, 'Destinatario non attivo o non disponibile')
  }
  if (text.includes('CC SYNTHETIC BANK')) {
    text = text.replace(/(\s*Bonifico DEV simulato:\s*)?CC SYNTHETIC BANK\.?/gi, ' Coordinate per bonifico bancario del centro.')
    text = text.replace(/CC SYNTHETIC BANK/gi, 'Bonifico bancario')
  }
  if (text.startsWith('Prima di una seduta successiva è richiesta la verifica del pagamento.')) {
    text = text.replace(/(\d+(?:\.\d{2})?)\s+([A-Z]{3})\s+—\s+scadenza\s+(\d{4}-\d{2}-\d{2})/g, (_m, amt, curr, dateStr) => {
      return `${formatCurrencyIt(amt, curr)} — scadenza ${formatIsoDateIt(dateStr)}`
    })
  }
  text = text.replace(/\s{2,}/g, ' ').replace(/\.Coordinate/g, '. Coordinate').trim()
  return text
}

const deliveryLabels: Record<string, {label:string; tone:'warn'|'blue'|'good'|'bad'|'neutral'}> = {
  Pending:{label:'In attesa',tone:'warn'}, Enqueued:{label:'In attesa',tone:'warn'},
  Sent:{label:'Consegnata nell’app',tone:'good'}, Delivered:{label:'Consegnata nell’app',tone:'good'},
  Failed:{label:'Non recapitata',tone:'bad'}, Cancelled:{label:'Annullata',tone:'neutral'}
}

export function Notifications({ boot, center, feedback }: Context) {
  const isManager = boot.roles.includes('CC Manager')
  const personal = boot.roles.includes('CC Professional') && !isManager && !boot.roles.includes('CC Secretariat')
  const actorScope = boot.actor?.user || center
  const [offset, setOffset] = useState(0)
  const inboxCacheKey = `notifications-inbox:${actorScope}:${personal ? 'p' : 'm'}:${offset}`
  const pendingCenter = boot.centers.length > 1 ? '*' : center
  const pendingCacheKey = `notifications-pending:${actorScope}:${pendingCenter}`
  const initialInbox = getCached<{ rows: Row[]; more: boolean }>(inboxCacheKey)
  const [more, setMore] = useState(() => Boolean(initialInbox?.more))
  const [rows, setRows] = useState<Row[]>(() => initialInbox?.rows ?? [])
  const [pendingOutcomes, setPendingOutcomes] = useState<Row[]>(() => (isManager && center ? getCached<Row[]>(pendingCacheKey) : undefined) ?? [])
  const [pendingError, setPendingError] = useState('')
  const [loading, setLoading] = useState(() => !initialInbox)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [retryTarget, setRetryTarget] = useState<Row | null>(null)
  const [retryReason, setRetryReason] = useState('')
  const [retryBusy, setRetryBusy] = useState(false)
  const [retryError, setRetryError] = useState('')

  useEffect(() => {
    let live = true
    const cached = reload === 0 ? getCached<{ rows: Row[]; more: boolean }>(inboxCacheKey) : undefined
    if (cached) {
      setRows(cached.rows); setMore(cached.more); setError(''); setLoading(false)
    } else {
      setLoading(true); setRows([]); setError('')
    }
    ops<{rows:Row[]; more:boolean}>('notifications.inbox', {start:offset})
      .then(data => {
        if (!live) return
        setRows(data.rows)
        setMore(data.more)
        setError('')
        setLoading(false)
        setCached(inboxCacheKey, data)
      })
      .catch(e => {
        if (!live) return
        setRows([])
        setError(getError(e))
        setLoading(false)
      })
    return () => { live = false }
  }, [offset, personal, reload, inboxCacheKey])

  useEffect(() => {
    if (!isManager || !center) { setPendingOutcomes([]); return }
    let live = true
    const cachedPending = reload === 0 ? getCached<Row[]>(pendingCacheKey) : undefined
    if (cachedPending) setPendingOutcomes(cachedPending)
    setPendingError('')
    ops<Row[]>('notifications.pending_outcomes', { center: pendingCenter })
      .then(items => {
        if (!Array.isArray(items)) throw new Error('Riepilogo esiti non disponibile.')
        if (live) { setPendingOutcomes(items); setCached(pendingCacheKey, items) }
      })
      .catch(cause => { if (live) { setPendingOutcomes([]); setPendingError(getError(cause)) } })
    return () => { live = false }
  }, [center, pendingCenter, pendingCacheKey, isManager, reload])

  const openOutcome = (date: string) => {
    const url = new URL(location.href)
    url.searchParams.set('close_day', date)
    url.hash = 'Agenda'
    location.assign(url.toString())
  }

  const openNotice = async (name: string) => {
    try {
      const target = await ops<{patient?: string; center?: string; day_closure?: string} | null>('notifications.target', { name })
      if (!target) { feedback('Apri la pratica indicata nel messaggio.'); return }
      const url = new URL(location.href)
      if (target.day_closure) { url.searchParams.set('close_day', target.day_closure); url.hash = 'Agenda' }
      else if (target.patient && target.center) { url.searchParams.set('center', target.center); url.searchParams.set('patient', target.patient); url.searchParams.set('tab', 'Pagamenti'); url.hash = 'Pazienti' }
      else { feedback('Apri la pratica indicata nel messaggio.'); return }
      location.assign(url.toString())
    } catch (cause) { feedback(getError(cause), true) }
  }

  const markRead = async (docname: string) => {
    try {
      await call('frappe.desk.doctype.notification_log.notification_log.mark_as_read', { docname }, true)
      setReload(n => n + 1)
      if (feedback) feedback('Notifica contrassegnata come letta.')
    } catch (e) {
      if (feedback) feedback(getError(e), true)
    }
  }

  const submitRetry = async () => {
    if (!retryTarget) return
    setRetryBusy(true)
    setRetryError('')
    try {
      await call('operations.notifications.retry', { name: retryTarget.name, reason: retryReason }, true)
      setRetryTarget(null)
      setRetryReason('')
      setReload(n => n + 1)
      if (feedback) feedback('Nuovo tentativo di invio programmato.')
    } catch (e) {
      setRetryError(getError(e))
    } finally {
      setRetryBusy(false)
    }
  }

  return (
    <>
      <Heading
        eyebrow="AREA OPERATIVA"
        title="Notifiche"
        subtitle={personal ? 'Promemoria e comunicazioni personali.' : 'Avvisi e promemoria del centro.'}
      />
      <section className={`panel${personal ? ' personal-notifications' : ''}`}>
        <div className="panel-toolbar">
          <div className="panel-title">
            <h2>{personal ? 'I tuoi promemoria' : 'Notifiche e comunicazioni interne'}</h2>
            <p>Avvisi nell’app, dal più recente.</p>
          </div>
          <div className="toolbar-right">
            <Button variant="secondary" onClick={() => setReload(n => n + 1)} aria-label="Aggiorna notifiche">
              <RefreshCw size={15} /> Aggiorna
            </Button>
          </div>
        </div>
        {loading ? (
          <p className="panel-loading" role="status">Caricamento notifiche…</p>
        ) : error ? (
          <div className="notification-error" role="alert">
            <p>{error}</p>
            <Button variant="secondary" onClick={() => setReload(n => n + 1)}>Riprova</Button>
          </div>
        ) : rows.length ? (
          <ul className="notice-list" aria-label="Comunicazioni">
            {rows.map(row => {
              const kind = String(row.kind || ''), closure = kind === 'CLOSURE_REMINDER'
              const payment = kind === 'Payment Block'
              const Icon = closure ? CalendarCheck : payment ? WalletCards : Bell
              const title = closure && row.work_date ? `Chiusura del ${displayDate(row.work_date)}` : translateKind(kind || 'Comunicazione')
              const status = personal ? (row.read ? {label:'Letta',tone:'neutral' as const} : {label:'Da leggere',tone:'blue' as const})
                : deliveryLabels[String(row.state)] || {label:'Stato da verificare',tone:'warn' as const}
              const recipient = row.practitioner ? practitionerNameFor(String(row.practitioner),boot.practitioners,String(row.recipient_label || '')) : translateRecipient(row.recipient_label || row.recipient,boot)
              const desc = closure && row.work_date ? '' : payment ? 'Verifica gli importi ancora da saldare.' : translateNotification(row.message)
              const stamp = String(row.creation || '')
              const noticeId = personal ? row.cc_notification : row.name
              return <li key={String(row.name)} className="notice-entry">
                <span className="notice-icon" aria-hidden="true"><Icon size={18}/></span>
                <div className="notice-content">
                  <div className="notice-title"><h3>{title}</h3><Chip tone={status.tone}>{status.label}</Chip></div>
                  {!personal && <p className="notice-recipient">Per {recipient}</p>}
                  {desc && <p className="notice-message">{desc}</p>}
                  <time className="notice-time" dateTime={stamp.replace(' ','T')}>Registrata il {displayDate(stamp.slice(0,10))}{stamp.length >= 16 && ` alle ${stamp.slice(11,16)}`}</time>
                </div>
                <div className="notice-actions">{Boolean(noticeId) && (closure || payment) && <Button variant="secondary" onClick={()=>void openNotice(String(noticeId))}>{payment ? 'Apri pagamenti' : 'Apri chiusura giornata'}</Button>}
                  {personal && !row.read && <Button variant="ghost" onClick={()=>void markRead(String(row.name))}>Segna come letta</Button>}
                  {isManager && row.state==='Failed' && <Button variant="ghost" onClick={()=>{setRetryTarget(row);setRetryReason('');setRetryError('')}}>Riprova</Button>}
                </div>
              </li>
            })}
          </ul>
        ) : (
          <Empty title="Nessuna notifica recente" detail="Le comunicazioni del centro appariranno qui." />
        )}
        {(offset > 0 || more) && !loading && !error && <nav className="notice-pages" aria-label="Pagine delle notifiche"><Button variant="secondary" disabled={!offset} onClick={()=>setOffset(n=>Math.max(0,n-20))}>Precedenti</Button><span>Pagina {offset/20+1}</span><Button variant="secondary" disabled={!more} onClick={()=>setOffset(n=>n+20)}>Successive</Button></nav>}
      </section>
      {isManager && <MailTemplates/>}
      {isManager && <section className="panel detail-section" aria-label="Esiti da verificare"><h2>Esiti da verificare</h2><p>Contatta il professionista per le sedute concluse senza esito.</p>{pendingError && <p role="alert">{pendingError}</p>}{!pendingError && !pendingOutcomes.length && <p>Nessun esito da verificare.</p>}{pendingOutcomes.map(item => <div className="notification-outcome" key={`${item.date}:${item.practitioner}:${String(item.center || '')}`}><span><strong>{demoText(item.practitioner_name || item.practitioner)}</strong>{typeof item.center === 'string' && boot.centers.length > 1 ? <> <span className="site-pill">{shortSiteFor(item.center, boot.centers)}</span></> : null} · {displayDate(item.date)} · {String(item.count)} {Number(item.count) === 1 ? 'seduta senza esito' : 'sedute senza esito'}</span><Button variant="secondary" onClick={() => openOutcome(String(item.date))}>Apri situazione</Button></div>)}</section>}
      {retryTarget && (
        <Modal title="Nuovo tentativo notifica" onClose={() => setRetryTarget(null)}>
          <form onSubmit={e => { e.preventDefault(); void submitRetry() }}>
            <p><strong>Destinatario</strong> {retryTarget.practitioner ? practitionerNameFor(String(retryTarget.practitioner),boot.practitioners) : translateRecipient(retryTarget.recipient_label || retryTarget.recipient, boot)}</p>
            <p><strong>Tipo:</strong> {translateKind(retryTarget.kind)}</p>
            <p><strong>Messaggio:</strong> {translateNotification(retryTarget.message)}</p>
            <Field label="Motivo del nuovo tentativo" required>
              <textarea
                value={retryReason}
                onChange={e => setRetryReason(e.target.value)}
                required
                maxLength={2000}
                rows={3}
              />
            </Field>
            <FormError error={retryError} />
            <div className="form-actions">
              <Button type="button" variant="secondary" onClick={() => setRetryTarget(null)}>Annulla</Button>
              <Button disabled={retryBusy || !retryReason.trim()} type="submit">
                {retryBusy ? 'Invio…' : 'Conferma nuovo tentativo'}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </>
  )
}
