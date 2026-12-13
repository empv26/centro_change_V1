import { cloneElement, createContext, isValidElement, useContext, type ReactNode } from 'react'
import { Plus } from 'lucide-react'
import { type AgendaSlot, time } from './api'

function cellKey(resource: string, date: string, hour: number, minute: number) {
  return JSON.stringify([resource, date, hour, minute < 30 ? 0 : 30])
}

export function daySlotMap(slots: AgendaSlot[]) {
  const cells = new Map<string, AgendaSlot[]>()
  for (const slot of slots) {
    const [hour, minute] = slot.appointment_time.split(':').map(Number)
    const resource = JSON.stringify([slot.center, slot.practitioner])
    const key = cellKey(resource, slot.appointment_date, hour, minute)
    const starts = cells.get(key) || []
    starts.push(slot)
    cells.set(key, starts)
  }
  for (const starts of cells.values()) starts.sort((a, b) => a.appointment_time.localeCompare(b.appointment_time))
  return cells
}

export const DaySlotContext = createContext<{
  cells: Map<string, AgendaSlot[]>
  openSlot: (slot: AgendaSlot) => void
  resourceLabels: Map<string, string>
} | null>(null)

// react-big-calendar passes resource and value to day cells and omits the resource in its hour gutter.
export function DaySlotCell({resource, value, children}: {resource?: string; value?: Date; children?: ReactNode}) {
  const context = useContext(DaySlotContext)
  if (!context || !resource || !value || !isValidElement<{className?:string;children?:ReactNode}>(children)) return <>{children}</>
  const date = [value.getFullYear(), String(value.getMonth()+1).padStart(2,'0'), String(value.getDate()).padStart(2,'0')].join('-')
  const starts = context.cells.get(cellKey(resource, date, value.getHours(), value.getMinutes()))
  if (!starts?.length) return children

  const location = context.resourceLabels.get(resource)
  const control = <span className="day-slot-options">{starts.map(slot => {
    const clock = time(slot.appointment_time)
    return <button type="button" className="day-slot-control" key={clock}
      aria-label={`Prenota alle ${clock} · ${location}`} title={`Prenota alle ${clock}`}
      onClick={() => context.openSlot(slot)}><time>{clock}</time><Plus size={14} strokeWidth={2.25} aria-hidden="true" /></button>
  })}</span>
  return cloneElement(children, {className:`${children.props.className || ''} day-available-slot`}, children.props.children, control)
}
