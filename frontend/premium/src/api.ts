import { invalidateViewCache } from './view_cache'

export type Row = Record<string, unknown>
export type Center = { name: string; branch: string }
export type Practitioner = { offices?:string[]; centers?: string[]; primary_center?: string; name: string; practitioner_name: string; first_name?: string; last_name?: string; status?: string }
export type Patient = { billing_center?:string; centers?: string[]; primary_center?: string; active_assignment?: boolean; name: string; patient_name: string; first_name?: string; last_name?: string }
export type Service = { name: string; centers?: string[]; cc_service_color?: string; allowed_practitioners?: string[]; cc_service_label?: string; cc_service_item?: string; cc_price_snapshot?: number; cc_currency_snapshot?: string; duration?: number; configured_first_meeting_mode?: 'sede' | 'online'; public_first_meeting_mode?: 'sede' | 'online' }
export type AgendaSlot = { center: string; practitioner: string; appointment_date: string; appointment_time: string; services: string[] }
export type AgendaResource = { id: string; practitioner: string; center: string; title: string; centerLabel: string }
export type Appointment = { name: string; cc_service_color?: string; appointment_type?: string; patient: string; patient_name: string; patient_first_name?: string; patient_last_name?: string; practitioner: string; practitioner_name: string; cc_center: string; appointment_date: string; appointment_time: string; duration: number; status: string; cc_closure_state?: string; cc_economic_state?: string; cc_paid?: number; cc_performed?: number; cc_late_cancellation?: number; cc_service_label?: string; cc_price_snapshot?: number; cc_currency_snapshot?: string; cc_classified_future?: boolean; cc_classified_to_close?: boolean }
export type PaymentBlocker = { center: string; reference_doctype: 'Sales Invoice' | 'Patient Appointment'; reference_name: string; amount: number; currency: string; due_date: string; original_due_date: string }
export type ReschedulePaymentBlock = { blocked: boolean; can_override: boolean; debts: PaymentBlocker[] }
export type ActorInfo = { user: string; full_name: string; role_label: string }
export type Boot = { actor?: ActorInfo;  center: string; centers: Center[]; patients: Patient[]; practitioners: Practitioner[]; all_practitioners?: Practitioner[]; services: Service[]; all_services?: Service[]; packages: Row[]; payment_methods: string[]; payment_labels?: Record<string, string>; roles: string[]; is_manager?: boolean; demo_labels?: Record<string, string> }
export type ExpenseCategory = { name: string; label: string; active: boolean; modified: string }
export type FinanceBoot = { actor?: ActorInfo;  office_assignees?:Record<string,string[]>; administration_team?: Practitioner[]; synthetic?: boolean; center: string; centers: Center[]; can_write: boolean; is_manager: boolean; customers: Row[]; suppliers: Row[]; accounts: Row[]; expense_categories?: ExpenseCategory[]; practitioners: Practitioner[]; items: Row[]; assignees: string[]; simulation_only: boolean; fiscal_verified: boolean; demo_labels?: Record<string, string> }

const prefix = 'centrochange_core.'
async function sessionExpired() {
  if (location.pathname !== '/premium') return false
  try {
    const response = await fetch('/api/method/frappe.auth.get_logged_user', {
      credentials: 'same-origin', headers: { Accept: 'application/json' }
    })
    if (response.status === 401 || response.status === 403) return true
    if (!response.ok) return false
    return (await response.json()).message === 'Guest'
  } catch { return false }
}
// Never render upstream exceptions, document names or HTML in operator messages.
function failureMessage(payload: Row, status: number, write: boolean): string {
  let reason = ''
  try {
    const messages = JSON.parse(String(payload._server_messages ?? '[]'))
    const last = JSON.parse(messages.at(-1))
    if (typeof last.message === 'string') reason = last.message.toLocaleLowerCase('it-IT')
  } catch { /* Upstream may omit messages, including on proxy failures. */ }
  if (reason === 'storico non disponibile.') return 'Storico non disponibile.'
  if (status === 429) return 'Troppe richieste ravvicinate. Attendi qualche istante e riprova.'
  if (/già occupat|sovrapposizion|orario non (è più )?disponibile|slot non (è più )?disponibile/.test(reason))
    return 'Questo orario non è disponibile. Aggiorna le disponibilità e scegli un altro orario.'
  if (/già stata usata|dati divers.*richiesta|richiesta.*dati diversi|timestampmismatch/i.test(reason + String(payload.exc_type)))
    return 'I dati sono cambiati. Aggiorna la pagina e controlla quanto è già stato registrato.'
  if (/superare il residuo|supera il residuo|saldo disponibile/.test(reason))
    return 'Verifica l’importo. Il pagamento deve rientrare nel residuo da saldare.'
  if (reason === 'scegli un nome distinto per questo metodo di pagamento.' || reason === 'esiste già una categoria con questo nome.')
    return 'Questo nome è già utilizzato. Scegli un nome distinto.'
  if (reason === 'la categoria è cambiata. riapri la configurazione prima di salvare.' ||
      reason === 'il nome del metodo è cambiato. riapri la configurazione prima di salvare.')
    return 'La configurazione è cambiata. Riaprila per verificare i valori aggiornati.'
  if (/metodo di pagamento|conto.*(abilitato|configurat)/.test(reason))
    return 'Verifica il metodo di pagamento configurato per la sede.'
  if (/già fatturat|già liquidat|già registrat|già pagat/.test(reason))
    return 'Questa operazione risulta già registrata. Controlla lo storico prima di proseguire.'
  if (/periodo.*366 giorni|periodo.*un anno/.test(reason)) return 'Scegli un intervallo di date entro un anno.'
  if (status === 404) return 'La voce richiesta non è disponibile. Aggiorna l’elenco e riprova.'
  if (status >= 500 && write) return 'Operazione non riuscita. Controlla lo storico prima di riprovare.'
  return 'Operazione non riuscita. Verifica i dati e riprova.'
}

async function responseBody(response: Response): Promise<Row> {
  const value: unknown = await response.json().catch(() => null)
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) return value as Row
  if (!response.ok) return {}
  throw new Error('Risposta non disponibile. Ricarica la pagina e verifica lo stato dell’operazione.')
}
export async function call<T>(method: string, args: Row = {}, write = false): Promise<T> {
  const url = '/api/method/' + (method.startsWith('frappe.') || method === 'logout' ? method : prefix + method)
  const headers: Record<string, string> = { Accept: 'application/json' }
  const options: RequestInit = { credentials: 'same-origin', headers, method: write ? 'POST' : 'GET' }
  if (write) {
    const token = document.querySelector<HTMLMetaElement>('meta[name="csrf-token"]')?.content
    if (!token) throw new Error('Sessione scaduta. Ricarica la pagina.')
    headers['X-Frappe-CSRF-Token'] = token
    headers['Content-Type'] = 'application/json'
    options.body = JSON.stringify(args)
  }
  const query = new URLSearchParams(Object.entries(args).map(([key, value]) => [key, typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value ?? '')]))
  let response: Response
  try { response = await fetch(write ? url : `${url}?${query}`, options) }
  catch { throw new Error('Connessione non disponibile. Riprova.') }
  let payload = await responseBody(response)
  // Frappe rejects an invalid CSRF token before executing the requested write.
  // A concurrent first page load can rotate the session token; refresh the
  // authenticated same-origin shell and retry that rejected request once only.
  if (write && (response.status === 400 || response.status === 403) && payload.exc_type === 'CSRFTokenError') {
    let fresh: Response
    try { fresh = await fetch('/premium', { credentials: 'same-origin', cache: 'no-store' }) }
    catch { throw new Error('Connessione non disponibile. Riprova.') }
    if (!fresh.ok || fresh.redirected || new URL(fresh.url).origin !== location.origin) {
      throw new Error('Sessione scaduta. Accedi di nuovo.')
    }
    const token = new DOMParser().parseFromString(await fresh.text(), 'text/html')
      .querySelector<HTMLMetaElement>('meta[name="csrf-token"]')?.content
    if (!token) throw new Error('Sessione scaduta. Accedi di nuovo.')
    const meta = document.querySelector<HTMLMetaElement>('meta[name="csrf-token"]')
    if (meta) meta.content = token
    headers['X-Frappe-CSRF-Token'] = token
    try { response = await fetch(url, options) }
    catch { throw new Error('Connessione non disponibile. Riprova.') }
    payload = await responseBody(response)
  }
  if (!response.ok || payload.exc || payload.exception || payload.exc_type) {
    if (response.status === 401 || response.status === 403) {
      if (await sessionExpired()) {
        invalidateViewCache()
        location.replace('/login?redirect-to=/premium')
        throw new Error('Sessione scaduta. Accedi di nuovo.')
      }
      throw new Error('Accesso negato. Verifica i permessi.')
    }
    throw new Error(failureMessage(payload, response.status, write))
  }
  if (!Object.hasOwn(payload, 'message') && method !== 'logout') {
    throw new Error('Risposta incompleta. Ricarica la pagina e verifica lo stato dell’operazione.')
  }
  if (write) invalidateViewCache()
  return payload.message as T
}

export const ops = <T>(name: string, args: Row = {}, write = false) => call<T>('operations.' + name, args, write)
export const finance = <T>(name: string, args: Row = {}, write = false) => call<T>('finance.' + name, args, write)
export const schedule = <T>(name: string, args: Row = {}, write = false) => call<T>('scheduling.' + name, args, write)
export const requestKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')
export const romeDateAt = (at: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)
export const romeToday = () => romeDateAt(new Date())
export const recentPaymentStart = () => {
  const [year, month, day] = romeToday().split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day) - 90 * 86_400_000).toISOString().slice(0, 10)
}
export const displayDate = (value: unknown) => { const iso = String(value ?? '').slice(0, 10); return /^\d{4}-\d\d-\d\d$/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : String(value ?? '') }
export const money = (value: unknown, currency = 'EUR') => value == null ? 'Da definire' : new Intl.NumberFormat('it-IT', { style: 'currency', currency }).format(Number(value))
export const time = (value: unknown) => {
  const match = /^(\d{1,2}):([0-5]\d)(?::|$)/.exec(String(value ?? ''))
  return match ? match[1].padStart(2, '0') + ':' + match[2] : ''
}

export function parseRomeAppointmentUtcMs(dateStr: string, timeStr?: string): number {
  const [y, m, d] = dateStr.split('-').map(Number)
  const [hh, mm, ss = 0] = (timeStr || '00:00:00').split(':').map(Number)
  const targetUtcGuess = Date.UTC(y, m - 1, d, hh, mm, ss)
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Rome',
    year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', second: 'numeric',
    hour12: false
  })
  const parts = formatter.formatToParts(new Date(targetUtcGuess))
  const p: Record<string, number> = {}
  for (const part of parts) {
    if (part.type !== 'literal') p[part.type] = Number(part.value)
  }
  const asRomeUtc = Date.UTC(p.year, p.month - 1, p.day, (p.hour || 0) % 24, p.minute || 0, p.second || 0)
  const offsetMs = asRomeUtc - targetUtcGuess
  return targetUtcGuess - offsetMs
}

export function computeCancellationNotice(dateStr: string, timeStr?: string, nowMs = Date.now()) {
  const appStartUtcMs = parseRomeAppointmentUtcMs(dateStr, timeStr)
  const diffMs = appStartUtcMs - nowMs
  const diffSeconds = diffMs / 1000
  // Exactly 48 hours = 172800 seconds
  const isTimely = diffSeconds >= 172800
  let noticeDisplay = ''
  if (diffSeconds <= 0) {
    noticeDisplay = 'Orario di inizio già superato'
  } else if (diffSeconds < 3600) {
    noticeDisplay = 'Meno di 1 ora'
  } else {
    const totalMinutes = Math.floor(diffSeconds / 60)
    const hours = Math.floor(totalMinutes / 60)
    const minutes = totalMinutes % 60
    noticeDisplay = `${hours} ore e ${minutes} min`
  }
  return { diffSeconds, isTimely, noticeDisplay }
}

