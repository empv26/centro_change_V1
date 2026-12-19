import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { CalendarDays, UsersRound, Stethoscope, Clock3, ChartNoAxesCombined, WalletCards, BadgeEuro, Bell, Menu, LogOut, ChevronDown, PanelLeftClose, X, Settings2, History, BookOpen, MapPin, Archive } from 'lucide-react'
import { type Boot, type FinanceBoot, ops, finance, call } from './api'
import { ServiceSettings } from './service_settings'
import { Agenda, Patients, Professionals, ServiceCatalog, Availability, Reports, Access, Notifications } from './views'
import { FinanceView } from './finance_workspace'
import { CompensationPanel } from './compensation'
import { AuditLog } from './audit_log'
import { ReportDashboard } from './report_dashboard'
import { MasterArchive, syntheticArchive } from './master_archive'
import { ScopedArchive } from './scoped_archive'
import { configureDemoLabels } from './demo_labels'
import { centerName } from './display_names'
import './style.css'

export type View = 'Agenda' | 'Pazienti' | 'Professionisti' | 'Servizi' | 'Sedi' | 'Disponibilità' | 'Report' | 'Amministrazione' | 'I miei compensi' | 'Archivi' | 'Gestione accessi' | 'Registro modifiche' | 'Notifiche'
const icons: Record<View, React.ReactNode> = {
  Agenda: <CalendarDays />, Pazienti: <UsersRound />, Professionisti: <Stethoscope />, Servizi: <BookOpen />, Sedi:<MapPin />, Disponibilità: <Clock3 />, Report: <ChartNoAxesCombined />,
  Amministrazione: <WalletCards />, 'I miei compensi': <BadgeEuro />, Archivi: <Archive />, 'Gestione accessi': <Settings2 />, 'Registro modifiche': <History />, Notifiche: <Bell />
}
const allViews: View[] = ['Agenda', 'Pazienti', 'Professionisti', 'Servizi', 'Sedi', 'Disponibilità', 'Report', 'Amministrazione', 'I miei compensi', 'Archivi', 'Gestione accessi', 'Registro modifiche', 'Notifiche']
function fromHash(): View {
  try {
    const raw = decodeURIComponent(location.hash.slice(1))
    if (raw === 'Dashboard') return 'Report'
    if (raw === 'Finanza') return 'Amministrazione'
    return allViews.includes(raw as View) ? raw as View : 'Agenda'
  }
  catch { return 'Agenda' }
}

// React uses CC Manager as its existing UI capability label; the server remains authoritative.
const uiCapabilities = (boot: Boot): Boot => boot.is_manager && !boot.roles.includes('CC Manager') ? {...boot, roles:[...boot.roles, 'CC Manager']} : boot

function resolveActor(boot: Boot | null, financeBoot: FinanceBoot | null) {
  const actor = boot?.actor ?? financeBoot?.actor
  const fullName = actor?.full_name?.trim() || 'Centro Change'
  const roleLabel = actor?.role_label?.trim() || 'Area riservata'
  const email = actor?.user?.trim() || ''
  const parts = fullName.split(/\s+/).filter(Boolean)
  const initials = parts.length >= 2
    ? (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
    : fullName.slice(0, 2).toUpperCase() || 'CC'
  return { fullName, roleLabel, email, initials }
}

function App() {
  const [view, setView] = useState<View>(fromHash)
  const [boot, setBoot] = useState<Boot | null>(null)
  const [financeBoot, setFinanceBoot] = useState<FinanceBoot | null>(null)
  const [reportPatient, setReportPatient] = useState<string | undefined>(undefined)
  const [center, setCenter] = useState(() => new URLSearchParams(location.search).get('center') ?? '')
  const [agendaScope,setAgendaScope] = useState(()=>new URLSearchParams(location.search).get('center') || '*')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [mobileOpen, setMobileOpen] = useState(false)
  const [mobileViewport, setMobileViewport] = useState(() => (document.getElementById('root')?.clientWidth ?? window.innerWidth) <= 760)
  const [loading, setLoading] = useState(true)
  const [bootAttempt, setBootAttempt] = useState(0)
  const [retryBoot, setRetryBoot] = useState(false)
  const [loggingOut, setLoggingOut] = useState(false)
  const [userMenuOpen, setUserMenuOpen] = useState(false)
  const profile = useRef<HTMLDivElement>(null)
  const menuToggle = useRef<HTMLButtonElement>(null)
  const menuClose = useRef<HTMLButtonElement>(null)
  const sidebar = useRef<HTMLElement>(null)
  const hydratedCenter = useRef('')

  useEffect(() => {
    const element = document.getElementById('root')
    if (!element) return
    const resize = new ResizeObserver(([entry]) => {
      const compact = entry.contentRect.width <= 760
      setMobileViewport(compact)
      if (!compact) setMobileOpen(false)
    })
    resize.observe(element)
    return () => resize.disconnect()
  }, [])

  useEffect(() => {
    const fn = () => {
      const next = fromHash()
      if (location.hash !== '#' + encodeURIComponent(next) && next === 'Agenda')
        history.replaceState(null, '', location.pathname + location.search + '#Agenda')
      setView(next)
    }
    addEventListener('hashchange', fn)
    return () => removeEventListener('hashchange', fn)
  }, [])
  useEffect(() => {
    if (center && hydratedCenter.current === center) { hydratedCenter.current = ''; return }
    let live = true
    setLoading(true); setRetryBoot(false); setError('')
    Promise.allSettled([ops<Boot>('workspace.bootstrap', center ? { center } : {}), finance<FinanceBoot>('reporting.bootstrap', center ? { center } : {})]).then(([o, f]) => {
      if (!live) return
      if (o.status === 'fulfilled') setBoot(uiCapabilities(o.value))
      if (f.status === 'fulfilled') setFinanceBoot(f.value)
      if (!center) { const selected = o.status === 'fulfilled' ? o.value.center : f.status === 'fulfilled' ? f.value.center : ''; if (selected) { const url = new URL(location.href); url.searchParams.set('center', selected); history.replaceState(null, '', url); hydratedCenter.current = selected; setCenter(selected) } }
      const unavailable = [o, f].some(result => result.status === 'rejected' && result.reason?.message !== 'Accesso negato. Verifica i permessi.')
      if (unavailable) {
        setError('Caricamento incompleto. Riprova per aggiornare le aree disponibili.')
        setRetryBoot(true)
      } else if (o.status === 'rejected' && f.status === 'rejected') {
        setError('Nessuna area disponibile per questo account. Verifica assegnazione e ruolo.')
      }
      setLoading(false)
    })
    return () => { live = false }
  }, [center, bootAttempt])
  useEffect(() => {
    const onPopState = () => {
      const next = new URLSearchParams(location.search).get('center')
      if (next && next !== center) { hydratedCenter.current = ''; setLoading(true); setAgendaScope(next); setCenter(next) }
    }
    addEventListener('popstate', onPopState)
    return () => removeEventListener('popstate', onPopState)
  }, [center])
  useEffect(() => {
    if (!userMenuOpen) return
    const dismiss = (event: PointerEvent) => {
      if (!profile.current?.contains(event.target as Node)) setUserMenuOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
    }
  }, [userMenuOpen])
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 4500)
    return () => window.clearTimeout(timer)
  }, [notice])
  const roles = boot?.roles ?? []
  const available = allViews.filter(v => v === 'Report' ? !!boot || !!financeBoot : v === 'I miei compensi' ? roles.includes('CC Professional') : v === 'Amministrazione' ? !!financeBoot : v === 'Archivi' ? syntheticArchive ? (roles.includes('CC Manager') || !!financeBoot?.can_write) : (roles.includes('CC Manager') && !!boot) || !!financeBoot : v === 'Sedi' ? roles.includes('CC Manager') : v === 'Notifiche' ? roles.includes('CC Manager') || roles.includes('CC Professional') || roles.includes('CC Secretariat') : ['Gestione accessi', 'Registro modifiche'].includes(v) ? roles.includes('CC Manager') : !!boot)
  const isPureProfessional = roles.includes('CC Professional') && !roles.includes('CC Manager') && !roles.includes('CC Secretariat') && !financeBoot?.can_write
  const adminViews = isPureProfessional ? ['Amministrazione', 'Gestione accessi', 'Registro modifiche'] : ['Amministrazione', 'Archivi', 'Gestione accessi', 'Registro modifiche']
  const currentView = available.includes(view) ? view : !boot && financeBoot ? 'Amministrazione' : available[0]
  useEffect(() => {
    if (loading || !currentView) return
    const canonical = '#' + encodeURIComponent(currentView)
    if (location.hash !== canonical) history.replaceState(null, '', location.pathname + location.search + canonical)
    if (view !== currentView) setView(currentView)
  }, [loading, currentView, view])
  useEffect(() => {
    if (!mobileOpen) return
    menuClose.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || !sidebar.current) return
      const focusable = [...sidebar.current.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
      if (!focusable.length) return
      if (event.shiftKey && document.activeElement === focusable[0]) { event.preventDefault(); focusable.at(-1)?.focus() }
      if (!event.shiftKey && document.activeElement === focusable.at(-1)) { event.preventDefault(); focusable[0].focus() }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [mobileOpen])
  const centers = boot?.centers?.length ? boot.centers : financeBoot?.centers ?? []
  configureDemoLabels(boot, financeBoot)
  const switchView = (next: View) => {
    if (currentView === 'Agenda' && next !== 'Agenda' && agendaScope !== '*' && agendaScope !== center) changeCenter(agendaScope)
    setReportPatient(undefined)
    const url = new URL(location.href); url.searchParams.delete('patient'); url.searchParams.delete('tab'); url.searchParams.delete('practitioner'); url.searchParams.delete('archive'); url.searchParams.delete('archive_record'); url.searchParams.delete('archive_kind'); url.hash = encodeURIComponent(next); history.pushState(null, '', url); dispatchEvent(new HashChangeEvent('hashchange')); setView(next); setMobileOpen(false); setUserMenuOpen(false); setError(''); setNotice(''); if (mobileOpen) requestAnimationFrame(() => document.getElementById('main')?.focus())
  }
  const openPatientPayments = (patientId: string, site:string) => {
    if(site !== center) changeCenter(site)
    const url = new URL(location.href)
    url.searchParams.set('patient', patientId)
    url.searchParams.set('tab', 'Pagamenti')
    url.hash = 'Pazienti'
    history.pushState(null, '', url)
    dispatchEvent(new HashChangeEvent('hashchange'))
    setView('Pazienti')
  }
  const openDetailedReports = (patientId?: string) => {
    setReportPatient(patientId)
    const url = new URL(location.href)
    url.hash = 'Report'
    history.pushState(null, '', url)
    dispatchEvent(new HashChangeEvent('hashchange'))
    setView('Report')
  }
  const feedback = (message: string, fail = false) => { if (fail) { setNotice(''); setError(message) } else { setNotice(message); setError('') } }
  const refreshBoot = async () => { if (!center) return; const fresh = await ops<Boot>('workspace.bootstrap', { center }); setBoot(uiCapabilities(fresh)) }
  const changeCenter = (next: string) => { setAgendaScope(next); if (next === '*' || next === center) return; const url = new URL(location.href); url.searchParams.set('center', next); url.searchParams.delete('patient'); url.searchParams.delete('tab'); url.searchParams.delete('practitioner'); url.searchParams.delete('archive'); url.searchParams.delete('archive_record'); url.searchParams.delete('archive_kind'); history.replaceState(null, '', url); hydratedCenter.current = ''; setCenter(next) }
  const logout = async () => {
    setLoggingOut(true); setUserMenuOpen(false)
    try { await call('logout', {}, true); location.replace('/login?redirect-to=/premium') }
    catch { feedback('Uscita non riuscita. Riprova.', true); setLoggingOut(false) }
  }

  const actor = resolveActor(boot, financeBoot)
  const initialLoading = loading && !boot && !financeBoot
  const switchingCenter = loading && (!!boot || !!financeBoot)
  const breadcrumbGroup = currentView && adminViews.includes(currentView) ? 'Gestione' : 'Area operativa'

  return <div className="app-shell" data-compact={mobileViewport}>
    <a href="#main" className="skip-link" onClick={event => { event.preventDefault(); document.getElementById('main')?.focus() }}>Vai al contenuto</a>
    <aside ref={sidebar} onKeyDown={event => {
      if (!mobileOpen || event.key !== 'Escape') return
      event.preventDefault(); event.stopPropagation(); setMobileOpen(false)
      requestAnimationFrame(() => menuToggle.current?.focus())
    }} className={`sidebar ${mobileOpen ? 'sidebar-open' : ''}`} aria-label="Navigazione principale" inert={mobileViewport && !mobileOpen} aria-hidden={mobileViewport && !mobileOpen}>
      <div className="brand"><img src={import.meta.env.BASE_URL + 'logo.webp'} alt="Centro Change" width="36" height="35" /><div><strong>centro<span>change</span></strong><small>AREA OPERATIVA</small></div><button ref={menuClose} className="icon-button sidebar-close" aria-label="Chiudi menu" onClick={() => { setMobileOpen(false); requestAnimationFrame(() => menuToggle.current?.focus()) }}><PanelLeftClose /></button></div>
      <div className="sidebar-label">AREA OPERATIVA</div>
      <nav aria-label="Area operativa">{available.filter(v => !adminViews.includes(v)).map(v => <button key={v} className={`nav-item ${currentView === v ? 'active' : ''}`} aria-current={currentView === v ? 'page' : undefined} onClick={() => switchView(v)}>{icons[v]}<span>{v}</span>{currentView === v && <span aria-hidden="true" className="nav-dot" />}</button>)}</nav>
      {available.some(v => adminViews.includes(v)) && <><div className="sidebar-label section-gap">GESTIONE</div><nav aria-label="Amministrazione">{available.filter(v => adminViews.includes(v)).map(v => <button key={v} className={`nav-item ${currentView === v ? 'active' : ''}`} aria-current={currentView === v ? 'page' : undefined} onClick={() => switchView(v)}>{icons[v]}<span>{v}</span>{currentView === v && <span aria-hidden="true" className="nav-dot" />}</button>)}</nav></>}
      <div className="sidebar-foot"><span className="sidebar-avatar" aria-hidden="true">{actor.initials}</span><div><strong title={actor.fullName}>{actor.fullName}</strong><small>{actor.roleLabel}</small></div><button className="icon-button" title="Esci" aria-label="Esci" disabled={loggingOut} onClick={() => void logout()}><LogOut /></button></div>
    </aside>
    {mobileOpen && <button className="scrim" aria-label="Chiudi menu" onClick={() => { setMobileOpen(false); requestAnimationFrame(() => menuToggle.current?.focus()) }} />}
    <div className="workspace" inert={mobileViewport && mobileOpen}>
      <header className="topbar"><button ref={menuToggle} className="icon-button menu-toggle" aria-label="Apri menu" aria-expanded={mobileOpen} onClick={() => setMobileOpen(true)}><Menu /></button><div className="breadcrumbs"><span>{breadcrumbGroup}</span><span className="breadcrumb-slash">/</span><strong>{currentView}</strong></div><div className="top-actions">{switchingCenter && <span className="center-switching-pill" role="status">Aggiornamento sede…</span>}{['Amministrazione', 'Sedi', 'Registro modifiche'].includes(currentView || '') ? null : centers.length === 1 ? <div className="center-selector center-context" aria-label={`Sede operativa: ${centerName(centers[0])}`}><span className="center-badge">{centerName(centers[0])}</span></div> : centers.length > 1 ? <label className="center-selector"><span className="sr-only">{currentView==='Agenda'?'Sede agenda':'Centro'}</span><select value={currentView==='Agenda'?agendaScope:center} onChange={e => currentView === 'Agenda' ? setAgendaScope(e.target.value) : changeCenter(e.target.value)}>{currentView==='Agenda' && <option value="*">Tutte le sedi</option>}{centers.map(c => <option key={c.name} value={c.name}>{centerName(c)}</option>)}</select><ChevronDown /></label> : null}<div className="user-menu" ref={profile} onKeyDown={event => {
        if (!userMenuOpen || event.key !== 'Escape') return
        event.preventDefault(); event.stopPropagation(); setUserMenuOpen(false)
        profile.current?.querySelector('button')?.focus()
      }} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setUserMenuOpen(false) }}><button type="button" className="top-avatar" aria-label="Menu utente" title={actor.fullName} aria-expanded={userMenuOpen} onClick={() => setUserMenuOpen(open => !open)}>{actor.initials}</button>{userMenuOpen && <div className="user-menu-panel"><strong>{actor.fullName}</strong><span className="user-menu-role">{actor.roleLabel}</span>{actor.email && <span className="user-menu-email">{actor.email}</span>}<button type="button" disabled={loggingOut} onClick={() => void logout()}><LogOut /> Esci</button></div>}</div></div></header>
      <main id="main" className="content" tabIndex={-1}>
        {initialLoading && <div className="loading-state" role="status"><span className="sr-only">Caricamento in corso…</span><div className="skeleton heading-skeleton" /><div className="skeleton wide-skeleton" /><div className="skeleton panel-skeleton" /></div>}
        {error && retryBoot && <div className="alert error" role="alert"><span>{error}</span><button className="retry-load" onClick={() => setBootAttempt(value => value + 1)}>Riprova</button><button onClick={() => setError('')} aria-label="Chiudi errore"><X /></button></div>}
        {!initialLoading && currentView === 'Agenda' && boot && <Agenda key={center} boot={boot} center={center} agendaCenter={centers.length>1 ? agendaScope : center} feedback={feedback} refreshBoot={refreshBoot} financeBoot={financeBoot} onOpenPatientPayments={openPatientPayments} />}
        {!initialLoading && currentView === 'Pazienti' && boot && <Patients key={center} boot={boot} center={center} feedback={feedback} refreshBoot={refreshBoot} financeBoot={financeBoot} onOpenReport={openDetailedReports} />}
        {!initialLoading && currentView === 'Professionisti' && boot && <Professionals key={center} boot={boot} center={center} financeBoot={financeBoot} feedback={feedback} />}
        {!initialLoading && currentView === 'Servizi' && boot && <ServiceCatalog boot={boot} center={center} feedback={feedback} refreshBoot={refreshBoot} />}
        {!initialLoading && currentView === 'Sedi' && boot && <ServiceSettings sites center={center} feedback={feedback} onSaved={refreshBoot} />}
        {!initialLoading && currentView === 'Disponibilità' && boot && <Availability boot={boot} center={center} feedback={feedback} />}
        {!initialLoading && currentView === 'Report' && boot && <Reports boot={boot} center={center} feedback={feedback} financeBoot={financeBoot} initialPatient={reportPatient} />}
        {!initialLoading && currentView === 'Report' && !boot && financeBoot && <ReportDashboard financeOnly boot={{center, centers: financeBoot.centers, patients: [], practitioners: [], services: [], packages: [], payment_methods: [], roles: []}} financeBoot={financeBoot} center={center} feedback={feedback} />}
        {!initialLoading && currentView === 'I miei compensi' && boot && <CompensationPanel key={center} center={center} readOnlyPersonal feedback={feedback} />}
        {!initialLoading && currentView === 'Amministrazione' && financeBoot && <FinanceView key={center} boot={financeBoot} operations={boot} center={center} feedback={feedback} />}
        {!initialLoading && currentView === 'Archivi' && (boot || financeBoot) && (syntheticArchive ? boot && <MasterArchive boot={boot} financeBoot={financeBoot} center={center} /> : <ScopedArchive boot={boot} financeBoot={financeBoot} center={center} />)}
        {!initialLoading && currentView === 'Gestione accessi' && boot && <Access boot={boot} center={center} feedback={feedback} />}
        {!initialLoading && currentView === 'Registro modifiche' && boot && <AuditLog feedback={feedback} />}
        {!initialLoading && currentView === 'Notifiche' && boot && <Notifications boot={boot} center={center} feedback={feedback} />}
      </main>
            <footer className="app-footer">Centro Change · Area riservata</footer>
      {((error && !retryBoot) || notice) && <div className="toast-stack" aria-live="polite">
        {error && !retryBoot && <div className="toast-item error" role="alert"><span>{error}</span><button type="button" onClick={() => setError('')} aria-label="Chiudi errore"><X size={16} /></button></div>}
        {notice && <div className="toast-item success" role="status"><span>{notice}</span><button type="button" onClick={() => setNotice('')} aria-label="Chiudi avviso"><X size={16} /></button></div>}
      </div>}
    </div>
  </div>
}

const root = document.getElementById('root')!
createRoot(root).render(<React.StrictMode><App /></React.StrictMode>)
