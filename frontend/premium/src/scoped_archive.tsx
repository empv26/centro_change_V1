import React, { useEffect, useRef, useState } from 'react'
import { ArrowRight, ChevronDown, Printer, Search } from 'lucide-react'
import { displayDate, money, recentPaymentStart, requestKey, romeToday, type Boot, type FinanceBoot, type Row } from './api'
import { getCached, setCached } from './view_cache'
import { archiveDetail, createArchive, creatableKinds, documentDetail, documentPreview, editableKinds, financeKinds, listArchive, saveArchive, type ArchiveKind, type ArchiveRecord, type FinanceDocument, type PrintPreview } from './scoped_api'
import { Disclosure, Button, DataTable, DateInput, Empty, Field, FormError, Heading, Modal, SearchableSelect } from './ui'
import { financeFieldValue } from './finance_locale'
import { demoText, serviceLabel, syntheticCode, syntheticLetter } from './demo_labels'
import { centerName, centerNameFor, paymentMethodLabel, sortCenters } from './display_names'

type FieldSpec = { key: string; label: string; edit?: boolean; required?: boolean; kind?: 'text' | 'number' | 'email' | 'select'; values?: { value: string; label: string }[] }
type ScopedArchiveKind = Exclude<ArchiveKind, 'Patient' | 'Healthcare Practitioner'>
type Spec = { kind: ScopedArchiveKind; label: string; group: 'Catalogo' | 'Amministrazione'; fields: FieldSpec[] }
const status: FieldSpec = { key: 'enabled', label: 'Stato', edit: true, kind: 'select', values: [{ value: '1', label: 'Attivo' }, { value: '0', label: 'Disattivato' }] }
const specs: Spec[] = [
  { kind: 'Item', label: 'Articoli', group: 'Catalogo', fields: [{ key: 'item_name', label: 'Articolo', edit: true, required: true }, { key: 'item_group', label: 'Gruppo' }, { key: 'stock_uom', label: 'Unità' }, { key: 'disabled', label: 'Stato' }] },
  { kind: 'Item Price', label: 'Tariffe', group: 'Catalogo', fields: [{ key: 'item_code', label: 'Articolo' }, { key: 'price_list', label: 'Listino' }, { key: 'price_list_rate', label: 'Tariffa', edit: true, required: true, kind: 'number' }, { key: 'currency', label: 'Valuta' }, { key: 'valid_from', label: 'Valida dal' }] },
  { kind: 'Appointment Type', label: 'Tipi seduta', group: 'Catalogo', fields: [{ key: 'appointment_type', label: 'Tipo seduta' }, { key: 'default_duration', label: 'Durata (min)', edit: true, required: true, kind: 'number' }, { key: 'cc_service_item', label: 'Articolo' }] },
  { kind: 'CC Center Service', label: 'Servizi del centro', group: 'Catalogo', fields: [{ key: 'appointment_type', label: 'Tipo seduta' }, { key: 'center', label: 'Centro' }, status] },
  { kind: 'CC Package Template', label: 'Modelli pacchetto', group: 'Catalogo', fields: [{ key: 'title', label: 'Modello', edit: true, required: true }, { key: 'service_item', label: 'Articolo' }, { key: 'units', label: 'Numero di sedute incluse', edit: true, required: true, kind: 'number' }, status] },
  { kind: 'Sales Invoice', label: 'Fatture pazienti', group: 'Amministrazione', fields: [{ key: 'name', label: 'Fattura' }, { key: 'party_label', label: 'Intestatario' }, { key: 'posting_date', label: 'Data' }, { key: 'grand_total', label: 'Totale' }, { key: 'outstanding_amount', label: 'Residuo' }, { key: 'docstatus', label: 'Stato documento' }] },
  { kind: 'Purchase Invoice', label: 'Fatture ricevute', group: 'Amministrazione', fields: [{ key: 'name', label: 'Fattura' }, { key: 'party_label', label: 'Fornitore' }, { key: 'posting_date', label: 'Data' }, { key: 'grand_total', label: 'Totale' }, { key: 'outstanding_amount', label: 'Residuo' }, { key: 'docstatus', label: 'Stato documento' }] },
  { kind: 'Payment Entry', label: 'Pagamenti', group: 'Amministrazione', fields: [{ key: 'name', label: 'Pagamento' }, { key: 'party_label', label: 'Soggetto' }, { key: 'posting_date', label: 'Data' }, { key: 'payment_type', label: 'Tipo' }, { key: 'paid_amount', label: 'Importo' }, { key: 'unallocated_amount', label: 'Importo non attribuito' }, { key: 'docstatus', label: 'Stato documento' }] },
]
const view = (field: FieldSpec, value: unknown) => {
  if (value == null || value === '') return '—'
  if (field.key === 'docstatus') {
    const v = Number(value)
    if (v === 0) return 'Bozza'
    if (v === 1) return 'Confermata'
    if (v === 2) return 'Annullata'
    return String(value)
  }
  if (/date|valid_from/.test(field.key)) return displayDate(value)
  if (/amount|total|rate|deposit|withdrawal/.test(field.key)) return money(value)
  if (field.key === 'enabled' || field.key === 'disabled') {
    if (field.key === 'disabled') return Number(value) ? 'Disattivato' : 'Attivo'
    return Number(value) ? 'Attivo' : 'Disattivato'
  }
  if (field.key === 'item_group' && value === 'Services') return 'Servizi'
  if (field.key === 'stock_uom') {
    const s = String(value)
    if (s === 'Nos') return 'Sedute'
    if (s === 'Services') return 'Servizi'
    return s
  }
  if (field.key === 'payment_type') return financeFieldValue(field.key, value)
  return demoText(value)
}

const archiveCatalogName = (kind: ArchiveKind, row: Row) => {
  const field = kind === 'Item' ? 'item_name' : kind === 'CC Package Template' ? 'title' : ''
  const value = String(row[field] ?? row.name ?? '')
  if (field && syntheticCode(value)) return `${kind === 'Item' ? 'Articolo' : 'Pacchetto'} di prova ${syntheticLetter(value) ?? ''}`.trim()
  return field ? value : demoText(value)
}

/** Live candidate: reads only approved projections; writes only manager-scoped existing records. */
export function ScopedArchive({ boot, financeBoot, center, onCenterChange }: { boot: Boot | null; financeBoot: FinanceBoot | null; center: string; onCenterChange?: (next: string) => void }) {
  const archiveCenters = boot?.centers?.length ? boot.centers : financeBoot?.centers ?? []
  const manager = !!boot?.roles.includes('CC Manager') || !!financeBoot?.is_manager
  const visible = specs.filter(spec => spec.group === 'Catalogo' ? manager && !!boot : !!financeBoot)
  const [kind, setKind] = useState<ScopedArchiveKind>(() => {
    const params = new URLSearchParams(location.search)
    const requested = params.get('archive_kind')
    return visible.find(item => item.kind === requested)?.kind ?? visible[0]?.kind ?? 'Sales Invoice'
  })
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [paymentStart, setPaymentStart] = useState(recentPaymentStart)
  const [paymentEnd, setPaymentEnd] = useState(romeToday())
  const initSpec = visible.find(s => s.kind === kind) ?? visible[0]
  const initKey = `${center}\u0000${initSpec.kind}\u0000${debouncedSearch}\u0000${paymentStart}\u0000${paymentEnd}`
  const initArchive = getCached<{ rows: ArchiveRecord[]; has_more: boolean }>(`archive:${initKey}`)
  const [rows, setRows] = useState<ArchiveRecord[]>(() => initArchive?.rows ?? [])
  const [loadedKey, setLoadedKey] = useState(() => initArchive ? initKey : '')
  const [hasMore, setHasMore] = useState(() => Boolean(initArchive?.has_more))
  const [loading, setLoading] = useState(() => !initArchive)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const searchGen = useRef(0)
  const detailGen = useRef(0)
  const [selected, setSelected] = useState<ArchiveRecord | null>(null)
  const [document, setDocument] = useState<FinanceDocument | null>(null)
  const [draft, setDraft] = useState<Row | null>(null)
  const [creating, setCreating] = useState(false)
  const [reason, setReason] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [preview, setPreview] = useState<PrintPreview | null>(null)
  const [availableItems, setAvailableItems] = useState<{ value: string; label: string }[]>([])
  const [availableTypes, setAvailableTypes] = useState<{ value: string; label: string }[]>([])
  const key = useRef(requestKey())
  const frame = useRef<HTMLIFrameElement>(null)
  const listScroll = useRef(0)
  const detailHeading = useRef<HTMLHeadingElement>(null)
  const editorHeading = useRef<HTMLHeadingElement>(null)
  const wasEditing = useRef(false)
  const spec = visible.find(s => s.kind === kind) ?? visible[0]
  const queryKey = `${center}\u0000${spec.kind}\u0000${debouncedSearch}\u0000${paymentStart}\u0000${paymentEnd}`

  useEffect(() => {
    if (!search) { setDebouncedSearch(''); return }
    const timer = setTimeout(() => {
      setDebouncedSearch(search)
    }, 200)
    return () => clearTimeout(timer)
  }, [search])

  useEffect(() => {
    if (!creating || !center) return
    let live = true
    listArchive(center, 'Item', 0).then(result => {
      if (live) setAvailableItems(result.rows.map(r => ({ value: String(r.name), label: archiveCatalogName('Item', r) })))
    }).catch(() => {})
    listArchive(center, 'Appointment Type', 0).then(result => {
      if (live) setAvailableTypes(result.rows.map(r => ({ value: String(r.name), label: serviceLabel(r.appointment_type || r.name) })))
    }).catch(() => {})
    return () => { live = false }
  }, [creating, center])

  async function refresh(activeKind = spec.kind, query = debouncedSearch, force = false) {
    const gen = ++searchGen.current
    const targetKey = `${center}\u0000${activeKind}\u0000${query}\u0000${paymentStart}\u0000${paymentEnd}`
    const cached = !force ? getCached<{ rows: ArchiveRecord[]; has_more: boolean }>(`archive:${targetKey}`) : undefined
    setError('')
    if (cached) {
      setRows(cached.rows)
      setHasMore(cached.has_more)
      setLoadedKey(targetKey)
      setLoading(false)
    } else {
      setLoading(true)
    }
    try {
      const result = await listArchive(center, activeKind, 0, { start: paymentStart, end: paymentEnd }, query)
      if (gen === searchGen.current) {
        setRows(result.rows)
        setHasMore(result.has_more)
        setLoadedKey(targetKey)
        setCached(`archive:${targetKey}`, { rows: result.rows, has_more: result.has_more })
      }
    } catch (cause) {
      if (gen === searchGen.current) {
        setRows([])
        setHasMore(false)
        setLoadedKey(targetKey)
        setError(cause instanceof Error ? cause.message : 'Caricamento non riuscito.')
      }
    } finally {
      if (gen === searchGen.current) setLoading(false)
    }
  }

  useEffect(() => {
    detailGen.current++
    setSelected(null)
    setDocument(null)
    setPreview(null)
    setDraft(null)
    void refresh(spec.kind, debouncedSearch)
  }, [center, spec.kind, debouncedSearch, paymentStart, paymentEnd])

  const more = async () => {
    const gen = searchGen.current
    setLoading(true); setError('')
    try {
      const result = await listArchive(center, spec.kind, rows.length, { start: paymentStart, end: paymentEnd }, debouncedSearch)
      if (gen === searchGen.current) {
        setRows(old => [...old, ...result.rows])
        setHasMore(result.has_more)
      }
    } catch (cause) {
      if (gen === searchGen.current) setError(cause instanceof Error ? cause.message : 'Caricamento non riuscito.')
    } finally {
      if (gen === searchGen.current) setLoading(false)
    }
  }

  // The server already applies center/role scoped search before pagination.
  // Filtering a loaded page again would hide valid matches by code or alias.
  const pendingQuery = loadedKey !== queryKey || search !== debouncedSearch
  const filtered = pendingQuery ? [] : rows

  const change = (next: ScopedArchiveKind) => {
    const url = new URL(location.href); url.searchParams.delete('archive'); url.searchParams.delete('archive_record'); url.searchParams.delete('archive_kind'); history.replaceState(null, '', url)
    setKind(next)
    setNotice('')
    setError('')
    setSearch('')
    setDebouncedSearch('')
  }
  const open = async (row: ArchiveRecord, navigate = true) => {
    listScroll.current = window.scrollY
    const gen = ++detailGen.current
    let opened = false
    setLoading(true); setError('')
    try {
      if (kind === 'Sales Invoice' || kind === 'Purchase Invoice' || kind === 'Payment Entry') {
        const result = await documentDetail(center, kind, row.name)
        if (gen !== detailGen.current) return
        setDocument(result)
        setSelected({ ...row, ...result, party_label: result.party })
      } else {
        const result = financeKinds.includes(kind) ? row : await archiveDetail(center, kind, row.name)
        if (gen !== detailGen.current) return
        setDocument(null); setSelected(result)
      }
      opened = true
    }
    catch (cause) { if (gen === detailGen.current) setError(cause instanceof Error ? cause.message : 'Dettaglio non disponibile.') }
    finally { if (gen === detailGen.current) setLoading(false) }
    if (opened && navigate && gen === detailGen.current) {
      const url = new URL(location.href); url.searchParams.set('archive_kind', kind); url.searchParams.set('archive_record', row.name); history.pushState(null, '', url)
    }
  }
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const id = params.get('archive_record')
    const requested = params.get('archive_kind') ?? ''
    if (!id || requested !== kind || !visible.some(item => item.kind === kind)) return
    void open({ name: id } as ArchiveRecord, false)
  }, [center, manager, kind])
  useEffect(() => { if (selected) { window.scrollTo(0, 0); detailHeading.current?.focus() } }, [selected?.name])
  useEffect(() => {
    if (draft || confirm) { wasEditing.current = true; editorHeading.current?.focus() }
    else if (wasEditing.current) { wasEditing.current = false; const target = window.document.querySelector<HTMLElement>('[data-archive-edit], [data-archive-create], .archive-filters input[type=search]'); target?.focus({ preventScroll: true }) }
  }, [!!draft, confirm])
  const closeDetail = () => {
    detailGen.current++; setSelected(null); setDocument(null); setDraft(null); setConfirm(false)
    const url = new URL(location.href); url.searchParams.delete('archive'); url.searchParams.delete('archive_record'); url.searchParams.delete('archive_kind'); history.replaceState(null, '', url)
    requestAnimationFrame(() => { window.scrollTo(0, listScroll.current); window.document.querySelector<HTMLInputElement>('.archive-filters input[type=search]')?.focus({ preventScroll: true }) })
  }
  useEffect(() => {
    const onBack = () => {
      const params = new URLSearchParams(location.search), requested = params.get('archive_kind'), id = params.get('archive_record')
      if (!id || requested !== kind) { detailGen.current++; setSelected(null); setDocument(null); setDraft(null); setConfirm(false); requestAnimationFrame(() => window.scrollTo(0, listScroll.current)); return }
      void open({ name: id } as ArchiveRecord, false)
    }
    window.addEventListener('popstate', onBack)
    return () => window.removeEventListener('popstate', onBack)
  }, [kind, center])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || preview ||
          (event.target instanceof Element && event.target.closest('[aria-modal="true"]'))) return
      if (confirm) { setConfirm(false); return }
      if (draft) { setDraft(null); return }
      if (selected) closeDetail()
    }
    window.document.addEventListener('keydown', onKey)
    return () => window.document.removeEventListener('keydown', onKey)
  }, [selected, draft, confirm, preview])
  const editableNameKey = kind === 'Item' ? 'item_name' : kind === 'CC Package Template' ? 'title' : ''
  const edit = () => {
    if (!selected) return
    setCreating(false)
    const hideSyntheticName = editableNameKey && syntheticCode(selected[editableNameKey])
    setDraft({ ...selected, ...(hideSyntheticName ? { [editableNameKey]: '' } : {}) })
    setReason('')
    key.current = requestKey()
    setConfirm(false)
    setError('')
  }
  const beginCreate = () => { setCreating(true); setSelected(null); setDraft({ enabled: 1, valid_from: romeToday() }); setReason(''); key.current = requestKey(); setError('') }
  const update = (field: string, value: string) => { setDraft(old => ({ ...old, [field]: value })); key.current = requestKey() }
  const validate = () => {
    if (!draft) return 'Scheda non disponibile.'
    for (const field of formFields) {
      const value = String(draft[field.key] ?? '').trim()
      if (field.required && !value) return `Compila ${field.label.toLocaleLowerCase('it-IT')}.`
      if (field.kind === 'number' && (!Number.isFinite(Number(value)) || Number(value) < 0)) return `Verifica ${field.label.toLocaleLowerCase('it-IT')}.`
      if (field.kind === 'email' && value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return 'Email non valida.'
    }
    if (!reason.trim()) return 'Indica il motivo della modifica.'
    return ''
  }
  const save = async () => {
    const issue = validate(); if (issue) { setError(issue); setConfirm(false); return }
    if (!draft || (!selected && !creating)) return
    setLoading(true); setError(''); setConfirm(false)
    try {
      const result = creating ? await createArchive(center, kind, draft, reason.trim(), key.current) : await saveArchive(center, kind, selected!, draft, reason.trim(), key.current)
      const current = await archiveDetail(center, kind, result.name)
      setSelected(current); setDraft(null); setCreating(false); setNotice('Scheda salvata con successo.'); await refresh(kind, debouncedSearch)
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Salvataggio non riuscito.') }
    finally { setLoading(false) }
  }
  const print = async () => {
    if (!selected || !['Sales Invoice', 'Purchase Invoice', 'Payment Entry'].includes(kind)) return
    const gen = detailGen.current
    setLoading(true); setError('')
    try { const result = await documentPreview(center, kind as 'Sales Invoice' | 'Purchase Invoice' | 'Payment Entry', selected.name); if (gen === detailGen.current) setPreview(result) }
    catch (cause) { if (gen === detailGen.current) setError(cause instanceof Error ? cause.message : 'Anteprima non disponibile.') }
    finally { if (gen === detailGen.current) setLoading(false) }
  }
  const formFields: FieldSpec[] = creating ? spec.fields.filter(field => field.edit || (kind === 'Item Price' && ['item_code', 'valid_from'].includes(field.key)) || (kind === 'Appointment Type' && ['appointment_type', 'cc_service_item'].includes(field.key)) || (kind === 'CC Center Service' && field.key === 'appointment_type') || (kind === 'CC Package Template' && field.key === 'service_item')).map(field => ({ ...field, required: true })) : spec.fields.filter(field => field.edit)
  const displayField = (field: FieldSpec, row: Row | null) => {
    if (!row) return '—'
    if (['item_code', 'cc_service_item', 'service_item'].includes(field.key)) {
      const code = String(row[field.key] || '')
      const label = availableItems.find(item => item.value === code)?.label || row.service_item_label
      if (label) return serviceLabel(label)
      const known = boot?.services.find(service => service.cc_service_item === code)
      if (known?.cc_service_label) return serviceLabel(known.cc_service_label)
      return code ? 'Articolo senza descrizione' : '—'
    }
    if (field.key === editableNameKey) return archiveCatalogName(kind, row)
    return view(field, row[field.key])
  }
  const columns: { key: string; label: string; render: (value: unknown, row: Row) => React.ReactNode }[] =
    spec.fields.slice(0, 3).map(field => ({
      key: field.key,
      label: field.label,
      render: (_value, row) => displayField(field, row)
    }))
  columns.push({ key: 'name', label: 'Scheda', render: () => <ArrowRight size={16} aria-hidden="true" /> })
  const selectedTitle = selected ? displayField(spec.fields[0], selected) : ''
  const displayDiffersFromStored = !!selected && !!editableNameKey && !!draft && !creating && selectedTitle !== String(selected[editableNameKey] ?? '').trim()
  const canPrint = !!document?.can_print
  const documentMoney = (value: unknown, unit?: string) => value == null ? '—' : unit ? money(value, unit) : `${new Intl.NumberFormat('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value))} (valuta non indicata)`
  const documentNumber = (value: unknown) => value == null ? '—' : new Intl.NumberFormat('it-IT', { maximumFractionDigits: 6 }).format(Number(value))
  const groups = ['Catalogo', 'Amministrazione'].filter(group => visible.some(s => s.group === group))
  return <>
    {!selected && !draft && !confirm && <><Heading eyebrow="GESTIONE" title="Archivi" subtitle="Consulta catalogo, tariffe e documenti della sede." />
    <div className="archive-layout"><nav className="archive-menu" aria-label="Tipi di archivio">{groups.map(group => <div key={group}><h2>{group}</h2>{visible.filter(s => s.group === group).map(s => <button key={s.kind} aria-label={s.label} className={spec.kind === s.kind ? 'active' : ''} aria-current={spec.kind === s.kind ? 'page' : undefined} onClick={() => change(s.kind)}>{s.label}</button>)}</div>)}</nav>
      <section className="panel archive-panel"><div className="panel-toolbar"><div className="panel-title"><h2>{spec.label}</h2><p>{rows.length} {rows.length === 1 ? 'scheda' : 'schede'} · {centerNameFor(center, boot?.centers?.length ? boot.centers : financeBoot?.centers ?? [])}{hasMore ? ' · altri risultati disponibili nella ricerca dedicata' : ''}</p></div><div className="form-actions">{manager && creatableKinds.includes(kind) && <Button data-archive-create onClick={beginCreate}>Nuova scheda</Button>}<Button variant="secondary" onClick={() => void refresh(spec.kind, debouncedSearch)} disabled={loading}>Ricarica</Button></div></div>
        <div className="archive-filters">{archiveCenters.length > 1 && onCenterChange && <label className="inline-site-select"><span className="sr-only">Sede archivio</span><select aria-label="Sede archivio" value={center} onChange={e => onCenterChange(e.target.value)}>{sortCenters(archiveCenters).map(c => <option key={c.name} value={c.name}>{centerName(c)}</option>)}</select><ChevronDown size={15} aria-hidden="true" /></label>}<label className="search-inline"><Search size={17} /><input type="search" aria-label={`Cerca in ${spec.label.toLocaleLowerCase('it-IT')}`} placeholder={`Cerca in ${spec.label.toLocaleLowerCase('it-IT')}…`} value={search} onChange={e => setSearch(e.target.value)} /></label>{kind === 'Payment Entry' && <div className="archive-dates"><Field label="Dal"><DateInput value={paymentStart} onChange={setPaymentStart} calendarLabel="data iniziale pagamenti" /></Field><Field label="Al"><DateInput value={paymentEnd} onChange={setPaymentEnd} calendarLabel="data finale pagamenti" /></Field><Button variant="secondary" disabled={loading} onClick={() => void refresh(spec.kind, debouncedSearch)}>Aggiorna</Button></div>}</div>
        {(loading || pendingQuery) && <p className="panel-loading" role="status">Caricamento…</p>}{error && <p className="alert error" role="alert">{error}</p>}
        {!error && !loading && !pendingQuery && (filtered.length ? <DataTable rows={filtered} columns={columns} onRow={row => void open(row as ArchiveRecord)} /> : <Empty title={search.trim() ? "Nessuna scheda trovata" : "Nessuna scheda presente"} detail={search.trim() ? "Prova un nome o un numero di documento diverso." : kind === "Payment Entry" ? "Nessun pagamento nel periodo selezionato." : "Questo archivio è ancora vuoto per la sede selezionata."} />)}
        {!pendingQuery && hasMore && <div className="archive-more"><Button variant="secondary" onClick={() => void more()} disabled={loading}>Carica altri</Button></div>}
      </section></div></>}
    {notice && <div className="alert success archive-notice" role="status">{notice}<button onClick={() => setNotice('')} aria-label="Chiudi avviso">×</button></div>}
    {(selected || draft || confirm) && <section className="professional-detail-page archive-detail-page">{selected && <><header className="patient-page-header"><button type="button" className="patient-back" onClick={closeDetail}>← Torna agli archivi</button><h1 ref={detailHeading} tabIndex={-1}>{selectedTitle}</h1></header>
      <div className="detail-section"><h3>Dettaglio</h3>
        <dl className="property-list">{spec.fields.map(field => <div key={field.key}><dt>{field.label}</dt><dd>{document && ['grand_total', 'outstanding_amount', 'paid_amount', 'unallocated_amount'].includes(field.key) ? documentMoney(selected[field.key], field.key === 'outstanding_amount' || field.key === 'unallocated_amount' ? document.party_currency : field.key === 'paid_amount' ? document.paid_currency : document.currency) : displayField(field, selected)}</dd></div>)}</dl>
        {document && <section className="detail-section"><h3>Documento completo</h3><dl className="property-list"><div><dt>Numero documento</dt><dd>{document.name}</dd></div><div><dt>Soggetto</dt><dd>{document.party || "—"}</dd></div><div><dt>Sede</dt><dd>{centerNameFor(center, boot?.centers?.length ? boot.centers : financeBoot?.centers ?? [])}</dd></div>{document.status && <div><dt>Stato del documento</dt><dd>{financeFieldValue('status', document.status)}</dd></div>}{document.address && <div><dt>Indirizzo</dt><dd>{document.address}</dd></div>}{document.tax_id && <div><dt>Identificativo fiscale</dt><dd>{document.tax_id}</dd></div>}{document.company_address && <div><dt>Indirizzo azienda</dt><dd>{document.company_address}</dd></div>}{document.company_tax_id && <div><dt>Identificativo fiscale azienda</dt><dd>{document.company_tax_id}</dd></div>}{document.due_date && <div><dt>Scadenza</dt><dd>{displayDate(document.due_date)}</dd></div>}{document.mode_of_payment && <div><dt>Metodo</dt><dd>{paymentMethodLabel(document.mode_of_payment, boot?.payment_labels)}</dd></div>}{document.reference_no && <div><dt>Numero operazione</dt><dd>{document.reference_no.length > 32 ? <Disclosure summary="Mostra riferimento completo">{document.reference_no}</Disclosure> : document.reference_no}</dd></div>}{document.reference_date && <div><dt>Data riferimento</dt><dd>{displayDate(document.reference_date)}</dd></div>}{document.payment_type && <div><dt>Operazione</dt><dd>{financeFieldValue('payment_type', document.payment_type)}</dd></div>}{(['net_total', 'discount_amount', 'total_taxes_and_charges', 'grand_total', 'outstanding_amount', 'paid_amount', 'received_amount', 'unallocated_amount'] as const).map(key => document[key] != null && <div key={key}><dt>{({ net_total: 'Imponibile', discount_amount: 'Sconto', total_taxes_and_charges: 'Imposte e oneri', grand_total: 'Totale', outstanding_amount: 'Residuo', paid_amount: 'Importo pagato', received_amount: 'Importo ricevuto', unallocated_amount: 'Non attribuito' })[key]}</dt><dd>{documentMoney(document[key], key === 'paid_amount' ? document.paid_currency : key === 'received_amount' ? document.received_currency : key === 'unallocated_amount' || key === 'outstanding_amount' ? document.party_currency : document.currency)}</dd></div>)}</dl>{document.items && <><h3>Servizi e articoli</h3>{document.items.length ? document.items.map((item, i) => <div className="archive-display-context" key={i}><strong>{item.item_name || item.description}</strong>{item.description && item.description !== item.item_name && <p>{item.description}</p>}<p>Quantità: {documentNumber(item.qty)} {view({key:'stock_uom', label:'Unità'}, item.uom)} · Prezzo: {documentMoney(item.rate, document.currency)} · Importo: {documentMoney(item.amount, document.currency)}</p>{!!item.discount_percentage && <p>Sconto: {documentNumber(item.discount_percentage)}%</p>}{!!item.discount_amount && <p>Sconto per unità: {documentMoney(item.discount_amount, document.currency)}</p>}</div>) : <p>Nessuna riga presente.</p>}</>}{document.taxes?.map((tax, i) => <p key={i}>{tax.description || 'Imposta'}: {documentMoney(tax.tax_amount, document.currency)}</p>)}{document.references?.map((ref, i) => <p key={i}>Documento collegato: {ref.name} · {documentMoney(ref.allocated_amount, document.party_currency)}</p>)}{document.links?.map((link, i) => <p key={i}>Documento collegato: {link.name}</p>)}</section>}
        {kind === 'Payment Entry' && Array.isArray(selected.references) && <p>{selected.references.length} {selected.references.length === 1 ? 'documento collegato' : 'documenti collegati'}.</p>}
        {kind === 'Sales Invoice' && Number(selected.docstatus) === 2 && <p className="scope-note">Il residuo mostrato appartiene al documento annullato: non è un importo da incassare.</p>}
        {kind === 'Purchase Invoice' && Number(selected.docstatus) === 2 && <p className="scope-note">Il residuo mostrato appartiene al documento annullato: non è un importo da pagare.</p>}
        {['Sales Invoice', 'Purchase Invoice', 'Payment Entry'].includes(kind) && !canPrint && <p className="scope-note">{Number(selected.docstatus) === 2 ? 'Questo documento è annullato e non è disponibile per la stampa.' : Number(selected.docstatus) === 0 ? 'Questo documento è in bozza e non è disponibile per la stampa.' : 'Non hai il permesso di stampare questo documento.'}</p>}
        <div className="form-actions">{manager && !draft && editableKinds.includes(kind) && <Button data-archive-edit onClick={edit}>Modifica scheda</Button>}{['Sales Invoice', 'Purchase Invoice', 'Payment Entry'].includes(kind) && canPrint && <Button variant="secondary" onClick={() => void print()}><Printer size={16} /> Anteprima e stampa</Button>}</div>
      </div>
    </>}
    {draft && !confirm && <section className="detail-section archive-edit" aria-label={creating ? "Nuova scheda" : "Modifica scheda"}><h2 ref={editorHeading} tabIndex={-1}>{creating ? 'Nuova scheda' : 'Modifica scheda'} · {spec.label}</h2><form onSubmit={event => { event.preventDefault(); const issue = validate(); if (issue) setError(issue); else { setError(''); setConfirm(true) } }}><p>Indica il motivo prima di confermare le modifiche.</p>{displayDiffersFromStored && <p className="archive-display-context">Scheda selezionata: <strong>{selectedTitle}</strong>. Le modifiche riguardano solo questa scheda.</p>}{selected && <Disclosure summary="Identificativo della scheda"><p>{selected.name}</p></Disclosure>}<div className="form-grid">{formFields.map(field => {
      if (field.key === 'valid_from') {
        return <Field key={field.key} label={field.label} required={field.required}><DateInput value={String(draft[field.key] ?? '')} onChange={value => update(field.key, value)} required={field.required} /></Field>
      }
      if (field.key === 'item_code' || field.key === 'cc_service_item' || field.key === 'service_item') {
        return <SearchableSelect key={field.key} label={field.label} options={availableItems} value={String(draft[field.key] ?? '')} onChange={value => update(field.key, value)} required={field.required} empty="Nessun articolo disponibile" />
      }
      if (field.key === 'appointment_type' && kind === 'CC Center Service') {
        return <SearchableSelect key={field.key} label={field.label} options={availableTypes} value={String(draft[field.key] ?? '')} onChange={value => update(field.key, value)} required={field.required} empty="Nessun tipo seduta disponibile" />
      }
      if (field.kind === 'select') {
        return <Field key={field.key} label={field.label} required={field.required}><select value={String(draft[field.key] ?? '')} onChange={event => update(field.key, event.target.value)}>{field.values?.map(choice => <option key={choice.value} value={choice.value}>{choice.label}</option>)}</select></Field>
      }
      return <Field key={field.key} label={field.label} required={field.required}>{field.key === editableNameKey && selected && syntheticCode(selected[field.key]) && <span>Il nome registrato è un codice di prova. Inserisci il nome leggibile da salvare per questa scheda.</span>}<input type={field.kind ?? 'text'} required={field.required} min={field.kind === 'number' ? 0 : undefined} step={field.kind === 'number' ? 'any' : undefined} value={String(draft[field.key] ?? '')} onChange={event => update(field.key, event.target.value)} /></Field>
    })}</div><Field label="Motivo della modifica" required><input value={reason} maxLength={500} onChange={event => { setReason(event.target.value); key.current = requestKey() }} /></Field><FormError error={error} /><div className="form-actions"><Button type="button" variant="secondary" onClick={() => setDraft(null)}>Annulla</Button><Button type="submit">{creating ? 'Rivedi dati' : 'Rivedi modifica'}</Button></div></form></section>}
    {confirm && <section className="detail-section archive-review" aria-label="Conferma dati"><h2 ref={editorHeading} tabIndex={-1}>{creating ? `Conferma creazione · ${spec.label}` : `Conferma modifica · ${spec.label}`}</h2>
      <div className="review-diff-container">
        <p style={{ margin: '0 0 10px 0', fontSize: 13, color: '#475569' }}>
          {creating ? 'Verifica i dati della nuova scheda prima di salvare nel sistema:' : 'Verifica le variazioni apportate alla scheda prima di salvare:'}
        </p>
        <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: '10px 14px', marginBottom: 12, fontSize: 13 }}>
          <div><strong>Entità:</strong> {spec.label}</div>
          <div><strong>Sede:</strong> {centerNameFor(center, boot?.centers?.length ? boot.centers : financeBoot?.centers ?? [])}</div>
          {!creating && selected && <div><strong>Scheda:</strong> {selectedTitle}</div>}
          <div style={{ marginTop: 4 }}><strong>Motivo della modifica:</strong> {reason}</div>
        </div>
        <table className="review-diff-table">
          <thead>
            <tr>
              <th>Campo</th>
              {!creating && <th>Valore attuale</th>}
              <th>{creating ? 'Valore impostato' : 'Nuovo valore'}</th>
            </tr>
          </thead>
          <tbody>
            {formFields.filter(f => creating || String(draft?.[f.key] ?? '') !== String(selected?.[f.key] ?? '')).map(f => (
              <tr key={f.key}>
                <td><strong>{f.label}</strong></td>
                {!creating && <td>{syntheticCode(selected?.[f.key]) ? 'Dato di prova registrato' : displayField(f, selected)}</td>}
                <td style={{ color: !creating ? '#15803d' : undefined, fontWeight: 600 }}>{displayField(f, draft)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {kind === 'Item Price' && (
          <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 6, padding: '8px 12px', margin: '12px 0', fontSize: 12, color: '#1e40af' }}>
            La nuova tariffa vale per le future prenotazioni dalla data indicata. Le sedute già fissate mantengono il prezzo registrato al momento della prenotazione.
          </div>
        )}
        <div className="form-actions" style={{ marginTop: 16 }}>
          <Button variant="secondary" onClick={() => setConfirm(false)}>Continua a modificare</Button>
          <Button onClick={() => void save()} disabled={loading}>{loading ? 'Salvataggio…' : 'Conferma salvataggio'}</Button>
        </div>
      </div>
    </section>}
    </section>}
    {preview && <Modal className="document-preview-modal" title={`Anteprima · ${demoText(preview.name)}`} onClose={() => setPreview(null)}><p className="scope-note">Scorri lateralmente per vedere tutto il documento. Per escludere data e indirizzo del browser, disattiva intestazioni e piè di pagina nelle opzioni di stampa.</p><div className="document-preview-scroll" role="region" aria-label="Anteprima documento scorrevole" tabIndex={0}><iframe ref={frame} title={`Documento ${demoText(preview.name)}`} srcDoc={preview.html} sandbox="allow-same-origin allow-modals" referrerPolicy="no-referrer" className="document-preview" /></div><div className="form-actions"><Button variant="secondary" onClick={() => setPreview(null)}>Chiudi</Button><Button onClick={() => frame.current?.contentWindow?.print()}><Printer size={16} /> Stampa</Button></div></Modal>}
  </>
}
