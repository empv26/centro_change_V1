import { type Appointment, type AgendaSlot, type AgendaResource, type Row, displayDate, time, romeToday } from './api'
import { demoPatient, demoText, serviceLabel } from './demo_labels'

export const appointmentStatus = (row: Appointment) => row.status === 'Cancelled' ? 'Cancellata' : row.cc_performed ? 'Svolta' : ''
export function eventAppearance(row: Appointment) {
  const color = /^#[0-9a-f]{6}$/i.test(row.cc_service_color || '') ? row.cc_service_color : undefined
  return {
    className: [row.status === 'Cancelled' ? 'event-cancelled' : row.cc_performed ? 'event-done' : 'event-booked', color && 'service-colored'].filter(Boolean).join(' '),
    style: color ? { '--service-color': color } as React.CSSProperties : {}
  }
}
type Positioned = { row: Appointment; top: number; height: number; lane: number; lanes: number }
const normalScale = 0.8
const minutes = (value: string) => {
  const [hours, mins] = String(value).split(':').map(Number)
  return Number.isFinite(hours) && Number.isFinite(mins) ? hours * 60 + mins : 0
}
const shortSite = (label: string) => label.replace(/^Centro Change\s*[—–-]\s*/i, '').trim() || label
const romeNowMinutes = () => {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date())
  const h = Number(parts.find(p => p.type === 'hour')?.value ?? 0)
  const m = Number(parts.find(p => p.type === 'minute')?.value ?? 0)
  return h * 60 + m
}
const clock = (value: number) => `${String(Math.floor(value / 60)).padStart(2, '0')}:00`

function position(rows: Appointment[], first: number, pixelsPerMinute: number): Positioned[] {
  const sorted = [...rows].sort((a, b) => minutes(a.appointment_time) - minutes(b.appointment_time) || a.name.localeCompare(b.name))
  const result: Positioned[] = []
  let cluster: { row: Appointment; start: number; end: number; lane: number }[] = []
  let clusterEnd = 0
  const flush = () => {
    const lanes = Math.max(1, ...cluster.map(item => item.lane + 1))
    cluster.forEach(item => result.push({ row: item.row, top: (item.start - first) * pixelsPerMinute,
      height: Math.max(32, (item.end - item.start) * normalScale), lane: item.lane, lanes }))
    cluster = []; clusterEnd = 0
  }
  for (const row of sorted) {
    const start = minutes(row.appointment_time)
    const end = start + Math.max(1, Number(row.duration) || 60)
    if (cluster.length && start >= clusterEnd) flush()
    const used = new Set(cluster.filter(item => item.end > start).map(item => item.lane))
    let lane = 0
    while (used.has(lane)) lane++
    cluster.push({ row, start, end, lane })
    clusterEnd = Math.max(clusterEnd, end)
  }
  if (cluster.length) flush()
  return result
}

export function WeekGrid({ days, resources, rows, slots, schedules, onSelect, onBook }: {
  days: string[]; resources: AgendaResource[]; rows: Appointment[]; slots: AgendaSlot[]; schedules: Row[];
  onSelect: (row: Appointment) => void; onBook: (slot: AgendaSlot) => void
}) {
  const today = romeToday()
  const nowMins = romeNowMinutes()
  const groupedSlots = new Map<string, AgendaSlot[]>()
  const groupKey = (center: string, practitioner: string, date: string) => JSON.stringify([center, practitioner, date])
  for (const slot of slots) {
    const key = groupKey(slot.center, slot.practitioner, slot.appointment_date)
    const group = groupedSlots.get(key) || []
    group.push(slot)
    groupedSlots.set(key, group)
  }
  let interval = 30
  for (const group of groupedSlots.values()) {
    group.sort((a,b) => minutes(a.appointment_time) - minutes(b.appointment_time))
    for (let i=1; i < group.length; i++) {
      const gap = minutes(group[i].appointment_time) - minutes(group[i-1].appointment_time)
      if (gap > 0) interval = Math.min(interval, gap)
    }
  }
  const pixelsPerMinute = Math.max(normalScale, 24 / interval)
  const first = Math.max(0, Math.floor(Math.min(480, ...rows.map(row => minutes(row.appointment_time)), ...slots.map(s => minutes(s.appointment_time))) / 60) * 60)
  const last = Math.min(1440, Math.ceil(Math.max(1200, ...rows.map(row => minutes(row.appointment_time) + (Number(row.duration) || 60)), ...slots.map(s => minutes(s.appointment_time) + interval)) / 60) * 60)
  const height = (last - first) * pixelsPerMinute
  const ticks = Array.from({ length: Math.floor((last - first) / 120) + 1 }, (_, index) => first + index * 120)
  return <div className="week-scroll" role="region" aria-label="Agenda settimanale" tabIndex={0}>
    <div className="week-grid" style={{ '--week-timeline-height': `${height}px`, '--week-tick-height': `${120*pixelsPerMinute}px` } as React.CSSProperties}>
      <div className="week-header"><div className="week-corner">Professionista</div>{days.map(day => <div className={`week-day ${day === today ? 'week-day-today' : ''}`} key={day} data-date={day}><strong>{new Intl.DateTimeFormat('it-IT', { weekday: 'long' }).format(new Date(`${day}T12:00:00`))}</strong><span>{displayDate(day)}</span>{day === today && <span className="today-badge">Oggi</span>}</div>)}</div>
      {resources.map(resource => {
        const schedulesHere = schedules.filter(s => s.practitioner === resource.practitioner && s.center === resource.center)
        return <div className="week-row" key={resource.id} data-center={resource.center} data-practitioner={resource.practitioner}>
          <div className="week-professional"><span className="avatar">{demoText(resource.title).slice(0, 2).toLocaleUpperCase('it-IT')}</span><div className="week-prof-meta"><strong title={resource.title}>{resource.title}</strong>{resource.centerLabel && <span className="site-pill" title={resource.centerLabel}>{shortSite(resource.centerLabel)}</span>}</div><div className="week-hour-axis" aria-hidden="true">{ticks.map(tick => <span key={tick} style={{ top: (tick - first) * pixelsPerMinute }}>{clock(tick)}</span>)}</div></div>
          {days.map(day => {
            const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'long' }).format(new Date(`${day}T12:00:00`))
            const daySlots = groupedSlots.get(groupKey(resource.center, resource.practitioner, day)) || []
            const isOff = !daySlots.length && schedulesHere.length > 0 && !schedulesHere.some(s => (s.time_slots as {day: string}[] || []).some(t => t.day === weekday))
            const hasAbsence = schedulesHere.some(s => (s.absences as { start_date: string; end_date: string }[] || []).some(a => day >= a.start_date && day <= a.end_date))
            const events = rows.filter(row => row.practitioner === resource.practitioner && row.cc_center === resource.center && row.appointment_date === day)
            const isPast = day < today
            return <div className={`week-cell ${isOff ? 'week-cell-off' : ''} ${isPast && !isOff ? 'week-cell-past' : ''}`.trim()} key={day} data-date={day} data-practitioner={resource.practitioner} data-center={resource.center}>
              <div className="week-day-status">{hasAbsence ? <div className="week-absence-block">Assenza registrata</div> : isOff && <div className="week-off-indicator">Non in servizio</div>}</div>
              <div className="week-sessions">
                {day === today && !isOff && nowMins > first && nowMins < last && <>
                  <div className="week-past-overlay" aria-hidden="true" style={{ height: (nowMins - first) * pixelsPerMinute }} />
                  <div className="week-now-line" aria-hidden="true" style={{ top: (nowMins - first) * pixelsPerMinute }} />
                </>}
                {daySlots.map(slot => <div className="week-slot" key={slot.appointment_time} data-time={time(slot.appointment_time)} style={{top:(minutes(slot.appointment_time)-first)*pixelsPerMinute, height:interval*pixelsPerMinute}}>
                  <button className="week-add" aria-label={`Nuova prenotazione ${resource.title} ${resource.centerLabel} ${displayDate(day)} ${time(slot.appointment_time)}`} title={`Prenota alle ${time(slot.appointment_time)}`} onClick={() => onBook(slot)}><time>{time(slot.appointment_time)}</time></button>
                </div>)}
                {position(events, first, pixelsPerMinute).map(({ row, top, height: eventHeight, lane, lanes }) => {
                  const visual = eventAppearance(row), status = appointmentStatus(row)
                  const patient = demoPatient(row.patient, row.patient_name, row.patient_first_name, row.patient_last_name)
                  const service = serviceLabel(row.cc_service_label) || 'Seduta'
                  return <button key={row.name} className={`week-event ${visual.className}`} data-time={time(row.appointment_time)} style={{ ...visual.style, top, height:eventHeight, left: `${lane * 100 / lanes}%`, width: `${100 / lanes}%` }} onClick={() => onSelect(row)} aria-label={[time(row.appointment_time),patient,service,status].filter(Boolean).join(' · ')}><time>{time(row.appointment_time)} {status && <em>{status}</em>}</time><strong>{patient}</strong><span>{service}</span></button>
                })}
              </div>
            </div>
          })}
        </div>
      })}
    </div>
  </div>
}
