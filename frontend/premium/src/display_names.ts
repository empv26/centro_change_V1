import type { Center, Practitioner } from './api'
import { demoText, syntheticCode, syntheticLetter } from './demo_labels'

// Prefer an exact, scoped alias, then the descriptive Frappe field. IDs remain
// values for navigation/API calls; missing fixture names are stated plainly.
export function centerName(center: Center): string {
  const alias = demoText(center.name)
  if (alias !== center.name) return alias
  const branch = String(center.branch ?? '').trim()
  const display = demoText(branch)
  if (display && !syntheticCode(display)) return display
  const letter = syntheticLetter(branch)
  return letter ? `Centro di prova ${letter}` : 'Sede senza nome'
}

export function centerNameFor(identifier: string, centers: Center[]): string {
  const center = centers.find(row => row.name === identifier)
  return center ? centerName(center) : 'Sede non disponibile'
}

export function shortSiteLabel(label: string): string {
  return label.replace(/^Centro Change\s*[—–-]\s*/i, '').trim() || label
}

export function shortSiteFor(identifier: string, centers: Center[]): string {
  return shortSiteLabel(centerNameFor(identifier, centers))
}

export function sortCenters(centers: Center[]): Center[] {
  return [...centers].sort((a, b) => centerName(a).localeCompare(centerName(b), 'it-IT', { numeric: true }))
}

export function practitionerName(practitioner: Practitioner): string {
  const alias = demoText(practitioner.name)
  if (alias !== practitioner.name) return alias
  const display = demoText(String(practitioner.practitioner_name ?? '').trim())
  if (display && !syntheticCode(display)) return display
  const letter = syntheticLetter(practitioner.practitioner_name)
  return letter ? `Professionista di prova ${letter}` : 'Professionista senza nome'
}

export function practitionerNameFor(identifier: string, practitioners: Practitioner[], snapshot?: string): string {
  const practitioner = practitioners.find(row => row.name === identifier)
  if (practitioner) return practitionerName(practitioner)
  const alias = demoText(identifier)
  if (alias !== identifier) return alias
  const display = demoText(String(snapshot ?? '').trim())
  if (display && !syntheticCode(display)) return display
  const letter = syntheticLetter(snapshot)
  return letter ? `Professionista di prova ${letter}` : 'Professionista non disponibile'
}

// Same presentation wording as the existing Frappe session printout.
const closureNames: Record<string, string> = {
  Pending: 'Da chiudere', Closed: 'Chiusa', 'Auto Locked': 'Esito da registrare', Reopened: 'Riaperta'
}
const economyNames: Record<string, string> = {
  Pending: 'Da definire', Due: 'Dovuta', 'Non Due': 'Non dovuta',
  'Package Covered': 'Coperta da pacchetto', Waived: 'Rinuncia economica'
}
export const closureName = (value: unknown) => closureNames[String(value ?? '')] ?? String(value ?? '—')
export const economyName = (value: unknown) => economyNames[String(value ?? '')] ?? String(value ?? '—')

const paymentNames: Record<string, string> = {
  cash: 'Contanti', contanti: 'Contanti', 'wire transfer': 'Bonifico', 'bank transfer': 'Bonifico',
  'bank draft': 'Effetto bancario', 'credit card': 'POS', pos: 'POS', card: 'POS', cheque: 'Assegno'
}
export function paymentMethodLabel(name: unknown, configured?: Record<string, string>): string {
  const value = String(name ?? '').trim()
  if (configured?.[value]) return configured[value]
  if (/^CC-MVP-POS-|^Carta POS/i.test(value)) return 'POS'
  if (/^CC DEV PROFILE CASH$/i.test(value)) return 'Contanti'
  if (/^CC[- ](?:DEV|SYNTHETIC|MVP)/i.test(value)) return 'Altro metodo'
  return paymentNames[value.toLowerCase()] ?? (value || '—')
}

const syntheticAuditRoles: Record<string, string> = {
  m: 'Manager di prova', s: 'Segreteria di prova', a: 'Professionista di prova A',
  b: 'Professionista di prova B', c: 'Professionista di prova C',
  f: 'Amministrazione di prova', t: 'Commercialista di prova'
}

export const auditActorName = (value: unknown) => {
  const raw = String(value ?? '').trim()
  if (raw === 'cc-automation-service@example.invalid') return 'Servizio automatico'
  const match = /^cc-http-[a-z0-9]{10}-([msabcft])@example\.invalid$/i.exec(raw)
  return match ? syntheticAuditRoles[match[1].toLowerCase()] : raw || 'Autore non disponibile'
}
