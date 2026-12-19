import { expect, test, type Locator, type Page } from '@playwright/test'
import { type Appointment, computeCancellationNotice, parseRomeAppointmentUtcMs } from '../src/api'
import { configureDemoLabels, demoPatient, demoText, syntheticCode } from '../src/demo_labels'
import { auditActorName, economyName, practitionerNameFor, paymentMethodLabel } from '../src/display_names'
import { availableUnitLabel, sessionCountLabel } from '../src/patient_packages'
import { parseItalianDate } from '../src/ui'
import { invoiceMoney } from '../src/invoice_register'

test('registri mensili · la valuta indicata sul documento resta leggibile',()=>{
  expect(invoiceMoney(44,'USD')).not.toContain('€')
  expect(invoiceMoney(44,'EUR')).toContain('€')
  expect(invoiceMoney(44,'?')).toBe('Da verificare')
  expect(invoiceMoney(null,'EUR')).toBe('—')
})

async function chooseCombo(scope: Page | Locator, label: string | RegExp, value: string) {
  const field = scope.getByRole('combobox', { name: label })
  await field.click()
  await field.locator('..').locator('..').locator(`[role="option"][data-value="${value}"]`).click()
  await expect(field).not.toHaveAttribute('aria-expanded', 'true')
}

test('AUDIT-04 UX-04-04: quantità 0/1/2 leggibili nelle due select', () => {
  expect([0, 1, 2].map(sessionCountLabel)).toEqual(['0 sedute', '1 seduta', '2 sedute'])
  expect([0, 1, 2].map(availableUnitLabel)).toEqual(['0 unità disponibili', '1 unità disponibile', '2 unità disponibili'])
})

test('AUDIT-04 UX: pacchetto mostra il nome professionista senza codice fixture', () => {
  const id = 'CC-HTTP-AbCd123456 a'
  expect(practitionerNameFor(id, [{ name: id, practitioner_name: id }])).toBe('Professionista di prova A')
  expect(practitionerNameFor('PR-001', [{ name: 'PR-001', practitioner_name: 'Dott.ssa Rossi' }])).toBe('Dott.ssa Rossi')
})

test('AUDIT-05: identità sintetica resta leggibile dopo modifica autorizzata del cognome', () => {
  const id = 'CC-HTTP-a5f3ce4696 a Professionista'
  expect(syntheticCode(id)).toBe(true)
  expect(practitionerNameFor('PR-TEST', [{ name: 'PR-TEST', practitioner_name: id }])).toBe('Professionista di prova A')
})

test('AUDIT-03: historical state and owned synthetic audit actor stay readable', () => {
  expect(economyName('Pending')).toBe('Da definire')
  expect(auditActorName('cc-http-1234567890-m@example.invalid')).toBe('Manager di prova')
  expect(auditActorName('maria.rossi@example.invalid')).toBe('maria.rossi@example.invalid')
})

test('AUDIT-03: vista giorno usa la stessa etichetta servizio della settimana', async ({ page }) => {
  const service = 'CC-HTTP-AbCd123456 SESSION'
  await mockApi(page, [], true, {}, {}, [{ ...appointment, cc_service_label: service }])
  await page.goto('./#Agenda')
  await page.getByRole('button', { name: 'Giorno', exact: true }).click()
  await expect(page.locator('.rbc-event')).toContainText('Servizio di prova')
  await expect(page.locator('.rbc-event')).not.toContainText(service)
})

test('AUDIT-03: una seduta futura non offre chiusura anticipata', async ({ page }) => {
  const future = new Date(`${today}T12:00:00Z`)
  future.setUTCDate(future.getUTCDate() + 7)
  await mockApi(page, [], true, {}, {}, [{ ...appointment, appointment_date: future.toISOString().slice(0, 10) }])
  await page.goto('./#Agenda')
  await page.getByRole('button', { name: 'Periodo successivo' }).click()
  await page.locator('.week-event').first().click()
  const drawer = page.getByRole('dialog')
  await expect(drawer.getByRole('button', { name: 'Sposta', exact: true })).toBeVisible()
  await expect(drawer.getByRole('button', { name: 'Chiudi seduta' })).toHaveCount(0)
})

for (const role of ['CC Manager','CC Professional']) {
  test('215: debito ordinario permette lo spostamento autorizzato per '+role, async ({page})=>{
    const future = new Date(today+'T12:00:00Z')
    future.setUTCDate(future.getUTCDate()+7)
    const writes:{method:string;body:Record<string,unknown>;headers:Record<string,string>}[]=[]
    await mockApi(page,writes,role==='CC Manager',{},{roles:[role]},
      [{...appointment,appointment_date:future.toISOString().slice(0,10)}])
    const sensitiveRequests:string[]=[]
    page.on('request',req=>{
      if(/payments?_override|payment_blockers/.test(req.url()))sensitiveRequests.push(req.url())
    })
    await page.goto('./#Agenda')
    await page.getByRole('button',{name:'Periodo successivo'}).click()
    await page.locator('.week-event').first().click()
    const detail=page.getByRole('dialog',{name:'Paziente Sintetico'})
    await detail.getByRole('button',{name:'Sposta',exact:true}).click()
    await detail.getByRole('textbox',{name:/Motivo/}).fill('Cambio orario sintetico')
    await detail.getByRole('button',{name:'Conferma',exact:true}).click()
    await expect.poll(()=>writes.some(w=>w.method.endsWith('booking.reschedule'))).toBeTruthy()
    expect(writes.find(w=>w.method.endsWith('booking.reschedule'))?.headers['x-frappe-csrf-token']).toBe('synthetic-test-token')
    expect(sensitiveRequests).toEqual([])
    await expect(page.getByRole('dialog',{name:'Verifica pagamenti prima dello spostamento'})).toHaveCount(0)
  })
}

test('AUDIT-03: owned synthetic Agenda records show readable labels without changing canonical IDs', () => {
  configureDemoLabels(null, null)
  const tag = 'CC-HTTP-AbCd123456'
  expect(demoPatient(`${tag} OWN`, `${tag} OWN`)).toMatch(/^Anagrafica da completare · scheda [A-Z0-9]+$/)
  expect(demoPatient(`${tag} CROSS`, `${tag} CROSS`)).not.toBe(demoPatient(`${tag} OWN`, `${tag} OWN`))
  expect(demoPatient('CC-MVP-POS-1', 'CC-MVP-POS-1', 'Giulia', 'Neri')).toBe('Giulia Neri')
  expect(demoPatient('CC-MVP-POS-1', 'CC-MVP-POS-1')).not.toContain('CC-MVP')
  expect(demoPatient('CC-MVP-POS-1', 'CC-MVP-POS-1', 'Giulia', '')).toMatch(/^Anagrafica da completare · scheda/)
  expect(demoPatient('CC-MVP-POS-2', 'CC-MVP-POS-2', 'Giulia', '')).not.toBe(demoPatient('CC-MVP-POS-1', 'CC-MVP-POS-1', 'Giulia', ''))
  expect(demoText(`${tag} Session`)).toBe('Servizio di prova')
  expect(demoText(`${tag} PACKAGE`)).toBe('Pacchetto di prova')
  expect(demoText('Servizio reale')).toBe('Servizio reale')
})

test('AUDIT-04 UX: Agenda usa il nome API anche oltre i 500 Patient del bootstrap', async ({ page }) => {
  const row = { ...appointment, patient: 'CC-MVP-POS-501', patient_name: 'CC-MVP-POS-501', patient_first_name: 'Elena', patient_last_name: 'Rossi' }
  await mockApi(page, [], true, {}, { patients: [] }, [row])
  await page.goto('./#Agenda')
  await expect(page.locator('.week-event').first()).toContainText('Elena Rossi')
  await expect(page.locator('.week-event').first()).not.toContainText(row.patient)
})

test('AUDIT-04 UX: nome Marley reale in Agenda e Pazienti, drawer senza duplicati, ricerca contestuale', async ({ page }, info) => {
  const patient = { name: 'CC-MVP-POS-TEST-1', patient_name: 'CC-MVP-POS-TEST-1', first_name: 'Giulia', last_name: 'Neri' }
  const row = { ...appointment, patient: patient.name, patient_name: patient.patient_name, patient_first_name: patient.first_name, patient_last_name: patient.last_name }
  await mockApi(page, [], true, {}, { patients: [patient] }, [row])
  await page.route('**/api/method/centrochange_core.operations.workspace.patient_search*', route =>
    route.fulfill({ contentType: 'application/json', body: JSON.stringify({ message: { patients: [patient], truncated: false } }) }))
  await page.route('**/api/method/centrochange_core.operations.profiles.patient_detail*', route =>
    route.fulfill({ contentType: 'application/json', body: JSON.stringify({ message: { ...patient, email: '', modified: '2026-10-23 12:00:00', active_assignment: true } }) }))
  await page.goto('./#Agenda')
  await expect(page.locator('.week-event').first()).toContainText('Giulia Neri')
  await expect(page.getByRole('combobox', { name: 'Ricerca globale pazienti' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Apri ricerca pazienti' })).toHaveCount(0)
  await page.screenshot({ path: info.outputPath(`audit-04-ux-agenda-${info.project.name}.png`), fullPage: true })
  await openSection(page, 'Pazienti')
  await page.getByRole('textbox', { name: 'Cerca pazienti' }).fill('Giulia')
  await expect(page.locator('tbody')).toContainText('Giulia Neri')
  await expect(page.locator('tbody')).not.toContainText(patient.name)
  await page.screenshot({ path: info.outputPath(`audit-04-ux-list-${info.project.name}.png`), fullPage: true })
  await page.locator('tbody tr').first().click()
  const drawer = page.locator('.patient-detail-page')
  await expect(drawer.getByRole('heading', { name: 'Giulia Neri' })).toHaveCount(1)
  await expect(drawer.getByRole('heading', { name: 'Anagrafica' })).toBeVisible()
  await expect(drawer.getByText(patient.name)).toHaveCount(0)
  await page.screenshot({ path: info.outputPath(`audit-04-ux-patient-${info.project.name}.png`), fullPage: true })
  await page.reload()
  await expect(page.locator('.patient-detail-page')).toContainText('Giulia Neri')
})

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
const todayItalian = `${today.slice(8, 10)}/${today.slice(5, 7)}/${today.slice(0, 4)}`
const boot = { center: 'CENTRO-A', centers: [{ name: 'CENTRO-A', branch: 'Centro A' }], patients: [{ name: 'PAT-001', patient_name: 'Paziente Sintetico' }], practitioners: [{ name: 'PR-001', practitioner_name: 'Dott.ssa Rossi' }], services: [{ name: 'SERV-001', cc_service_label: 'Prima visita', cc_service_item: 'ITEM-001', cc_price_snapshot: 80, cc_currency_snapshot: 'EUR', duration: 60 }], packages: [], payment_methods: ['Contanti'], roles: ['CC Manager', 'CC Secretariat'] }
const financeBoot = { center: 'CENTRO-A', expense_categories:[{name:'EXP-001',label:'Materiali di consumo',active:true,modified:'2026-01-15'}], centers: boot.centers, can_write: true, is_manager: true, customers: [], suppliers: [], accounts: [{ name: 'EXP-001', root_type: 'Expense', is_group: 0, disabled: 0 }, { name: 'TAX-001', account_type: 'Tax', is_group: 0, disabled: 0 }], practitioners: boot.practitioners, items: [{ name: 'ITEM-001', item_name: 'Prima visita', is_purchase_item: 1, disabled: 0, is_stock_item: 0 }], assignees: [], simulation_only: true, fiscal_verified: false }
const appointment = { name: 'APP-001', patient: 'PAT-001', patient_name: 'Paziente Sintetico', practitioner: 'PR-001', practitioner_name: 'Dott.ssa Rossi', cc_center: 'CENTRO-A', appointment_date: today, appointment_time: '09:00:00', duration: 60, status: 'Open', cc_closure_state: 'Pending', cc_economic_state: 'Due', cc_paid: 0, cc_performed: 0, cc_service_label: 'Prima visita', cc_price_snapshot: 80, cc_currency_snapshot: 'EUR' }

test('Nuovo paziente usa il servizio controllato e apre la scheda', async ({ page }) => {
  await mockApi(page)
  await page.route('**/api/method/centrochange_core.operations.profiles.patient_creation_options*', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ message: { genders: ['Female'] } }) }))
  let payload: Record<string, unknown> | undefined
  await page.route('**/api/method/centrochange_core.operations.workspace.create_patient', route => {
    payload = route.request().postDataJSON()
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ message: { name: 'PAT-001', replay: false } }) })
  })
  await page.goto('./#Pazienti')
  await page.getByRole('button', { name: 'Nuovo paziente' }).click()
  const form = page.getByRole('dialog', { name: 'Nuovo paziente' })
  await form.getByLabel(/^Nome/).fill('SYNTHETIC Test')
  await form.getByLabel('Cognome').fill('Prova')
  await form.getByLabel('Sesso anagrafico').selectOption('Female')
  await form.getByLabel('Identificativo sintetico').fill('SYNTHETIC-TEST-001')
  await form.getByLabel('Email').fill('test@example.invalid')
  await form.getByLabel('Telefono').fill('000123')
  await form.getByLabel('Cellulare').fill('000456')
  await form.getByLabel('Sistema Tessera Sanitaria — trasmissione spese').selectOption('Opposed')
  await form.getByLabel('Motivo').fill('Prova sintetica')
  await form.getByRole('button', { name: 'Crea paziente' }).click()
  await expect(page.locator('.patient-detail-page')).toBeVisible()
  expect(payload).toMatchObject({ center: 'CENTRO-A', first_name: 'SYNTHETIC Test', uid: 'SYNTHETIC-TEST-001', phone: '000123', mobile: '000456', practitioner: null, ts_preference: 'Opposed' })
})


test('Nuovo paziente operativo usa l’identificativo del centro', async ({ page }, testInfo) => {
  await mockApi(page)
  await page.route('**/api/method/centrochange_core.operations.profiles.patient_creation_options*', route =>
    route.fulfill({ json: { message: { genders: ['Female'], operational_intake: true } } }))
  let saved: Record<string, unknown> | undefined
  await page.route('**/api/method/centrochange_core.operations.workspace.create_patient', route => {
    saved = route.request().postDataJSON()
    return route.fulfill({ json: { message: { name: 'PAT-001', replay: false } } })
  })
  await page.goto('./#Pazienti')
  await page.getByRole('button', { name: 'Nuovo paziente' }).click()
  const form = page.getByRole('dialog', { name: 'Nuovo paziente' })
  await form.getByLabel(/^Nome/).fill('Prova')
  await form.getByLabel('Sesso anagrafico').selectOption('Female')
  await form.getByLabel('Identificativo paziente').fill('TEST-001')
  await expect(form.getByText(/sintetico/i)).toHaveCount(0)
  await expect(form.getByLabel('Email')).toBeVisible()
  expect(await form.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await page.screenshot({path: testInfo.outputPath('intake.png')})
  await form.getByLabel('Motivo').fill('Prova inserimento')
  await form.getByRole('button', { name: 'Crea paziente' }).click()
  await expect(page.locator('.patient-detail-page')).toBeVisible()
  expect(saved).toMatchObject({uid: 'TEST-001', email: '', payer_mode: 'self'})
})


test('Fiscal payer flow: default is the patient; existing Customer is reused by its scoped ID', async ({page}) => {
  await mockApi(page)
  await page.route('**/api/method/centrochange_core.operations.profiles.patient_creation_options*', route =>
    route.fulfill({contentType:'application/json',body:JSON.stringify({message:{genders:['Female']}})}))
  await page.route('**/api/method/centrochange_core.operations.profiles.fiscal_payers*', route =>
    route.fulfill({contentType:'application/json',body:JSON.stringify({message:[
      {name:'CUS-FAMILY',label:'Maria Bianchi',tax_hint:'••••1234'},
      {name:'CUS-OTHER',label:'Maria Bianchi',tax_hint:'••••7890'}
    ]})}))
  const writes: Record<string,unknown>[] = []
  await page.route('**/api/method/centrochange_core.operations.workspace.create_patient', route => {
    writes.push(route.request().postDataJSON())
    return route.fulfill({contentType:'application/json',body:JSON.stringify({message:{name:'PAT-001',replay:false}})})
  })
  await page.goto('./#Pazienti')
  await page.getByRole('button',{name:'Nuovo paziente'}).click()
  const form=page.getByRole('dialog',{name:'Nuovo paziente'})
  await expect(form.getByRole('radio',{name:'Il paziente stesso'})).toBeChecked()
  await form.getByRole('radio',{name:"Un'altra persona già registrata"}).check()
  await expect(form.getByLabel('Seleziona intestatario fiscale')).toBeVisible()
  await expect(form.getByLabel('Seleziona intestatario fiscale').locator('option')).toHaveCount(3)
  await form.getByLabel('Seleziona intestatario fiscale').selectOption('CUS-FAMILY')
  await form.getByRole('textbox', { name: 'Nome *', exact: true }).fill('SYNTHETIC Elena')
  await form.getByRole('textbox', { name: 'Cognome', exact: true }).fill('Bianchi')
  await form.getByLabel('Sesso anagrafico').selectOption('Female')
  await form.getByLabel('Identificativo sintetico').fill('SYNTHETIC-FAMILY-001')
  await form.getByLabel('Motivo').fill('Creazione sintetica con intestatario condiviso')
  await form.getByRole('button',{name:'Crea paziente'}).click()
  await expect.poll(()=>writes.length).toBe(1)
  expect(writes[0]).toMatchObject({payer_mode:'existing',payer_customer:'CUS-FAMILY'})
  expect(writes[0]).not.toHaveProperty('payer_tax_id')
})

test('Fiscal payer flow: new payer collected inline and no second patient form opens', async ({page}) => {
  await mockApi(page)
  await page.route('**/api/method/centrochange_core.operations.profiles.patient_creation_options*', route =>
    route.fulfill({contentType:'application/json',body:JSON.stringify({message:{genders:['Female']}})}))
  let payload: Record<string, unknown>|undefined
  await page.route('**/api/method/centrochange_core.operations.workspace.create_patient', route => {
    payload=route.request().postDataJSON()
    return route.fulfill({contentType:'application/json',body:JSON.stringify({message:{name:'PAT-001'}})})
  })
  await page.goto('./#Pazienti')
  await page.getByRole('button',{name:'Nuovo paziente'}).click()
  const form=page.getByRole('dialog',{name:'Nuovo paziente'})
  await form.getByRole('radio',{name:'Una nuova persona'}).check()
  await form.getByRole('textbox', { name: 'Nome intestatario *', exact: true }).fill('Maria')
  await form.getByRole('textbox', { name: 'Cognome intestatario *', exact: true }).fill('Verdi')
  await form.getByRole('textbox', { name: 'Identificativo fiscale intestatario *', exact: true }).fill('SYNTHETIC-CF-001')
  await form.getByRole('textbox', { name: 'Nome *', exact: true }).fill('SYNTHETIC Anna')
  await form.getByRole('textbox', { name: 'Cognome', exact: true }).fill('Verdi')
  await form.getByLabel('Sesso anagrafico').selectOption('Female')
  await form.getByLabel('Identificativo sintetico').fill('SYNTHETIC-ANNA-001')
  await form.getByLabel('Motivo').fill('Creazione sintetica con nuovo intestatario')
  await form.getByRole('button',{name:'Crea paziente'}).click()
  await expect.poll(()=>payload!==undefined).toBe(true)
  expect(payload).toMatchObject({payer_mode:'new',payer_first_name:'Maria',
    payer_last_name:'Verdi',payer_tax_id:'SYNTHETIC-CF-001'})
})

test('Fiscal payer flow: manager sees linked payer name on Patient detail', async ({page}) => {
  await mockApi(page)
  await page.route('**/api/method/centrochange_core.operations.profiles.patient_detail*', route =>
    route.fulfill({contentType:'application/json',body:JSON.stringify({message:{
      name:'PAT-001',patient_name:'Paziente Sintetico',first_name:'Paziente',last_name:'Sintetico',
      modified:'2026-11-07 10:00:00',active_assignment:true,
      fiscal_customer:'CUS-FAMILY',fiscal_customer_label:'Maria Bianchi',fiscal_payer_external:true
    }})}))
  await page.route('**/api/method/centrochange_core.operations.profiles.fiscal_payers*', route =>
    route.fulfill({contentType:'application/json',body:JSON.stringify({message:[
      {name:'CUS-FAMILY',label:'Maria Bianchi',tax_hint:'••••1234'}
    ]})}))
  await page.goto('./#Pazienti')
  await page.locator('tbody tr').first().click()
  await expect(page.locator('.patient-detail-page')).toContainText('Intestatario fiscale')
  await expect(page.locator('.patient-detail-page')).toContainText('Maria Bianchi')
  await page.getByRole('button',{name:'Modifica intestatario fiscale'}).click()
  const modal=page.getByRole('dialog',{name:'Intestatario fiscale'})
  await expect(modal.getByRole('radio',{name:"Un'altra persona già registrata"})).toBeChecked()
  await expect(modal).toContainText('dopo il solo primo colloquio gratuito')
  await expect(modal.getByRole('button',{name:'Salva intestatario'})).toBeDisabled()
  await modal.getByRole('radio',{name:'Il paziente stesso'}).check()
  await modal.getByLabel('Motivo della modifica').fill('Richiesta dopo il colloquio')
  await page.route('**/api/method/centrochange_core.operations.profiles.patient_fiscal_payer_save', route => {
    const data=route.request().postDataJSON()
    expect(data.payer_mode).toBe('self')
    expect(data.reason).toBe('Richiesta dopo il colloquio')
    return route.fulfill({json:{message:{replay:false}}})
  })
  await modal.getByRole('button',{name:'Salva intestatario'}).click()
  await expect(modal).toBeHidden()
})

test('Presentation intake: readable patient identity and automatic internal UID', async ({page}) => {
  await mockApi(page)
  await page.route('**/api/method/centrochange_core.operations.profiles.patient_creation_options*', route =>
    route.fulfill({contentType:'application/json',body:JSON.stringify({message:{
      genders:['Female'],presentation_intake:true
    }})}))
  let created: Record<string, unknown>|undefined
  await page.route('**/api/method/centrochange_core.operations.workspace.create_patient', route => {
    created=route.request().postDataJSON()
    return route.fulfill({contentType:'application/json',body:JSON.stringify({message:{name:'PAT-PRESENT-1'}})})
  })
  await page.goto('./#Pazienti')
  await page.getByRole('button',{name:'Nuovo paziente'}).click()
  const form=page.getByRole('dialog',{name:'Nuovo paziente'})
  await expect(form.getByText('Ambiente sintetico:')).toHaveCount(0)
  await expect(form.getByLabel('Identificativo sintetico')).toHaveCount(0)
  await expect(form.getByLabel('Email',{exact:true})).toHaveCount(0)
  await expect(form.getByLabel('Telefono',{exact:true})).toHaveCount(0)
  await form.getByRole('textbox',{name:'Nome *',exact:true}).fill('Martina')
  await form.getByRole('textbox',{name:'Cognome',exact:true}).fill('Verdi')
  await form.getByLabel('Sesso anagrafico').selectOption('Female')
  await form.getByLabel('Motivo').fill('Inserimento anagrafico autorizzato')
  await form.getByRole('button',{name:'Crea paziente'}).click()
  await expect.poll(()=>created!==undefined).toBe(true)
  expect(created).toMatchObject({first_name:'Martina',last_name:'Verdi',uid:'',
    email:'',mobile:'',phone:'',payer_mode:'self'})
})

test('AUDIT-04 scheda paziente: profilo autorizzato, note e storico', async ({ page }, info) => {
  const writes: { method: string; body: Record<string, unknown>; headers: Record<string, string> }[] = []
  await mockApi(page, writes)
  await page.route('**/api/method/centrochange_core.operations.profiles.patient_detail*', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ message: { name: 'PAT-001', patient_name: 'Paziente Sintetico', first_name: 'Paziente', last_name: 'Sintetico', email: 'paziente@example.invalid', modified: '2026-10-23 12:00:00' } }) }))
  await page.goto('./#Pazienti')
  await page.locator('tbody tr').first().click()
  const drawer = page.locator('.patient-detail-page')
  await expect(drawer.getByText('paziente@example.invalid')).toBeVisible()
  await expect(drawer.locator('.patient-page-tabs button')).toHaveText(['Riepilogo', 'Assegnazioni', 'Pagamenti'])
  await drawer.getByRole('button', { name: 'Riepilogo', exact: true }).click()
  await expect(drawer.getByText(todayItalian, { exact: false }).first()).toBeVisible()
  await drawer.getByRole('button', { name: 'Riepilogo', exact: true }).click()
  await page.screenshot({ path: info.outputPath(`patients-detail-${info.project.name}.png`), fullPage: true })
  await drawer.getByRole('button', { name: 'Modifica scheda' }).click()
  const edit = page.getByRole('dialog', { name: 'Modifica paziente' })
  await edit.getByRole('textbox', { name: /^Nome \*/ }).fill('Persona')
  await edit.getByLabel('Preferenza per il Sistema Tessera Sanitaria').selectOption('Opposed')
  await edit.getByRole('textbox', { name: 'Cellulare' }).fill('12345')
  await edit.getByRole('textbox', { name: 'Telefono' }).fill('67890')
  await edit.getByRole('textbox', { name: 'Motivo' }).fill('Correzione sintetica')
  await edit.getByRole('button', { name: 'Salva' }).click()
  await expect.poll(() => writes.some(write => write.method.endsWith('operations.profiles.patient_save'))).toBe(true)
  expect(writes.find(write => write.method.endsWith('operations.profiles.patient_save'))?.body).toMatchObject({ center: 'CENTRO-A', name: 'PAT-001', expected_version: '2026-10-23 12:00:00', first_name: 'Persona', mobile: '12345', phone: '67890', ts_preference: 'Opposed' })
  await drawer.getByRole('button', { name: 'Riepilogo', exact: true }).click()
  await drawer.getByRole('textbox', { name: 'Testo della nota' }).fill('Osservazione di prova')
  await drawer.getByRole('button', { name: 'Aggiungi nota' }).click()
  await expect.poll(() => writes.some(write => write.method.endsWith('operations.notes.add_note'))).toBe(true)
  expect(writes.find(write => write.method.endsWith('operations.notes.add_note'))?.body).toMatchObject({ patient: 'PAT-001', center: 'CENTRO-A', private: 0 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width)
})

test('AUDIT-04 UX-04-08: eventi della seduta nel medesimo drawer, ritorno e tastiera', async ({ page }, info) => {
  await mockApi(page)
  await page.goto('./#Pazienti')
  await page.locator('tbody tr').first().click()
  const drawer = page.locator('.patient-detail-page')
  await drawer.getByRole('button', { name: 'Riepilogo', exact: true }).click()
  const visit = drawer.getByRole('button', { name: /Apri eventi/ }).first()
  await visit.scrollIntoViewIfNeeded()
  const previous = await drawer.evaluate(element => element.scrollTop)
  await visit.press('Enter')
  await expect(drawer.getByRole('heading', { name: 'Dettaglio seduta' })).toBeVisible()
  await expect(drawer.getByRole('heading', { name: 'Anagrafica' })).toHaveCount(0)
  await expect(drawer.getByRole('heading', { name: 'Eventi della seduta' })).toBeVisible()
  const returnLink = drawer.getByRole('button', { name: 'Torna alla scheda paziente' })
  await expect(returnLink).toBeFocused()
  const clearSpace = await returnLink.evaluate(button => {
    const heading = button.nextElementSibling!
    const style = getComputedStyle(button)
    const ring = parseFloat(style.outlineOffset) + parseFloat(style.outlineWidth)
    return heading.getBoundingClientRect().top - button.getBoundingClientRect().bottom - ring
  })
  expect(clearSpace, 'Distanza tra il bordo di focus e il titolo della seduta').toBeGreaterThanOrEqual(6)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.screenshot({ path: info.outputPath(`patient-appointment-drawer-${info.project.name}.png`), fullPage: true })
  await drawer.getByRole('button', { name: 'Torna alla scheda paziente' }).click()
  await expect(drawer.getByRole('heading', { name: 'Paziente Sintetico' })).toBeVisible()
  await expect(drawer.getByRole('heading', { name: 'Sedute', exact: true })).toBeVisible()
  await expect(visit).toBeFocused()
  expect(await drawer.evaluate(element => element.scrollTop)).toBeGreaterThanOrEqual(previous - 3)
})

test('AUDIT-04 UX-04-08: sedute A/B non mescolano timeline; vuoto ed errore restano nel drawer', async ({ page }) => {
  await mockApi(page)
  await page.route('**/api/method/centrochange_core.operations.workspace.patient_history*', route =>
    route.fulfill({ contentType: 'application/json', body: JSON.stringify({ message: { appointments: [appointment, { ...appointment, name: 'APP-002', cc_service_label: 'Seconda visita' }], packages: [], organizational_notes: [], private_notes: [], settlements: [] } }) }))
  let failSecond = false
  await page.route('**/api/method/centrochange_core.operations.workspace.appointment_events*', async route => {
    const id = new URL(route.request().url()).searchParams.get('appointment')
    if (id === 'APP-001') {
      await new Promise(resolve => setTimeout(resolve, 250))
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ message: [{ event_type: 'APPOINTMENT_BOOKED', event_time: `${today} 11:00:00`, actor: 'manager@example.invalid', reason: 'Evento A' }] }) })
    } else if (failSecond) await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ exc: 'Unavailable' }) })
    else await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ message: [] }) })
  })
  await page.goto('./#Pazienti')
  await page.locator('tbody tr').first().click()
  const drawer = page.locator('.patient-detail-page')
  await drawer.getByRole('button', { name: 'Riepilogo', exact: true }).click()
  await drawer.locator('[data-appointment="APP-001"]').click()
  await expect(drawer.getByRole('status', { name: '' }).filter({ hasText: 'Caricamento eventi' })).toBeVisible()
  await expect(drawer.getByText('Evento A')).toBeVisible()
  await drawer.getByRole('button', { name: 'Torna alla scheda paziente' }).click()
  await drawer.locator('[data-appointment="APP-002"]').click()
  await expect(drawer.getByText('Nessun evento registrato per questa seduta')).toBeVisible()
  await expect(drawer.getByText('Evento A')).toHaveCount(0)
  await drawer.getByRole('button', { name: 'Torna alla scheda paziente' }).click()
  failSecond = true
  await drawer.locator('[data-appointment="APP-002"]').click()
  await expect(drawer.getByRole('alert')).toBeVisible()
  await expect(drawer.getByText('Nessun evento registrato per questa seduta')).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width)
})

test('AUDIT-04 ricerca Pazienti segnala caricamento, troncamento ed errore senza risultati obsoleti', async ({ page }) => {
  await mockApi(page)
  await page.route('**/api/method/centrochange_core.operations.workspace.patient_search*', async route => {
    const query = new URL(route.request().url()).searchParams.get('query')
    if (query === 'lento') await new Promise(resolve => setTimeout(resolve, 500))
    await route.fulfill(query === 'errore'
      ? { status: 503, contentType: 'application/json', body: JSON.stringify({ exc: 'Unavailable' }) }
      : { contentType: 'application/json', body: JSON.stringify({ message: { patients: query === 'nessuno' ? [] : boot.patients, truncated: query === 'molti' } }) })
  })
  await page.goto('./#Pazienti')
  const search = page.getByRole('textbox', { name: 'Cerca pazienti' })
  await search.fill('lento')
  await expect(page.getByRole('status').filter({ hasText: 'Caricamento pazienti' })).toBeVisible()
  await search.fill('molti')
  await expect(page.getByText('Mostrati i primi 50 risultati. Affina la ricerca.')).toBeVisible()
  await search.fill('errore')
  await expect(page.getByRole('alert').filter({ hasText: 'Operazione non riuscita' })).toBeVisible()
  await expect(page.locator('tbody tr')).toHaveCount(0)
  await search.fill('nessuno')
  await expect(page.getByText('Nessun paziente trovato nel centro.')).toBeVisible()
})

test('AUDIT-04 due emissioni volontarie identiche usano chiavi diverse', async ({ page }) => {
  const writes: { method: string; body: Record<string, unknown>; headers: Record<string, string> }[] = []
  await mockApi(page, writes)
  await page.goto('./#Pazienti')
  await expect(page.getByRole('heading', { name: 'Pazienti', exact: true })).toBeVisible()
  await page.locator('tbody tr').first().click()
  const drawer = page.locator('.patient-detail-page')
  await drawer.getByRole('button', { name: 'Riepilogo', exact: true }).click()
  await expect(drawer).toBeVisible()
  for (let count = 0; count < 2; count++) {
    await drawer.getByRole('button', { name: 'Emetti pacchetto' }).click()
    await chooseCombo(drawer, 'Modello', 'TEMPLATE-001')
    await drawer.getByRole('textbox', { name: 'Motivo' }).fill('Emissione sintetica')
    await drawer.getByRole('button', { name: 'Conferma' }).click()
    await expect.poll(() => writes.filter(write => write.method.endsWith('operations.packages.issue')).length).toBe(count + 1)
  }
  const keys = writes.filter(write => write.method.endsWith('operations.packages.issue')).map(write => write.body.request_key)
  expect(keys[0]).not.toBe(keys[1])
})

test('AUDIT-04 combobox facoltativo non invia un nome digitato senza selezione', async ({ page }) => {
  const writes: { method: string; body: Record<string, unknown>; headers: Record<string, string> }[] = []
  await mockApi(page, writes)
  await page.goto('./#Pazienti')
  await page.locator('tbody tr').first().click()
  const drawer = page.locator('.patient-detail-page')
  await drawer.getByRole('button', { name: 'Riepilogo', exact: true }).click()
  await drawer.getByRole('button', { name: 'Emetti pacchetto' }).click()
  await chooseCombo(drawer, 'Modello', 'TEMPLATE-001')
  const professional = drawer.getByRole('combobox', { name: 'Professionista dedicato' })
  await professional.fill('Rossi')
  await drawer.getByRole('textbox', { name: 'Motivo' }).fill('Prova senza selezione')
  await expect(professional).toHaveValue('')
  await expect(professional).toHaveAttribute('aria-invalid', 'true')
  await expect(drawer.getByRole('alert', { name: '' })).toContainText('Nessuna voce selezionata')
  await drawer.getByRole('button', { name: 'Conferma' }).click()
  expect(writes.some(write => write.method.endsWith('operations.packages.issue'))).toBe(false)
  await chooseCombo(drawer, 'Professionista dedicato', 'PR-001')
  await expect(professional).toHaveValue('Dott.ssa Rossi')
  await drawer.getByRole('button', { name: 'Conferma' }).click()
  await expect.poll(() => writes.find(write => write.method.endsWith('operations.packages.issue'))?.body.practitioner).toBe('PR-001')
})

test('AUDIT-04 assegnazioni ricercabili e riassegnazione usa servizio scoped', async ({ page }) => {
  const writes: { method: string; body: Record<string, unknown>; headers: Record<string, string> }[] = []
  await mockApi(page, writes, true, {}, { practitioners: [boot.practitioners[0], { name: 'PR-002', practitioner_name: 'Dott. Verdi' }] })
  await page.goto('./#Pazienti')
  await page.locator('tbody tr').first().click()
  const drawer = page.locator('.patient-detail-page')
  await drawer.getByRole('button', { name: 'Assegnazioni', exact: true }).click()
  await expect(drawer.getByRole('heading', { name: 'Professionisti assegnati' })).toBeVisible()
  expect(await drawer.evaluate(root => Boolean(root.querySelector('.patient-tab-assignments h3')?.textContent?.includes('Professionisti assegnati')))).toBe(true)
  await drawer.getByRole('button', { name: 'Riassegna' }).click()
  await drawer.getByRole('combobox', { name: 'Professionista attuale' }).fill('Rossi')
  await drawer.getByRole('option', { name: 'Dott.ssa Rossi' }).click()
  await drawer.getByRole('combobox', { name: 'Nuovo professionista' }).fill('Verdi')
  await drawer.getByRole('option', { name: 'Dott. Verdi' }).click()
  await drawer.getByRole('textbox', { name: 'Motivo' }).fill('Riassegnazione sintetica')
  await drawer.getByRole('button', { name: 'Conferma' }).click()
  await expect.poll(() => writes.some(write => write.method.endsWith('security.lifecycle.reassign'))).toBe(true)
  expect(writes.find(write => write.method.endsWith('security.lifecycle.reassign'))?.body).toMatchObject({ patient: 'PAT-001', center: 'CENTRO-A', old_practitioner: 'PR-001', new_practitioner: 'PR-002' })
})

test('AUDIT-04 note private solo in vista professionista, edit paziente solo Manager', async ({ page }) => {
  await mockApi(page, [], false, {}, { roles: ['CC Professional'] })
  await page.route('**/api/method/centrochange_core.operations.workspace.patient_history*', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ message: { appointments: [], packages: [], organizational_notes: [], private_notes: [{ name: 'PN-1', content: 'Segreto sintetico', authored_by: 'pro@example.invalid', creation: today + ' 12:00:00', corrects: null }], settlements: [] } }) }))
  await page.goto('./#Pazienti')
  await page.locator('tbody tr').first().click()
  const drawer = page.locator('.patient-detail-page')
  await drawer.getByRole('button', { name: 'Riepilogo', exact: true }).click()
  await expect(drawer.getByText('Segreto sintetico')).toBeVisible()
  await expect(drawer.getByRole('button', { name: 'Modifica scheda' })).toHaveCount(0)
  await expect(drawer.getByRole('button', { name: 'Emetti pacchetto' })).toHaveCount(0)
  await expect(drawer.getByRole('button', { name: 'Gestisci assegnazione' })).toHaveCount(0)
})

test('AUDIT-02 polish: nomi disponibili, fallback trasparenti e ricerca A/B senza cambiare ID', async ({ page }, info) => {
  const pageErrors: string[] = []
  page.on('pageerror', error => pageErrors.push(error.message))
  const centers = [
    { name: 'CC-HTTP-UAT0000001 A', branch: 'CC-HTTP-UAT0000001 A' },
    { name: 'CC-HTTP-G2NAV161AA B', branch: 'CC-HTTP-G2NAV161AA B' }
  ]
  const patientA = { name: 'CC-HTTP-UAT0000001 PA', patient_name: 'Paziente di prova A' }
  const patientB = { name: 'CC-HTTP-G2NAV161AA PB', patient_name: 'CC-HTTP-G2NAV161AA B' }
  const professionalA = { name: 'CC-HTTP-UAT0000001 PR', practitioner_name: 'Dott.ssa Maria Rossi' }
  const professionalB = { name: 'CC-HTTP-G2NAV161AA PR', practitioner_name: 'CC-HTTP-G2NAV161AA b' }
  const professionalC = { name: 'CC-HTTP-G2NAV161AA PC', practitioner_name: 'CC-HTTP-G2NAV161AA c' }
  const sessionA = { ...appointment, name: 'CC-HTTP-UAT0000001 APP', patient: patientA.name,
    patient_name: patientA.patient_name, practitioner: professionalA.name, practitioner_name: professionalA.practitioner_name,
    cc_center: centers[0].name, cc_service_label: 'CC-HTTP-UAT0000001 Visita' }
  await mockApi(page, [], false)
  await page.route('**/api/method/centrochange_core.operations.profiles.patient_detail*', route => {
    const name = new URL(route.request().url()).searchParams.get('name')
    const row = name === patientB.name ? patientB : patientA
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ message: {
      ...row, first_name: row.patient_name, last_name: '', email: 'paziente@example.invalid',
      modified: '2026-10-23 12:00:00', active_assignment: true,
    } }) })
  })
  await page.route('**/api/method/centrochange_core.operations.workspace.*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const center = url.searchParams.get('center') || centers[0].name
    const inB = center === centers[1].name
    let message: unknown
    if (url.pathname.endsWith('workspace.bootstrap')) message = {
      ...boot, center, centers, patients: [inB ? patientB : patientA],
      practitioners: inB ? [professionalB, professionalC] : [professionalA],
      demo_labels: inB ? {} : { [centers[0].name]: 'Centro A', [sessionA.cc_service_label]: 'Servizio 1' }
    }
    else if (url.pathname.endsWith('workspace.agenda_slots')) message = {slots:[]}
    else if (url.pathname.endsWith('workspace.agenda')) message = { appointments: inB ? [] : [sessionA], practitioners: inB ? [{ ...professionalB, centers: [centers[1].name] }, { ...professionalC, centers: [centers[1].name] }] : [{ ...professionalA, centers: [centers[0].name] }], truncated: false }
    else if (url.pathname.endsWith('workspace.patient_search')) message = {
      patients: [inB ? patientB : patientA], truncated: false
    }
    else if (url.pathname.endsWith('workspace.patient_history')) message = {
      appointments: inB ? [] : [sessionA], packages: [], private_notes: [], settlements: [],
      organizational_notes: inB ? [] : [{ name: 'NOTE-A', content: 'Riferimento CC-HTTP-UAT0000001 A',
        creation: today + ' 11:00:00', authored_by: 'cc-uat@example.invalid', corrects: null }]
    }
    else return route.fallback()
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ message }) })
  })
  await page.goto('./')
  await expect(page).toHaveTitle(/Centro Change/)
  await expect(page.locator('.topbar .center-selector')).toHaveCount(0)
  const selector = page.getByRole('combobox', { name: 'Sede agenda' })
  await expect(selector.locator('option').first()).toHaveText('Tutte le sedi')
  await selector.selectOption(centers[0].name)
  await expect(selector.locator('option').nth(1)).toHaveText('Centro A')
  await expect(selector.locator('option').last()).toHaveText('Centro di prova B')
  await expect(page.locator('.week-professional strong')).toHaveText('Dott.ssa Maria Rossi')
  await expect(page.locator('.week-row')).toHaveAttribute('data-practitioner', professionalA.name)
  await page.screenshot({ path: info.outputPath('polish-agenda-a.png'), fullPage: true })

  await openSection(page, 'Pazienti')
  await page.getByRole('textbox', { name: 'Cerca pazienti' }).fill('Paziente di prova A')
  await page.locator('tbody tr').first().click()
  const drawer = page.locator('.patient-detail-page')
  await expect(drawer).toContainText('Paziente di prova A')
  await drawer.getByRole('button', { name: 'Riepilogo', exact: true }).click()
  await expect(drawer.getByText('Servizio 1')).toBeVisible()
  await expect(drawer).toContainText('Da chiudere')
  await expect(drawer).not.toContainText('Pending')
  await expect(drawer.getByText('Codice demo:')).toHaveCount(0)
  // This is literal test note content, not a presentation mapping to rewrite.
  await drawer.getByRole('button', { name: 'Riepilogo', exact: true }).click()
  await expect(drawer).toContainText('Riferimento CC-HTTP-UAT0000001 A')
  await page.screenshot({ path: info.outputPath('polish-patient-a.png'), fullPage: true })
  await drawer.getByRole('button', { name: 'Torna ai pazienti' }).click()

  await openSection(page, 'Agenda')
  await selector.selectOption(centers[1].name)
  await expect(selector).toHaveValue(centers[1].name)
  await expect(page.locator('.week-professional strong')).toHaveText(['Professionista di prova B', 'Professionista di prova C'])
  await expect(page.locator('.week-row')).toHaveCount(2)
  await expect(page.locator('.week-row').first()).toHaveAttribute('data-practitioner', professionalB.name)
  await page.screenshot({ path: info.outputPath('polish-agenda-b.png'), fullPage: true })
  await openSection(page, 'Pazienti')
  await page.getByRole('group', { name: 'Filtra pazienti per sede' }).getByRole('button', { name: 'Centro di prova B' }).click()
  await expect(page.locator('tbody')).toContainText('Anagrafica da completare · scheda')
  await expect(page.locator('tbody')).not.toContainText(patientB.name)
  await expect(page.locator('tbody')).not.toContainText('Paziente di prova A')
  await page.screenshot({ path: info.outputPath('polish-center-b.png'), fullPage: true })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width)
  expect(pageErrors).toEqual([])
})


// Fixtures for the approved Report professionista dashboard. These mocks never
// create demo data in STAGING; they exercise the finance-scoped API response.
function approvedReportRow(changes: Record<string, unknown> = {}) {
  return {
    ...appointment, status: 'Closed', cc_closure_state: 'Closed', cc_performed: 1,
    cc_classified_future: false, cc_classified_to_close: false,
    operational_payment: {state:'Saldata', remaining_cents:0},
    ...changes
  }
}
async function mockApprovedReport(page: Page, rows: Record<string, unknown>[], cashCents = 0, remainingCents = 0) {
  await page.route('**/api/method/centrochange_core.finance.report_dashboard.professional*', route =>
    route.fulfill({contentType:'application/json',body:JSON.stringify({
      message:{appointments:rows,total:rows.length,cash_cents:cashCents,remaining_cents:remainingCents}
    })}))
}

function billingPosition(rates=[44,39,44,39], paid=0, receipts: unknown[] = []) {
  const sessions = rates.map((tariff,i)=>({appointment:'APP-'+(i+1), date:today, center:'CENTRO-A',
    service:'Seduta sintetica', practitioner_name:'Dott.ssa Rossi', tariff, paid, remaining:tariff-paid,
    invoiced:0, invoice:null, adjustments:0, allocation_pending:false}))
  return {patient:'PAT-001', customer:'CUS-001', sessions, due_count:sessions.filter(r=>r.remaining>0).length,
    due_total:sessions.reduce((a,r)=>a+r.remaining,0), receipts, methods:['Contanti','POS','Bonifico'], related_patients:[], unallocated_count:0}
}

async function mockApi(page: Page, writes: { method: string; body: Record<string, unknown>; headers: Record<string, string> }[] = [], financeAllowed = true, appointmentState: Partial<typeof appointment> = {}, bootState: Partial<typeof boot> = {}, agendaRows: typeof appointment[] | null = null, financeState: Partial<typeof financeBoot> = {}, opsAllowed = true) {
  await page.route('**/api/method/**', async route => {
    const req = route.request()
    const method = new URL(req.url()).pathname.split('/api/method/')[1]
    const body = req.method() === 'POST' ? req.postDataJSON() : {}
    if (req.method() === 'POST') writes.push({ method, body, headers: req.headers() })
    let message: unknown = null
    let status = 200
    if (method.endsWith('operations.workspace.bootstrap')) { if (opsAllowed) message = { ...boot, ...bootState }; else status = 403 }
    else if (method.endsWith('finance.reporting.bootstrap')) { if (financeAllowed) message = { ...financeBoot, ...financeState }; else status = 403 }
    else if (method.endsWith('operations.workspace.agenda_slots')) message = { slots:[] }
    else if (method.endsWith('operations.workspace.agenda')) message = { appointments: agendaRows ?? [{ ...appointment, ...appointmentState }], truncated: false }
    else if (method.endsWith('operations.profiles.practitioners')) {
      const search = (new URL(req.url()).searchParams.get('search') ?? '').toLocaleLowerCase('it-IT')
      message = { rows: (bootState.practitioners ?? boot.practitioners).filter(row => row.practitioner_name.toLocaleLowerCase('it-IT').includes(search)), has_more: false }
    }
    else if (method.endsWith('operations.profiles.practitioner_detail')) message = { name: 'PR-001', practitioner_name: 'Dott.ssa Rossi', status: 'Active' }
    else if (method.endsWith('operations.profiles.patient_ts_history')) message = []
    else if (method.endsWith('operations.profiles.patient_detail')) message = { name: 'PAT-001', patient_name: 'Paziente Sintetico', first_name: 'Paziente', last_name: 'Sintetico', email: 'paziente@example.invalid', modified: '2026-10-23 12:00:00' }
    else if (method.endsWith('operations.workspace.patient_search')) message = { patients: boot.patients, truncated: false }
    else if (method.endsWith('operations.workspace.patient_history')) message = { appointments: [{ ...appointment, ...appointmentState }], packages: [], organizational_notes: [{ name: 'NOTE-002', content: 'Nota sintetica rettificata', creation: today + ' 12:00:00', authored_by: 'direzione@example.invalid', corrects: 'NOTE-001' }, { name: 'NOTE-001', content: 'Nota sintetica', creation: today + ' 11:00:00', authored_by: 'direzione@example.invalid', corrects: null }], private_notes: [], settlements: [] }
    else if (method.endsWith('operations.workspace.appointment_events')) message = [
      { event_type: 'APPOINTMENT_BOOKED', actor: 'direzione@example.invalid', event_time: today + ' 08:00:00', reason: 'Prenotazione sintetica', before: {}, after: { appointment_date: today, appointment_time: '09:00:00' } },
      { event_type: 'APPOINTMENT_RESCHEDULED', actor: 'direzione@example.invalid', event_time: today + ' 08:30:00', reason: 'Spostamento sintetico', before: { appointment_date: today, appointment_time: '09:00:00' }, after: { appointment_date: today, appointment_time: '10:00:00' } },
      { event_type: 'SESSION_AUTO_LOCKED', actor: 'scheduler@example.invalid', event_time: today + ' 09:00:00', reason: 'Scadenza sintetica', before: { closure: 'Pending' }, after: { closure: 'Auto Locked' } }
    ]
    else if (method.endsWith('operations.workspace.schedules')) message = [{ name: 'SCHED-001', practitioner: 'PR-001', time_slots: [{ day: 'Monday', from_time: '09:00:00', to_time: '18:00:00' }], absences: [] }]
    else if (method.endsWith('operations.reporting.summary')) message = { currencies: { EUR: { sessions: 1, performed: 0, due: 1, due_snapshot_amount: 80 } }, truncated: false }
    else if (method.endsWith('operations.reporting.sessions')) message = { appointments: [{ ...appointment, ...appointmentState, patient_first_name: 'Paziente', patient_last_name: 'Sintetico', practitioner_name: 'Dott.ssa Rossi', cc_service_label: 'Prima visita', mode_of_payment: 'POS' }], total: 1, truncated: false }
    else if (method.endsWith('finance.report_dashboard.professional')) message = { appointments: [], total: 0, cash_cents: 0, remaining_cents: 0 }
    else if (method.endsWith('finance.operational_receipts.center_records')) message = []
    else if (method.endsWith('finance.economics.dashboard')) message={ totals:{ revenue:600,collected:400,operating_due:100,receivables:200,margin:300 },months:[],venues:[],limitations:[],documents:[{name:'INV-001',type:'Sales Invoice',label:'Centro A',measure:'revenue',date:today,amount:600}] }
    else if (method.endsWith('finance.patient_reporting.payment_patients')) message={patients:boot.patients}
    else if (method.endsWith('finance.patient_billing.position')) message=billingPosition()
    else if (method.endsWith('finance.patient_billing.process')) message={invoice:body.action==='payment'?null:'INV-001',payments:['PAY-001'],receipts:['R1']}
    else if (method.endsWith('finance.compensation.summary')) message={ can_write:true,supplier:'SUP-001', sessions:[{appointment:'APP-001',date:today,service:'Seduta sintetica',theoretical:25,authorized:0,remaining:25,paid:false}],totals:{performed:1,unpaid_sessions:1,paid_sessions:0,theoretical:25,authorized:0,suggested:0,deferred:25,billed:0,paid:0},statements:[],rules:[],invoice_options:[] }
    else if (method.endsWith('finance.incoming.workspace')) message={rows:[{name:'XML-001',invoice_number:'SYN-001',issuer_name:'Fornitore di prova',state:'Needs Classification',supplier:'SUP-001',total:80}],has_more:false,shared_cost_centers:[],supplier_groups:[],payment_modes:['POS']}
    else if (method.endsWith('finance.incoming.review_detail')) message={lines:[{description:'Visita sintetica',qty:1,rate:80}],tax_total:0,originals:[],payments:[]}
    else if (method.endsWith('finance.reporting.summary')) message = { totals: { revenue_net: 600, collected: 400, receivable_outstanding: 200, purchase_net: 250, payable_outstanding: 80, expected_compensation: 120, unresolved_expectations: 0, sessions: 4 }, sales_invoices: [], purchase_invoices: [], scope_note: 'Dati sintetici.' }
    else if (method.endsWith('finance.patient_reporting.patient_view')) message = new URL(req.url()).searchParams.has('key')
      ? { key: 'CUS-001', customer_label: 'Soggetto sintetico', state: 'Scaduto', counts: { sessions: 1, performed: 1 }, totals: { invoiced: 80, collected: 60, outstanding: 20, overdue: 20, open_invoices: 1 }, next_due_date: today, blocked: false, deferred: true, sessions: [{ name: 'APP-001', appointment_date: today, patient_label: 'Paziente Sintetico', cc_service_label: 'Prima visita', category: 'performed' }], invoices: [{ name: 'INV-001', posting_date: today, grand_total: 80 }], payments: [{ name: 'PAY-001', posting_date: today, collected_amount: 60 }], open_invoices: [{ name: 'INV-001', outstanding_amount: 20, original_due_date: today, effective_due_date: today, overdue: true }], scope_note: 'Dati sintetici.' }
      : { rows: [{ key: 'CUS-001', customer: 'CUS-001', customer_label: 'Soggetto sintetico', state: 'Scaduto', totals: { outstanding: 20, overdue: 20 }, next_due_date: today }] }
    else if (method.endsWith('finance.reporting.professional_view')) message = { practitioner_name: 'Dott.ssa Rossi', counts: { sessions: 1, performed: 1 }, sessions: [{ name: 'APP-001', appointment_date: today, patient_label: 'Paziente Sintetico', cc_service_label: 'Prima visita', category: 'performed' }], economics: { expected: 40, suspended: 0, review: 0, supplier_paid: 10, supplier_invoices: [{ name: 'PUR-001', posting_date: today, grand_total: 40 }], expectations: [{ name: 'EXPECT-001', appointment: 'APP-001', state: 'OK', amount: 40 }], missing_expectation_sessions: [], comparisons: [] }, scope_note: 'Dati sintetici.' }
    else if (method.endsWith('finance.documents.detail')) message={sessions:['2026-01-03'],payments:[{date:'2026-01-04',method:'Carta',amount:44}]}
    else if (method.endsWith('finance.documents.readiness')) message=['Preferenza TS da acquisire per una o più prestazioni.']
    else if (method.endsWith('finance.attachments.list_for_document')) message=[]
    else if (method.endsWith('finance.reporting.records')) {
      const doctype = new URL(req.url()).searchParams.get('doctype')
      message = doctype === 'CC Economic Source Link' ? [{ name: 'SOURCE-001', appointment: 'APP-001', session_date: today, practitioner: 'PR-001', price: 80 }]
        : doctype === 'CC Professional Expectation' ? [{ name: 'EXPECT-001', appointment: 'APP-001', appointment_label: 'Seduta sintetica', practitioner: 'PR-001', state: 'SUSPENDED', amount: null, problem: 'Unpaid Threshold Exceeded' }]
        : doctype === 'CC Incoming Invoice' ? [{ name: 'XML-001', invoice_number: 'SYN-001', state: 'Needs Classification', supplier: 'SUP-001', total: 80, purchase_invoice: null }]
        : [{ name: 'INV-001', posting_date: today, customer: 'Cliente Sintetico', supplier: 'SUP-001', grand_total: 80, outstanding_amount: 20, docstatus: 1 }]
      if (new URL(req.url()).searchParams.has('limit')) message = { rows:message,has_more:false }
    }
    else if (method.endsWith('finance.receivables.position')) message = { name: 'INV-001', docstatus: 1, total: 80, outstanding: 20, currency: 'EUR' }
    else if (method.endsWith('finance.receivables.candidates')) message = { candidates: [{ name: 'APP-001', patient: 'PAT-001' }], period: [today, today] }
    else if (method.endsWith('finance.admin_queue.list_items') || method.endsWith('finance.fiscal.records')) message = []
    else if (method.endsWith('operations.workspace.management_context')) message = { memberships: [{ user: 'synthetic@example.invalid', active: 1 }], users: [{ name: 'synthetic@example.invalid', full_name: 'Utente Sintetico' }], practitioners: boot.practitioners }
    else if (method.endsWith('security.audit_view.events')) message = { events: [{ name: 'AUDIT-001', event_type: 'APPOINTMENT_RESCHEDULED', actor: 'direzione@example.invalid', event_time: today + ' 12:00:00', reference_doctype: 'Patient Appointment', reference_name: 'APP-001', reason: 'Riprogrammazione sintetica', before_state: JSON.stringify({ appointment_time: '09:00:00' }), after_state: JSON.stringify({ appointment_time: '10:00:00' }) }], has_more: false, offset: 0 }
    else if (method.endsWith('scheduling.public_booking.available_slots')) { const params = new URL(req.url()).searchParams; message = { route: params.get('route') || 'Marco', mode: params.get('mode') || 'sede', service: 'Colloquio conoscitivo gratuito', duration: 20, price: 0, currency: 'EUR', slots: [{ date: today, time: '10:00:00' }] } }
    else if (method.endsWith('scheduling.public_booking.first_meeting')) message = { name: 'APP-PUBLIC-001', confirmation: { state: 'Simulated Sent' } }
    else if (method.endsWith('frappe.client.get_list')) {
      const doctype = new URL(req.url()).searchParams.get('doctype')
      message = doctype === 'CC Compensation Rule' ? [{ name: 'RULE-001', practitioner: 'PR-001', service_item: 'ITEM-001' }]
        : doctype === 'CC Package Template' ? [{ name: 'TEMPLATE-001', title: 'Pacchetto sintetico', service_item: 'ITEM-001', units: 4, enabled: 1 }]
        : doctype === 'CC Patient Assignment' ? [{ name: 'ASSIGN-001', patient: 'PAT-001', center: 'CENTRO-A', practitioner: 'PR-001', active: 1 }] : []
    }
    else if (method.endsWith('frappe.client.get')) message = { name: 'XML-001', lines_json: JSON.stringify([{ description: 'Visita sintetica', qty: 1, rate: 80 }]), tax_total: 0 }
    else if (method.endsWith('lifecycle.get_day_closure_sessions')) {
      const qDate = new URL(req.url()).searchParams.get('date') || today
      message = {
        date: qDate,
        sessions: agendaRows ?? [{ ...appointment, ...appointmentState, patient_name: 'Paziente Sintetico', patient_first_name: 'Paziente', patient_last_name: 'Sintetico' }],
        arrear_dates: ['2026-10-12'],
        practitioner: 'PR-001',
        is_admin: false,
      }
    }
    else if (method.endsWith('lifecycle.close_day')) {
      message = {
        date: today,
        closed: 1,
        results: [{ name: 'APP-001', status: 'Closed', performed: 1, paid: 1, economic_state: 'Due' }],
      }
    }
    else if (method.endsWith('operations.notifications.inbox')) message = {rows:[],more:false}
    else if (method.endsWith('operations.notifications.pending_outcomes')) message = []
    else if (req.method() === 'POST') message = { name: 'SYNTHETIC-NEW' }
    else status = 404
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(status === 200 ? { message } : { exc: 'PermissionError' }) })
  })
}

async function openSection(page: Page, name: string) {
  const mobile = (page.viewportSize()?.width ?? 1440) < 760
  if (mobile) await page.getByRole('button', { name: 'Apri menu' }).click()
  await page.getByRole('button', { name, exact: true }).click()
  if (mobile) await expect.poll(() => page.locator('.sidebar').evaluate(el => Math.round(new DOMMatrixReadOnly(getComputedStyle(el).transform).m41))).toBe(-260)
}

const archiveCases = [
  { group: 'Catalogo', label: 'Articoli', first: 'Nome articolo', sample: 'Colloquio di prova', fields: { 'Categoria': 'Servizi' } },
  { group: 'Catalogo', label: 'Tariffe', first: 'Articolo', sample: 'ITEM-001', fields: { 'Listino': 'Listino Centro', 'Importo EUR': '90', 'Valida dal': today } },
  { group: 'Catalogo', label: 'Tipi seduta', first: 'Tipo seduta', sample: 'Colloquio di prova', fields: { 'Durata in minuti': '50' } },
  { group: 'Catalogo', label: 'Servizi del centro', first: 'Nome servizio', sample: 'Servizio di prova', fields: { 'Articolo collegato': 'ITEM-001', 'Durata in minuti': '50', 'Tariffa EUR': '90' } },
  { group: 'Catalogo', label: 'Modelli pacchetto', first: 'Nome modello', sample: 'Percorso di prova', fields: { 'Articolo servizio': 'ITEM-001', 'Sedute incluse': '4' } },
  { group: 'Amministrazione', label: 'Fatture pazienti', first: 'Cliente', sample: 'Cliente di prova due', fields: { 'Data documento': today, 'Totale EUR': '90', 'Residuo EUR': '20' } },
  { group: 'Amministrazione', label: 'Fatture ricevute', first: 'Fornitore', sample: 'Fornitore di prova due', fields: { 'Data documento': today, 'Totale EUR': '45', 'Residuo EUR': '10' } },
  { group: 'Amministrazione', label: 'Pagamenti', first: 'Soggetto', sample: 'Cliente di prova due', fields: { 'Data pagamento': today, 'Importo EUR': '90' }, select: { 'Tipo': 'Receive' } },
] as const

for (const entry of archiveCases) test(`archivio ${entry.label}: lista, dettaglio e form sintetico`, async ({ page }, testInfo) => {
  const writes: { method: string; body: Record<string, unknown>; headers: Record<string, string> }[] = []
  await mockApi(page, writes)
  await page.goto('./')
  await openSection(page, 'Archivi')
  const nav = page.getByRole('navigation', { name: 'Tipi di archivio' })
  await nav.getByRole('button', { name: entry.label, exact: true }).click()
  await expect(page.getByRole('heading', { name: entry.label, exact: true })).toBeVisible()
  await expect(page.getByText('Le modifiche durano fino alla chiusura della pagina.')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath(`archive-${entry.label.toLowerCase().replaceAll(' ', '-')}-${testInfo.project.name}.png`), fullPage: true })
  const rows = page.locator('.archive-panel tbody tr')
  if (await rows.count()) { await rows.first().click(); await expect(page.getByRole('dialog')).toBeVisible(); await page.getByRole('dialog').getByRole('button', { name: 'Chiudi' }).click() }
  await page.getByRole('button', { name: 'Nuova scheda' }).click()
  let form = page.getByRole('dialog')
  await form.getByLabel(entry.first).fill(entry.first.startsWith('Data ') ? todayItalian : entry.sample)
  for (const [label, value] of Object.entries(entry.fields)) await form.getByLabel(label).fill(label.startsWith('Data ') || label === 'Valida dal' ? todayItalian : value)
  if ('select' in entry) for (const [label, value] of Object.entries(entry.select)) await form.getByLabel(label).selectOption(value)
  await page.screenshot({ path: test.info().outputPath(`archive-form-${entry.label.toLowerCase().replaceAll(' ', '-')}-${testInfo.project.name}.png`), fullPage: true })
  await form.getByRole('button', { name: 'Rivedi modifica di prova' }).click()
  await expect(page.getByRole('dialog', { name: 'Conferma modifica di prova' })).toBeVisible()
  await page.getByRole('button', { name: 'Conferma nella preview' }).click()
  await expect(page.getByText('Bozza di prova aggiornata per questa sessione.')).toBeVisible()
  await expect(page.getByRole('dialog')).toContainText(entry.sample)
  expect(writes).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width)
})

test('archivio: ricerca, validazione, errore e accesso per ruolo', async ({ page }) => {
  await mockApi(page)
  await page.goto('./')
  await openSection(page, 'Archivi')
  await page.getByRole('searchbox', { name: 'Cerca in articoli' }).fill('nessun risultato')
  await expect(page.getByText('Nessuna scheda trovata')).toBeVisible()
  await page.getByRole('searchbox', { name: 'Cerca in articoli' }).fill('')
  await page.getByRole('button', { name: 'Nuova scheda' }).click()
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Chiudi' })).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Rivedi modifica di prova' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Chiudi' })).toBeFocused()
  await page.getByRole('dialog').getByLabel('Nome articolo').fill('')
  await page.getByRole('dialog').getByRole('button', { name: 'Rivedi modifica di prova' }).click()
  await expect(page.getByRole('dialog', { name: 'Conferma modifica di prova' })).toHaveCount(0)
  await page.getByRole('dialog').getByLabel('Nome articolo').fill('Articolo errore')
  await page.getByRole('dialog').getByLabel('Categoria').fill('Servizi')
  await page.evaluate(() => sessionStorage.setItem('cc-synthetic-fail', '1'))
  await page.getByRole('dialog').getByRole('button', { name: 'Rivedi modifica di prova' }).click()
  await page.getByRole('button', { name: 'Conferma nella preview' }).click()
  await expect(page.getByRole('alert', { name: '' }).filter({ hasText: 'Simulazione non riuscita' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('archivio nascosto a ruolo senza facoltà amministrativa', async ({ page }) => {
  await mockApi(page, [], false, {}, { roles: ['CC Secretariat'] })
  await page.goto('./#Archivi')
  await expect(page.getByRole('heading', { name: 'Agenda' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Archivi', exact: true })).toHaveCount(0)
})

test('211 agenda multisede mantiene colori, geometria e contesto di ogni slot',async({page},info)=>{
  const sites=[...boot.centers,{name:'CENTRO-B',branch:'Sede Sud'}]
  const services=[
    {...boot.services[0],name:'TYPE44',cc_service_label:'Seduta ordinaria',cc_price_snapshot:44,duration:45},
    {...boot.services[0],name:'TYPE39',cc_service_label:'Seduta interna',cc_price_snapshot:39,duration:45}
  ]
  const monday=new Date(today+'T12:00:00Z')
  monday.setUTCDate(monday.getUTCDate()-(monday.getUTCDay()+6)%7)
  const day=(offset:number)=>new Date(+monday+86_400_000*offset).toISOString().slice(0,10)
  const appointments=[
    {...appointment,appointment_type:'TYPE44',cc_service_color:'#4a965a',cc_service_label:'Seduta ordinaria',cc_performed:1},
    {...appointment,name:'APP-2',cc_center:'CENTRO-B',appointment_type:'TYPE39',cc_service_color:'#dc75a4',cc_service_label:'Seduta interna',appointment_time:'15:00:00',status:'Cancelled'}
  ]
  await mockApi(page)
  await page.route('**/api/method/centrochange_core.operations.workspace.bootstrap*',route=>{
    const center=new URL(route.request().url()).searchParams.get('center') || 'CENTRO-A'
    return route.fulfill({json:{message:{...boot,center,centers:sites,services}}})
  })
  await page.route('**/api/method/centrochange_core.operations.workspace.agenda?*',route=>{
    const center=new URL(route.request().url()).searchParams.get('center')
    return route.fulfill({json:{message:{appointments:appointments.filter(a=>center==='*'||a.cc_center===center),truncated:false,practitioners:[{...boot.practitioners[0],centers:sites.map(c=>c.name).filter(s=>center==='*'||s===center)}]}}})
  })
  await page.route('**/api/method/centrochange_core.operations.workspace.agenda_slots*',route=>{
    const center=new URL(route.request().url()).searchParams.get('center')
    const slots=['10:00','10:45'].map(appointment_time=>({center:'CENTRO-B',practitioner:'PR-001',appointment_date:day(5),appointment_time,services:['TYPE39']}))
    return route.fulfill({json:{message:{slots:center==='CENTRO-A'?[]:slots}}})
  })
  await page.route('**/api/method/centrochange_core.operations.workspace.schedules*',route=>route.fulfill({json:{message:[{practitioner:'PR-001',time_slots:[{day:'Monday'},{day:'Saturday'}],absences:[{start_date:day(6),end_date:day(6)}]}]}}))
  await page.goto('./#Agenda')
  const siteFilter=page.getByRole('combobox',{name:'Sede agenda'})
  await expect(siteFilter).toHaveValue('*')
  const row=page.locator('.week-row[data-center="CENTRO-B"]')
  await expect(row.locator('.week-add')).toHaveCount(2)
  await expect(row.locator('.week-cell').nth(6)).toContainText('Assenza registrata')
  await expect(row.locator('.week-cell').nth(6).locator('.week-add')).toHaveCount(0)
  const geometry=await row.evaluate(el=>{
    const times=[...el.querySelectorAll('.week-sessions')].map(e=>e.getBoundingClientRect().top)
    const cell=el.querySelector('.week-slot')!.getBoundingClientRect(), plus=el.querySelector('.week-add')!.getBoundingClientRect()
    return {delta:Math.max(...times)-Math.min(...times),right:cell.right-plus.right,bottom:cell.bottom-plus.bottom,width:plus.width,height:plus.height}
  })
  expect(geometry.delta).toBeLessThan(1)
  expect(Math.abs(geometry.right)).toBeLessThan(2); expect(Math.abs(geometry.bottom)).toBeLessThan(2)
  expect(geometry.width).toBeGreaterThan(50);expect(geometry.height).toBeGreaterThan(20)
  await expect(row.locator('.week-add svg')).toHaveCount(0)
  const weekly=page.locator('.week-event')
  await expect(weekly).toHaveCount(2)
  const colors=(el:Element)=>getComputedStyle(el).borderLeftColor
  expect(await weekly.evaluateAll(elements=>elements.map(e=>getComputedStyle(e).borderLeftColor))).toEqual(['rgb(74, 150, 90)','rgb(220, 117, 164)'])
  await expect(weekly.first()).toContainText('Svolta');await expect(weekly.last()).toContainText('Cancellata')
  await page.screenshot({path:info.outputPath('agenda-multisede.png')})
  await row.locator('.week-slot[data-time="10:45"] .week-add').click()
  const modal=page.getByRole('dialog',{name:'Nuova prenotazione'})
  await expect(modal.getByRole('combobox',{name:'Sede',exact:true})).toHaveValue('CENTRO-B')
  await expect(modal.getByLabel(/^Ora/)).toHaveValue('10:45')
  await expect(modal.getByLabel(/^Servizio/)).toHaveValue('Seduta interna')
  await expect(modal.getByLabel(/^Professionista/)).toHaveValue('Dott.ssa Rossi')
  await expect(modal.getByLabel(/^Data/).first()).toHaveValue(day(5).split('-').reverse().join('/'))
  await modal.getByRole('button',{name:'Chiudi'}).click()
  await page.getByRole('button',{name:'Giorno',exact:true}).click()
  const daily=page.locator('.rbc-event')
  await expect(daily).toHaveCount(2)
  expect((await daily.evaluateAll(elements=>elements.map(e=>getComputedStyle(e).borderLeftColor))).sort()).toEqual(['rgb(220, 117, 164)','rgb(74, 150, 90)'])
  await siteFilter.selectOption('CENTRO-B')
  await expect(daily).toHaveCount(1)
  expect(await daily.evaluate(colors)).toBe('rgb(220, 117, 164)')
})

test('211 agenda mobile: gli slot che scorrono sotto la colonna fissa non ricevono click', async ({page}) => {
  await page.setViewportSize({width:390,height:844})
  await page.clock.setFixedTime(new Date('2026-11-02T12:00:00+01:00'))
  await mockApi(page, [], true, {}, {}, [])
  const days = ['2026-11-06','2026-11-07','2026-11-08']
  const slots = days.map(appointment_date => ({
    center:boot.center,practitioner:'PR-001',appointment_date,appointment_time:'10:00',services:['SERV-001']
  }))
  await page.route('**/api/method/centrochange_core.operations.workspace.agenda_slots*',route=>
    route.fulfill({json:{message:{slots}}}))
  await page.goto('./#Agenda')
  const grid=page.getByRole('region',{name:'Agenda settimanale'})
  await expect(grid.locator('.week-add')).toHaveCount(3)
  const hit = await grid.evaluate(element => {
    element.scrollIntoView({block:'start'})
    const sticky=element.querySelector('.week-professional')!
    const friday=element.querySelector('.week-add')!
    const fixed=sticky.getBoundingClientRect(), initial=friday.getBoundingClientRect()
    element.scrollLeft += initial.left + initial.width/2 - (fixed.left + fixed.width/2)
    const covered=friday.getBoundingClientRect(), col=sticky.getBoundingClientRect()
    const x=covered.left+covered.width/2, y=covered.top+covered.height/2
    const target=document.elementFromPoint(x,y)
    return {x,y,covers:x>col.left && x<col.right && y>col.top && y<col.bottom,
      professional:Boolean(target?.closest('.week-professional')), ghost:Boolean(target?.closest('.week-add'))}
  })
  expect(hit.covers).toBe(true)
  expect(hit.ghost).toBe(false)
  expect(hit.professional).toBe(true)
  await page.mouse.click(hit.x,hit.y)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  for(const date of days.slice(1)) {
    await grid.locator(`.week-cell[data-date="${date}"] .week-add`).click()
    const dialog=page.getByRole('dialog',{name:'Nuova prenotazione'})
    await expect(dialog.getByLabel(/^Data/).first()).toHaveValue(date.split('-').reverse().join('/'))
    await expect(dialog.getByLabel(/^Ora/)).toHaveValue('10:00')
    await dialog.getByRole('button',{name:'Chiudi'}).click()
  }
})

test('211 giorno offre gli inizi effettivi anche fra due tacche o fuori 07–21', async ({page}) => {
  await mockApi(page)
  // The default fixture has an appointment at 09:00. A free-slot fixture must not cover an existing visit.
  await page.route('**/api/method/centrochange_core.operations.workspace.agenda?*',route=>route.fulfill({json:{message:{appointments:[],truncated:false}}}))
  const times = ['06:35','09:00','09:15','09:20','09:40','22:12']
  const slots = times.map(appointment_time => ({center:boot.center,practitioner:'PR-001',appointment_date:today,appointment_time,services:['SERV-001']}))
  await page.route('**/api/method/centrochange_core.operations.workspace.agenda_slots*',route=>route.fulfill({json:{message:{slots}}}))
  await page.goto('./#Agenda')
  await page.getByRole('button',{name:'Giorno',exact:true}).click()
  await expect(page.locator('.day-slot-control')).toHaveCount(times.length)
  await expect(page.locator('.day-slot-control svg')).toHaveCount(0)
  const dialog = page.getByRole('dialog',{name:'Nuova prenotazione'})
  for(const clock of times) {
    await page.getByRole('button',{name:new RegExp('Prenota alle '+clock)}).click()
    await expect(dialog.getByLabel(/^Ora/)).toHaveValue(clock)
    await dialog.getByRole('button',{name:'Chiudi'}).click()
  }
  await expect(page.getByRole('button',{name:/Prenota alle 09:30/})).toHaveCount(0)
})

test('211 l’assegnazione simultanea è esplicita nella prenotazione Full Access', async ({page}) => {
  const writes:{method:string;body:Record<string,unknown>;headers:Record<string,string>}[]=[]
  await mockApi(page,writes)
  await page.goto('./#Agenda')
  const book=page.getByRole('button',{name:'Nuova prenotazione',exact:true})
  const dialog=page.getByRole('dialog',{name:'Nuova prenotazione'})
  const consent=dialog.getByRole('checkbox',{name:'Assegna il paziente a questo professionista'})
  const made=()=>writes.filter(w=>w.method.endsWith('scheduling.booking.book'))
  await book.click()
  await expect(consent).not.toBeChecked()
  await dialog.getByRole('button',{name:'Conferma prenotazione'}).click()
  await expect.poll(()=>made().length).toBe(1)
  expect(made()[0].body).not.toHaveProperty('assign_patient')
  await book.click()
  await consent.check()
  await dialog.getByRole('button',{name:'Cancella paziente'}).click()
  await expect(consent).not.toBeChecked()
  await chooseCombo(dialog,'Paziente','PAT-001')
  await consent.check()
  await dialog.getByRole('button',{name:'Conferma prenotazione'}).click()
  await expect.poll(()=>made().length).toBe(2)
  expect(made()[1].body).toMatchObject({assign_patient:1,patient:'PAT-001',practitioner:'PR-001',center:boot.center})
})

test('211 il professionista prenota senza comandi di assegnazione', async ({page})=>{
  const writes:{method:string;body:Record<string,unknown>;headers:Record<string,string>}[]=[]
  await mockApi(page,writes,false,{}, {roles:['CC Professional']})
  await page.goto('./#Agenda')
  await page.getByRole('button',{name:'Nuova prenotazione',exact:true}).click()
  const dialog=page.getByRole('dialog',{name:'Nuova prenotazione'})
  await expect(dialog.getByRole('checkbox',{name:'Assegna il paziente a questo professionista'})).toHaveCount(0)
  await dialog.getByRole('button',{name:'Conferma prenotazione'}).click()
  await expect.poll(()=>writes.some(w=>w.method.endsWith('scheduling.booking.book'))).toBe(true)
  expect(writes.find(w=>w.method.endsWith('scheduling.booking.book'))!.body).not.toHaveProperty('assign_patient')
})

test('211 direzione configura catalogo e sede con contratti versionati',async({page},info)=>{
  const requests:{name:string;payload:Record<string,unknown>}[]=[]
  await mockApi(page)
  const record={name:'TYPE39',label:'Seduta interna',duration:45,price:39,color:'#dc75a4',active:true,internal_visible:true,centers:['CENTRO-A'],practitioners:[],first_meeting:false,modified:'service-version'}
  const settings={centers:[{name:'CENTRO-A',label:'Sede sintetica',address:'',active:true,hours:[],practitioners:['PR-001'],services:['TYPE39'],modified:'site-version'}],services:[record],practitioners:[{name:'PR-001',label:'Professionista sintetico',center:'CENTRO-A',centers:['CENTRO-A']}]}
  await page.route('**/api/method/centrochange_core.service_settings.*',route=>{
    const req=route.request(), name=new URL(req.url()).pathname.split('.').at(-1)!
    if(req.method()==='POST')requests.push({name,payload:req.postDataJSON()})
    return route.fulfill({json:{message:name==='settings'?settings:{name:'SYNTHETIC'}}})
  })
  await page.goto('./#Servizi')
  await page.getByRole('button',{name:'Configura servizi'}).click()
  await expect(page.getByRole('heading',{name:'Configurazione servizi'})).toBeVisible()
  await page.getByRole('button',{name:'Nuovo servizio'}).click()
  const modal=page.getByRole('dialog')
  await modal.getByLabel('Nome servizio').fill('Colloquio sintetico')
  await modal.getByLabel('Durata in minuti').fill('50');await modal.getByLabel('Prezzo in euro').fill('43.50')
  await modal.getByRole('checkbox',{name:'Professionista sintetico'}).check()
  await modal.getByRole('button',{name:'Salva servizio'}).click()
  await expect.poll(()=>requests[0]?.payload).toMatchObject({label:'Colloquio sintetico',price:43.5,duration:50,centers:['CENTRO-A'],practitioners:['PR-001'],active:true,internal_visible:true})
  await page.getByRole('button',{name:'Modifica servizio'}).click()
  await modal.getByLabel('Prezzo in euro').fill('40');await modal.getByRole('button',{name:'Salva servizio'}).click()
  await expect.poll(()=>requests[1]?.payload).toMatchObject({name:'TYPE39',expected_version:'service-version',price:40})
  await openSection(page,'Sedi')
  await page.getByRole('button',{name:'Modifica sede'}).click()
  await modal.getByLabel('Indirizzo').fill('Via Sintetica 1')
  await modal.getByRole('button',{name:'Aggiungi fascia'}).click()
  await modal.getByLabel('Giorno').selectOption('5')
  await modal.getByLabel('Dalle').fill('09:00');await modal.getByRole('textbox',{name:'Alle',exact:true}).fill('12:00')
  await page.screenshot({path:info.outputPath('configurazione-sede.png')})
  await modal.getByRole('button',{name:'Salva sede'}).click()
  await expect.poll(()=>requests[2]?.payload).toMatchObject({name:'CENTRO-A',expected_version:'site-version',address:'Via Sintetica 1',hours:[{weekday:5,start:'09:00',end:'12:00'}],services:['TYPE39'],practitioners:['PR-001']})
})

test('UAT Agenda: sette colonne uguali, professionisti per riga e prenotazione contestuale', async ({ page }, testInfo) => {
  const anchor = new Date(`${today}T12:00:00Z`)
  const monday = new Date(anchor.getTime() - ((anchor.getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10)
  const tuesday = new Date(`${monday}T12:00:00Z`)
  tuesday.setUTCDate(tuesday.getUTCDate() + 1)
  const next = tuesday.toISOString().slice(0, 10)
  const second = { ...appointment, name: 'APP-002', practitioner: 'PR-002', practitioner_name: 'Dott. Bianchi', appointment_date: next }
  await mockApi(page, [], true, {}, { practitioners: [...boot.practitioners, { name: 'PR-002', practitioner_name: 'Dott. Bianchi' }], demo_labels: { 'Dott.ssa Rossi': 'Professionista 1', 'Dott. Bianchi': 'Professionista 2' } } as Partial<typeof boot>, [{ ...appointment, appointment_date: monday }, second])
  await page.route('**/api/method/centrochange_core.operations.workspace.agenda_slots*',route=>route.fulfill({json:{message:{slots:[{center:'CENTRO-A',practitioner:'PR-002',appointment_date:next,appointment_time:'12:00',services:['SERV-001']}]}}}))
  await page.goto('./')
  await expect(page.locator('.segmented button.selected')).toHaveText('Settimana')
  await expect(page.locator('.week-day')).toHaveCount(7)
  await expect(page.locator('.week-row')).toHaveCount(2)
  await expect(page.locator(`.week-cell[data-date="${monday}"][data-practitioner="PR-001"] .week-event`)).toHaveCount(1)
  await expect(page.locator(`.week-cell[data-date="${next}"][data-practitioner="PR-002"] .week-event`)).toHaveCount(1)
  const geometry = await page.locator('.week-grid').evaluate(grid => {
    const header = [...grid.querySelectorAll('.week-day')].map(element => element.getBoundingClientRect())
    const cells = [...grid.querySelector('.week-row')!.querySelectorAll('.week-cell')].map(element => element.getBoundingClientRect())
    return { widths: header.map(rect => rect.width), delta: header.map((rect, index) => Math.abs(rect.left - cells[index].left)) }
  })
  expect(Math.max(...geometry.widths) - Math.min(...geometry.widths)).toBeLessThanOrEqual(0.75)
  expect(Math.max(...geometry.delta)).toBeLessThanOrEqual(0.75)
  const practitionerFit = await page.locator('.week-professional strong').first().evaluate(element => {
    const style = getComputedStyle(element)
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')!
    context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
    return { available: element.getBoundingClientRect().width, word: context.measureText('Professionista').width }
  })
  expect(practitionerFit.available).toBeGreaterThanOrEqual(practitionerFit.word)
  await page.screenshot({ path: testInfo.outputPath('agenda-week.png'), fullPage: true })
  await page.locator(`.week-cell[data-date="${next}"][data-practitioner="PR-002"] .week-add`).click()
  await expect(page.getByRole('dialog', { name: 'Nuova prenotazione' }).getByRole('combobox', { name: 'Professionista' })).toHaveValue('Professionista 2')
  await page.getByRole('dialog').getByRole('button', { name: 'Chiudi' }).click()
  await page.getByRole('button', { name: 'Filtro professionisti' }).click()
  await page.getByRole('checkbox', { name: 'Professionista 2' }).check()
  await page.keyboard.press('Escape')
  await expect(page.locator('.week-row')).toHaveCount(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width)
})

test('AUDIT-03 storico seduta mostra evento, prima/dopo e motivo senza confondere le note', async ({ page }, info) => {
  await mockApi(page)
  await page.goto('./#Agenda')
  await page.locator('.week-event').first().click()
  const drawer = page.getByRole('dialog')
  await drawer.getByRole('tab', { name: 'Storico' }).click()
  await expect(drawer.getByText('Prenotazione spostata')).toBeVisible()
  await expect(drawer.getByText('Seduta bloccata automaticamente')).toBeVisible()
  await expect(drawer.getByText('Spostamento sintetico')).toBeVisible()
  await expect(drawer.getByText('09:00 → 10:00')).toBeVisible()
  await expect(drawer).toContainText(todayItalian)
  await expect(drawer.getByText('Le versioni delle note sono nella scheda Note.')).toBeVisible()
  await page.screenshot({ path: info.outputPath('agenda-storico.png'), fullPage: true })
})

test('AUDIT-03 blocchi settimanali seguono il tempo e conservano giorno e professionista', async ({ page }) => {
  const anchor = new Date(`${today}T12:00:00Z`)
  const monday = new Date(anchor.getTime() - ((anchor.getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10)
  await mockApi(page, [], true, {}, {}, [
    { ...appointment, appointment_date: monday, appointment_time: '09:00:00' },
    { ...appointment, name: 'APP-002', appointment_date: monday, appointment_time: '12:00:00' }
  ])
  await page.goto('./#Agenda')
  const cell = page.locator(`.week-cell[data-date="${monday}"][data-practitioner="PR-001"]`)
  await expect(cell.locator('.week-event')).toHaveCount(2)
  const positions = await cell.locator('.week-event').evaluateAll(elements => elements.map(element => ({
    time: element.getAttribute('data-time'), top: element.getBoundingClientRect().top
  })))
  expect(positions.map(item => item.time)).toEqual(['09:00', '12:00'])
  expect(positions[1].top - positions[0].top).toBeGreaterThanOrEqual(140)
  expect(positions[1].top - positions[0].top).toBeLessThanOrEqual(148)
  const labelAndAxis = await page.locator('.week-professional').first().evaluate(element => ({
    labelBottom: element.querySelector('strong')!.getBoundingClientRect().bottom,
    axisTop: element.querySelector('.week-hour-axis span')!.getBoundingClientRect().top
  }))
  expect(labelAndAxis.axisTop).toBeGreaterThan(labelAndAxis.labelBottom)
})

test('AUDIT-03 modifica un giorno senza cancellare le altre fasce e annulla assenza esatta', async ({ page }, info) => {
  const writes: { method: string; body: Record<string, unknown>; headers: Record<string, string> }[] = []
  await mockApi(page, writes)
  await page.route('**/api/method/centrochange_core.operations.workspace.schedules*', async route => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ message: [{
      name: 'SCHED-001', modified: '2026-10-22 10:00:00', practitioner: 'PR-001', time_slots: [
        { day: 'Monday', from_time: '09:00:00', to_time: '12:00:00' },
        { day: 'Tuesday', from_time: '14:00:00', to_time: '18:00:00' }
      ], absences: [{ name: 'ABS-001', start_date: today, end_date: today, start_time: '11:00:00', end_time: '12:00:00' }]
    }] }) })
  })
  await page.goto('./#Disponibilit%C3%A0')
  await expect(page.getByText('Martedì')).toBeVisible()
  await page.screenshot({ path: info.outputPath('agenda-disponibilita.png'), fullPage: true })
  await page.getByRole('button', { name: 'Modifica orario' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel('Dalle (fascia 1)')).toHaveValue('09:00')
  await dialog.getByLabel('Dalle (fascia 1)').fill('10:00')
  await dialog.getByLabel(/^Alle/).fill('13:00')
  await dialog.getByLabel('Motivo').fill('Orario di prova')
  await expect(dialog.getByRole('button', { name: 'Conferma' })).toBeDisabled()
  await dialog.getByRole('checkbox', { name: /Ho confrontato le fasce precedenti/ }).check()
  await dialog.getByRole('button', { name: 'Conferma' }).click()
  await expect.poll(() => writes.find(write => write.method.endsWith('availability.set_schedule'))).toBeTruthy()
  expect(writes.find(write => write.method.endsWith('availability.set_schedule'))?.body.time_slots).toEqual([
    { day: 'Monday', from_time: '10:00', to_time: '13:00' },
    { day: 'Tuesday', from_time: '14:00', to_time: '18:00' }
  ])
  expect(writes.find(write => write.method.endsWith('availability.set_schedule'))?.body.expected_modified).toBe('2026-10-22 10:00:00')
  await page.getByRole('button', { name: 'Annulla assenza' }).click()
  await dialog.getByLabel('Motivo').fill('Annullamento di prova')
  await dialog.getByRole('button', { name: 'Conferma' }).click()
  await expect.poll(() => writes.find(write => write.method.endsWith('availability.cancel_absence'))).toBeTruthy()
  expect(writes.find(write => write.method.endsWith('availability.cancel_absence'))?.body).toEqual({ availability: 'ABS-001', reason: 'Annullamento di prova' })
})

test('AUDIT-03 non offre spostamento della seduta storica rinviato da DECISION-059', async ({ page }) => {
  const yesterday = new Date(Date.parse(`${today}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10)
  await mockApi(page, [], true, { appointment_date: yesterday, cc_closure_state: 'Reopened' })
  await page.goto('./#Agenda')
  if (new Date(`${today}T12:00:00Z`).getUTCDay() === 1) await page.getByRole('button', { name: 'Periodo precedente' }).click()
  await page.locator('.week-event').first().click()
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Sposta' })).toHaveCount(0)
})

test('UAT Professionisti: navigazione, ricerca e scheda autorizzata', async ({ page }, testInfo) => {
  await mockApi(page, [], true, {}, { practitioners: [...boot.practitioners, { name: 'PR-002', practitioner_name: 'Dott. Bianchi' }] })
  await page.goto('./')
  await openSection(page, 'Professionisti')
  await page.getByRole('searchbox', { name: 'Cerca professionisti' }).fill('Bianchi')
  await expect(page.locator('tbody tr')).toHaveCount(1)
  await page.locator('tbody tr').click()
  await expect(page.locator('.professional-detail-page')).toContainText('Dott. Bianchi')
  await page.screenshot({ path: test.info().outputPath(`uat-professionisti-${testInfo.project.name}.png`), fullPage: true })
})

test('AUDIT-05: ricerca server trova un professionista oltre il bootstrap e mostra stato e pagina vuota', async ({ page }, info) => {
  await mockApi(page, [], true, {}, { practitioners: [boot.practitioners[0]] })
  const searches: string[] = []
  await page.route('**/api/method/centrochange_core.operations.profiles.practitioners*', async route => {
    const query = new URL(route.request().url()).searchParams.get('search') ?? ''
    searches.push(query)
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ message: {
      rows: query.toLowerCase().includes('bianchi') ? [{ name: 'PR-101', practitioner_name: 'Dott. Bianchi', first_name: 'Luca', last_name: 'Bianchi', status: 'Inactive' }] : [],
      has_more: false,
    } }) })
  })
  await page.route('**/api/method/centrochange_core.operations.profiles.practitioner_detail*', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ message: {
    name: 'PR-101', practitioner_name: 'Dott. Bianchi', first_name: 'Luca', last_name: 'Bianchi', status: 'Inactive'
  } }) }))
  await page.goto('./#Professionisti')
  await page.getByRole('searchbox', { name: 'Cerca professionisti' }).fill('Bianchi')
  await expect(page.locator('tbody tr')).toHaveCount(1)
  await expect(page.locator('tbody tr')).toContainText('Dott. Bianchi')
  await expect(page.locator('tbody tr')).toContainText('Non attivo')
  await page.screenshot({ path: test.info().outputPath(`professionisti-list-${info.project.name}.png`) })
  await page.locator('tbody tr').click()
  const drawer = page.locator('.professional-detail-page')
  await expect(drawer).toContainText('Dott. Bianchi')
  await expect(drawer).toContainText('Luca')
  await expect(drawer).toContainText('Non attivo')
  await page.screenshot({ path: test.info().outputPath(`professionisti-${info.project.name}.png`) })
  await page.locator('.professional-detail-page').getByRole('button', { name: 'Torna ai professionisti' }).click()
  await page.getByRole('searchbox', { name: 'Cerca professionisti' }).fill('NessunNome')
  await expect(page.getByText('Nessun risultato per questa ricerca.')).toBeVisible()
  expect(searches).toContain('Bianchi')
})

test('AUDIT-05: pagina vecchia non mescola risultati dopo cambio ricerca', async ({ page }) => {
  await mockApi(page, [], true, {}, { practitioners: [boot.practitioners[0]] })
  let releasePage: (() => void) | undefined
  let oldPageCompleted = false
  await page.route('**/api/method/centrochange_core.operations.profiles.practitioners*', async route => {
    const params = new URL(route.request().url()).searchParams
    const search = params.get('search') ?? ''
    const offset = Number(params.get('offset') ?? 0)
    if (offset) await new Promise<void>(resolve => { releasePage = resolve })
    const rows = search === 'Bianchi' ? [{ name: 'PR-B', practitioner_name: 'Dott. Bianchi', status: 'Active' }]
      : offset ? [{ name: 'PR-A2', practitioner_name: 'Dott. Arancio', status: 'Active' }]
      : [{ name: 'PR-A1', practitioner_name: 'Dott. Alberti', status: 'Active' }]
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ message: { rows, has_more: !search && !offset } }) })
    if (offset) oldPageCompleted = true
  })
  await page.goto('./#Professionisti')
  await expect(page.getByRole('button', { name: 'Carica altri' })).toBeVisible()
  await page.getByRole('button', { name: 'Carica altri' }).click()
  await expect.poll(() => Boolean(releasePage)).toBe(true)
  await page.getByRole('searchbox', { name: 'Cerca professionisti' }).fill('Bianchi')
  await expect(page.locator('tbody tr')).toContainText('Dott. Bianchi')
  releasePage?.()
  await expect.poll(() => oldPageCompleted).toBe(true)
  await expect(page.locator('tbody tr')).toHaveCount(1)
  await expect(page.locator('tbody tr')).not.toContainText('Dott. Arancio')
})

test('AUDIT-05: scheda sintetica non espone il codice tecnico come nome', async ({ page }) => {
  await mockApi(page, [], true)
  const row = { name: 'PR-SYNTH', practitioner_name: 'CC-HTTP-AbCd123456 a', first_name: 'CC-HTTP-AbCd123456 a', last_name: '', status: 'Active' }
  await page.route('**/api/method/centrochange_core.operations.profiles.practitioners*', route =>
    route.fulfill({ contentType: 'application/json', body: JSON.stringify({ message: { rows: [row], has_more: false } }) }))
  await page.route('**/api/method/centrochange_core.operations.profiles.practitioner_detail*', route =>
    route.fulfill({ contentType: 'application/json', body: JSON.stringify({ message: row }) }))
  await page.goto('./#Professionisti')
  await expect(page.locator('tbody tr')).toContainText('Professionista di prova A')
  await page.locator('tbody tr').click()
  const drawer = page.locator('.professional-detail-page')
  await expect(drawer.getByRole('heading', { name: 'Professionista di prova A' })).toBeVisible()
  await expect(drawer).toContainText('Professionista di prova A')
  await expect(drawer).not.toContainText('CC-HTTP-AbCd123456 a')
})

test('Report professionisti mostra identità leggibile nel filtro', async ({ page }) => {
  const row = { name: 'PR-SYNTH', practitioner_name: 'CC-HTTP-AbCd123456 a', first_name: 'CC-HTTP-AbCd123456 a', status: 'Active' }
  await mockApi(page, [], true, {}, { practitioners: [row] })
  await page.goto('./#Report')
  const select = page.getByRole('combobox', { name: 'Professionista', exact: true })
  await expect(select).toContainText('Professionista di prova A')
  await expect(select).not.toContainText('CC-HTTP-AbCd123456 a')
})

test('Report professionisti: ruolo operativo senza dati economici amministrativi', async ({ page }) => {
  await mockApi(page, [], false, { cc_performed: 1 }, { roles: ['CC Professional'] })
  await page.goto('./#Report')
  await expect(page.getByRole('heading', {name:'Report professionista'})).toBeVisible()
  await expect(page.getByText('Sedute svolte')).toBeVisible()
  await expect(page.getByText('Incassato nel periodo')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Compensi e fatture autorizzati' })).toHaveCount(0)
})

test('UAT Patient: nome reale prevale su alias demo, ID API invariati', async ({ page }, testInfo) => {
  const writes: { method: string; body: Record<string, unknown>; headers: Record<string, string> }[] = []
  const demo_labels = { 'PAT-001': 'Paziente Sintetico', 'Paziente Sintetico': 'Paziente Sintetico', 'PR-001': 'Professionista 1', 'Dott.ssa Rossi': 'Professionista 1', 'SERV-001': 'Servizio 1', 'Prima visita': 'Servizio 1', 'CENTRO-A': 'Centro A' }
  await mockApi(page, writes, true, {}, { demo_labels, services: [{ name: 'SERV-001', cc_service_label: 'Seduta successiva', cc_service_item: 'ITEM-001', cc_price_snapshot: 44, cc_currency_snapshot: 'EUR', duration: 45 }] } as Partial<typeof boot>, null, { demo_labels: { 'PAT-001': 'Cliente 1', 'Paziente Sintetico': 'Cliente 1' } } as Partial<typeof financeBoot>)
  await page.goto('./')
  await expect(page.locator('.week-event').first()).toContainText('Paziente Sintetico')
  await expect(page.locator('.week-professional')).toContainText('Professionista 1')
  await openSection(page, 'Pazienti')
  await page.getByRole('textbox', { name: 'Cerca pazienti' }).last().fill('Paziente Sintetico')
  await expect(page.locator('tbody tr')).toHaveCount(1)
  await expect(page.locator('tbody')).toContainText('Paziente Sintetico')
  await page.reload()
  await expect(page.locator('tbody')).toContainText('Paziente Sintetico')
  await openSection(page, 'Professionisti')
  await expect(page.locator('tbody')).toContainText('Professionista 1')
  await openSection(page, 'Servizi')
  await expect(page.locator('tbody')).toContainText('Seduta')
  await openSection(page, 'Agenda')
  await page.getByRole('button', { name: 'Nuova prenotazione', exact: true }).click()
  await page.getByRole('dialog').getByRole('combobox', { name: 'Paziente' }).click()
  await expect(page.getByRole('dialog').getByRole('option', { name: 'Paziente Sintetico' })).toHaveCount(1)
  await page.getByRole('dialog').getByRole('textbox', { name: 'Nota organizzativa (facoltativa)' }).fill('Verifica alias UAT')
  await page.getByRole('button', { name: 'Conferma prenotazione' }).click()
  expect(writes.at(-1)?.body.patient).toBe('PAT-001')
  expect(writes.at(-1)?.body.practitioner).toBe('PR-001')
  await page.screenshot({ path: test.info().outputPath(`uat-alias-demo-${testInfo.project.name}.png`), fullPage: true })
})

test('UAT alias demo: fattura e soggetto leggibili in Amministrazione, valore non censito invariato', async ({ page }) => {
  await mockApi(page, [], true, {}, { demo_labels: { 'INV-001': 'Fattura paziente 1', 'Cliente Sintetico': 'Cliente 1', 'SUP-001': 'Fornitore 1' } } as Partial<typeof boot>)
  await page.goto('./')
  await openSection(page, 'Amministrazione')
  await page.getByRole('tab', { name: 'Fatture emesse' }).click()
  await expect(page.locator('.finance-panel tbody')).toContainText('Fattura paziente 1')
  await expect(page.locator('.finance-panel tbody')).toContainText('Cliente 1')
  await expect(page.locator('.finance-panel tbody')).toContainText('80,00')
})

test('UAT alias demo: Amministrazione sola distingue Patient e Customer con nome coincidente', async ({ page }) => {
  const demo_labels = { 'CUS-001': 'Cliente 1', 'Paziente Sintetico': 'Cliente 1', 'Patient::PAT-001': 'Paziente 1', 'PatientDisplay::Paziente Sintetico': 'Paziente 1' }
  await mockApi(page, [], true, {}, {}, null, { demo_labels,can_write:false } as Partial<typeof financeBoot>, false)
  await page.goto('./#Amministrazione')
  await expect(page.getByRole('button', { name:'Pazienti',exact:true })).toHaveCount(0)
  await expect(page.getByRole('tab',{name:'Pagamenti pazienti'})).toHaveCount(0)
  await expect(page.getByRole('tab',{name:'Fatture emesse'})).toBeVisible()
  await expect(page.getByRole('columnheader',{name:'Intestatario'})).toBeVisible()
  await expect(page.locator('.finance-panel tbody')).toContainText('Cliente Sintetico')
})

test('schermate principali renderizzate e fotografate', async ({ page }, testInfo) => {
  await mockApi(page)
  await page.goto('./')
  for (const section of ['Agenda', 'Pazienti', 'Servizi', 'Disponibilità', 'Report', 'Amministrazione', 'Gestione accessi', 'Registro modifiche', 'Notifiche']) {
    if (section !== 'Agenda') await openSection(page, section)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    if (section === 'Notifiche') await expect(page.getByText('Nessuna notifica recente')).toBeVisible()
    await page.screenshot({ path: test.info().outputPath(`area-${section.toLocaleLowerCase('it-IT').replaceAll(' ', '-')}-${testInfo.project.name}.png`), fullPage: true })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width)
  }
})

test('notifiche: caricamento, errore e riprova con stato vuoto corretto', async ({ page }) => {
  await mockApi(page)
  let fail = true
  let release = () => {}
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/method/centrochange_core.operations.notifications.inbox*', async route => {
    await gate
    if (fail) await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ exc: 'SyntheticUnavailable' }) })
    else await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ message: {rows:[],more:false} }) })
  })
  await page.goto('./')
  await openSection(page, 'Notifiche')
  await expect(page.getByRole('status', { name: '' }).filter({ hasText: 'Caricamento notifiche' })).toBeVisible()
  release()
  await expect(page.getByRole('alert').filter({ hasText: 'Operazione non riuscita' })).toBeVisible()
  fail = false
  await page.getByRole('button', { name: 'Riprova' }).click()
  await expect(page.getByText('Nessuna notifica recente')).toBeVisible()
  await expect(page.getByText('Le comunicazioni del centro appariranno qui.')).toBeVisible()
})

test('AUDIT-05: account professionista apre notifiche personali native senza coda manager', async ({ page }) => {
  await mockApi(page, [], false, {}, { roles: ['CC Professional'] })
  const requested: string[] = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (url.pathname.includes('operations.notifications.')) requested.push(url.pathname.split('.').pop() || '')
  })
  await page.goto('./')
  await openSection(page, 'Notifiche')
  await expect(page.getByRole('heading', { name: 'Notifiche', exact: true })).toBeVisible()
  await expect(page.getByText('Nessuna notifica recente')).toBeVisible()
  expect(requested).toContain('inbox')
  expect(requested).not.toContain('pending_outcomes')
  await expect(page.getByRole('button', { name: 'Gestione accessi' })).toHaveCount(0)
})

test('agenda desktop: shell, calendario, dettaglio e prenotazione con CSRF', async ({ page }, testInfo) => {
  const writes: { method: string; body: Record<string, unknown>; headers: Record<string, string> }[] = []
  await mockApi(page, writes)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('./')
  await expect(page.getByRole('heading', { name: 'Agenda' })).toBeVisible()
  await expect(page.getByText('Paziente Sintetico').first()).toBeVisible()
  await page.screenshot({ path: `test-results/${testInfo.project.name}-agenda.png`, fullPage: true })
  await page.getByText('Paziente Sintetico').first().click()
  await expect(page.getByRole('dialog', { name: 'Paziente Sintetico' })).toBeVisible()
  await page.getByRole('button', { name: 'Chiudi', exact: true }).first().click()
  await page.getByRole('button', { name: 'Nuova prenotazione', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Nuova prenotazione' })).toBeVisible()
  await page.getByRole('dialog', { name: 'Nuova prenotazione' }).getByRole('textbox', { name: 'Nota organizzativa (facoltativa)' }).fill('Test sintetico')
  await page.getByRole('button', { name: 'Conferma prenotazione' }).click()
  await expect.poll(() => writes.some(w => w.method.endsWith('scheduling.booking.book'))).toBe(true)
  const booking = writes.find(w => w.method.endsWith('scheduling.booking.book'))!
  expect(booking.body.center).toBe('CENTRO-A')
  expect(booking.headers['x-frappe-csrf-token']).toBe('synthetic-test-token')
  expect(errors).toEqual([])
})

test('seduta cancellata mostra solo azioni coerenti con lo stato server', async ({ page }) => {
  await mockApi(page, [], true, { status: 'Cancelled', cc_closure_state: 'Closed', cc_economic_state: 'Due' })
  await page.goto('./')
  await page.getByText('Paziente Sintetico').first().click()
  const drawer = page.getByRole('dialog', { name: 'Paziente Sintetico' })
  await expect(drawer.getByRole('button', { name: 'Chiudi seduta' })).toHaveCount(0)
  await expect(drawer.getByRole('button', { name: 'Sposta' })).toHaveCount(0)
  await expect(drawer.getByRole('button', { name: 'Cancella' })).toHaveCount(0)
  await expect(drawer.getByRole('button', { name: 'Riapri' })).toBeVisible()
  await expect(drawer.getByRole('button', { name: 'Rinuncia economica' })).toBeVisible()
})

test('selettore pazienti lungo filtra senza perdere scelta e invia ID canonico', async ({ page }) => {
  const writes: { method: string; body: Record<string, unknown>; headers: Record<string, string> }[] = []
  const patients = [...boot.patients, ...Array.from({ length: 10 }, (_, i) => ({ name: `PAT-${String(i + 2).padStart(3, '0')}`, patient_name: `Paziente Demo ${i + 2}` })), { name: 'PAT-ZETA', patient_name: 'Zeta Sintetica' }]
  await mockApi(page, writes, true, {}, { patients })
  await page.goto('./')
  await page.getByRole('button', { name: 'Nuova prenotazione', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Nuova prenotazione' })
  const select = dialog.getByRole('combobox', { name: 'Paziente' })
  await select.fill('Zeta')
  await expect(dialog.getByRole('option', { name: 'Zeta Sintetica' })).toBeVisible()
  await dialog.getByRole('option', { name: 'Zeta Sintetica' }).click()
  await dialog.getByRole('textbox', { name: 'Nota organizzativa (facoltativa)' }).fill('Ricerca sintetica')
  await dialog.getByRole('button', { name: 'Conferma prenotazione' }).click()
  await expect.poll(() => writes.find(w => w.method.endsWith('scheduling.booking.book'))?.body.patient).toBe('PAT-ZETA')
})

test('AUDIT-04 UX-04-09: combobox unico supporta tastiera, filtro, clear e validazione', async ({ page }) => {
  const writes: { method: string; body: Record<string, unknown>; headers: Record<string, string> }[] = []
  await mockApi(page, writes, true, {}, { patients: [...boot.patients, { name: 'PAT-002', patient_name: 'Secondo Paziente' }] })
  await page.goto('./#Agenda')
  await page.getByRole('button', { name: 'Nuova prenotazione', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Nuova prenotazione' })
  const patient = dialog.getByRole('combobox', { name: 'Paziente' })
  await expect(dialog.locator('.searchable-select').first().locator('select')).toHaveCount(0)
  await patient.fill('Secondo')
  await expect(dialog.getByRole('option', { name: 'Secondo Paziente' })).toBeVisible()
  await patient.press('ArrowDown')
  await patient.press('Enter')
  await expect(patient).toHaveValue('Secondo Paziente')
  await dialog.getByRole('button', { name: 'Cancella paziente' }).click()
  await expect(patient).toHaveValue('')
  await patient.fill('Sconosciuto')
  await expect(dialog.getByText('Nessun risultato. Modifica la ricerca.')).toBeVisible()
  await patient.press('Escape')
  await expect(patient).toHaveValue('')
  await chooseCombo(dialog, 'Paziente', 'PAT-002')
  await dialog.getByRole('textbox', { name: 'Nota organizzativa (facoltativa)' }).fill('Prenotazione sintetica')
  await dialog.getByRole('button', { name: 'Conferma prenotazione' }).click()
  await expect.poll(() => writes.find(write => write.method.endsWith('scheduling.booking.book'))?.body.patient).toBe('PAT-002')
})

test('catalogo conserva i servizi configurabili e raggruppa le modalità del primo incontro', async ({ page }) => {
  await mockApi(page)
  const services = [
    { name: 'TYPE-S', cc_service_label: 'Primo Incontro in Sede con Direttore + Prima Seduta', configured_first_meeting_mode: 'sede', cc_price_snapshot: 0, cc_currency_snapshot: 'EUR', duration: 20 },
    { name: 'TYPE-O', cc_service_label: 'Primo Incontro Online con Direttore + Prima Seduta', configured_first_meeting_mode: 'online', cc_price_snapshot: 0, cc_currency_snapshot: 'EUR', duration: 20 },
    { name: 'TYPE-P', cc_service_label: 'Seduta successiva', cc_price_snapshot: 44, cc_currency_snapshot: 'EUR', duration: 45 },
    { name: 'TYPE-P2', cc_service_label: 'Seduta interna', cc_price_snapshot: 39, cc_currency_snapshot: 'EUR', duration: 45 },
  ]
  await page.route('**/api/method/centrochange_core.operations.workspace.bootstrap*', route => route.fulfill({ json: { message: { ...boot, services } } }))
  await page.goto('./')
  await openSection(page, 'Servizi')
  await expect(page.getByRole('row', { name: /Primo colloquio conoscitivo/ })).toContainText('20 min')
  await expect(page.getByRole('row', { name: /Primo colloquio conoscitivo/ })).toContainText('Gratis')
  await expect(page.getByRole('row', { name: /^Seduta/ })).toHaveCount(2)
  await expect(page.getByRole('row', { name: /^Seduta interna/ })).toContainText('39,00')
  const ordinary=page.getByRole('row', { name: /^Seduta 45 min/ })
  await expect(ordinary).toContainText('44,00')
  await expect(page.getByText('+ Prima Seduta', { exact: false })).toHaveCount(0)
  await ordinary.click()
  await expect(page.getByRole('dialog', { name: 'Seduta' })).toBeVisible()
  await page.getByRole('dialog', { name: 'Seduta' }).getByRole('button', { name: 'Chiudi' }).click()
  if (page.viewportSize()?.width === 390) expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await page.getByRole('searchbox', { name: 'Cerca servizi' }).fill('online')
  await expect(page.getByRole('row', { name: /Primo colloquio conoscitivo/ })).toHaveCount(1)
  await expect(page.getByText('+ Prima Seduta', { exact: false })).toHaveCount(0)
  await page.getByRole('searchbox', { name: 'Cerca servizi' }).fill('inesistente')
  await expect(page.getByRole('row', { name: /Primo colloquio conoscitivo/ })).toHaveCount(0)
})

test('catalogo segnala configurazione incompleta senza inventare servizi', async ({ page }) => {
  await mockApi(page)
  const services = [{ name: 'TYPE-S', cc_service_label: 'Primo Incontro in Sede con Direttore + Prima Seduta', configured_first_meeting_mode: 'sede', cc_price_snapshot: 0, cc_currency_snapshot: 'EUR', duration: 20 },
    { name: 'TYPE-P', cc_service_label: 'Seduta successiva', cc_price_snapshot: 45, cc_currency_snapshot: 'EUR', duration: 45 }]
  await page.route('**/api/method/centrochange_core.operations.workspace.bootstrap*', route => route.fulfill({ json: { message: { ...boot, services } } }))
  await page.goto('./')
  await openSection(page, 'Servizi')
  await page.getByText('Verifica configurazione servizi').click()
  await expect(page.getByText('Seduta 45 minuti / 44 € non configurata correttamente nel catalogo.')).toBeVisible()
  await expect(page.getByRole('row', { name: /^Seduta/ })).toContainText('45,00')
})

test('cambio centro svuota immediatamente i dati del centro precedente', async ({ page }) => {
  await mockApi(page)
  await page.route('**/api/method/centrochange_core.operations.workspace.bootstrap*', async route => {
    const data = {
      ...boot,
      centers: [{ name: 'CENTRO-A', branch: 'Centro A' }, { name: 'CENTRO-B', branch: 'Centro B' }],
      services: [{ name: 'TYPE-P', centers: ['CENTRO-A'], cc_service_label: 'Seduta successiva', duration: 45, cc_price_snapshot: 44, cc_currency_snapshot: 'EUR' }],
      all_services: [{ name: 'TYPE-P', centers: ['CENTRO-A'], cc_service_label: 'Seduta successiva', duration: 45, cc_price_snapshot: 44, cc_currency_snapshot: 'EUR' }],
    }
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ message: data }) })
  })
  await page.goto('./')
  await openSection(page, 'Servizi')
  await expect(page.locator('.topbar .center-selector')).toHaveCount(0)
  await expect(page.getByRole('row', { name: /^Seduta/ })).toBeVisible()
  await page.getByRole('group', { name: 'Filtra servizi per sede' }).getByRole('button', { name: 'Centro B' }).click()
  await expect(page.getByRole('row', { name: /^Seduta/ })).toHaveCount(0)
  await expect(page.getByText('Nessun elemento')).toBeVisible()
})

test('navigazione finanza, pazienti e report usa endpoint di dominio', async ({ page }, testInfo) => {
  await mockApi(page)
  await page.goto('./')
  if (page.viewportSize()?.width && page.viewportSize()!.width < 760) await page.getByRole('button', { name: 'Apri menu' }).click()
  await page.getByRole('button', { name: 'Amministrazione', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Amministrazione' })).toBeVisible()
  await expect(page.getByText('600,00 €')).toBeVisible()
  await page.getByRole('button',{name:'Scegli date'}).click()
  await expect(page.locator('.register-period .date-input').first()).toHaveValue(/\d{2}\/\d{2}\/\d{4}/)
  if (testInfo.project.name === 'desktop') await page.screenshot({ path: 'test-results/finance-desktop.png', fullPage: true })
  await page.getByRole('tab', { name: 'Fatture emesse' }).click()
  await expect(page.getByText('INV-001')).toBeVisible()
  if (page.viewportSize()?.width && page.viewportSize()!.width < 760) await page.getByRole('button', { name: 'Apri menu' }).click()
  await page.getByRole('button', { name: 'Pazienti', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Pazienti', exact: true })).toBeVisible()
  if (page.viewportSize()?.width && page.viewportSize()!.width < 760) await page.getByRole('button', { name: 'Apri menu' }).click()
  await page.getByRole('button', { name: 'Report', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Report' })).toBeVisible()
})

test('compensi: condizioni e approvazione parziale su una prestazione non incassata', async ({ page }) => {
  const writes: { method: string; body: Record<string, unknown>; headers: Record<string, string> }[] = []
  await mockApi(page,writes)
  await page.goto('./#Amministrazione')
  await page.getByRole('tab',{name:'Compensi professionisti'}).click()
  await chooseCombo(page,'Professionista','PR-001')
  await page.getByRole('button',{name:'Modifica compenso'}).click()
  const rule=page.getByRole('dialog',{name:'Nuova percentuale o importo'})
  await rule.getByRole('combobox',{name:'Servizio',exact:true}).selectOption('ITEM-001')
  await expect(rule.getByLabel('Sedute da includere')).toHaveValue('Include Unpaid')
  await expect(rule.getByLabel(/Soglia suggerita/)).toHaveValue('')
  await rule.getByLabel('Importo per seduta (€)').fill('40')
  await rule.getByLabel('Motivazione').fill('Tariffa sintetica')
  await rule.getByRole('button',{name:'Salva compenso'}).click()
  await expect(rule).toHaveCount(0)
  expect(writes.find(w=>w.method.endsWith('professional_economics.configure_rule'))?.body).toMatchObject({center:'CENTRO-A',practitioner:'PR-001',service_item:'ITEM-001',value:'40'})
  await page.getByRole('checkbox',{name:'Seleziona seduta APP-001'}).check()
  await page.getByRole('button',{name:'Autorizza selezione'}).click()
  const auth=page.getByRole('dialog',{name:'Autorizza compensi'})
  await auth.getByRole('spinbutton',{name:'Importo (€)'}).fill('10')
  await auth.getByLabel('Motivazione della decisione').fill('Liquidazione parziale')
  await auth.getByRole('button',{name:'Conferma autorizzazione'}).click()
  await expect(auth).toHaveCount(0)
  const decision=writes.find(w=>w.method.endsWith('compensation.decide'))!
  expect(decision.body).toMatchObject({action:'Authorize',lines:[{appointment:'APP-001',amount:'10',adjustment:'0'}]})
  expect(decision.headers['x-frappe-csrf-token']).toBe('synthetic-test-token')
})

test('assegnazione paziente usa il servizio di sicurezza con motivo e CSRF', async ({ page }) => {
  const writes: { method: string; body: Record<string, unknown>; headers: Record<string, string> }[] = []
  await mockApi(page, writes)
  await page.goto('./')
  await openSection(page, 'Pazienti')
  await page.getByRole('row', { name: /Paziente Sintetico/ }).click()
  const drawer = page.locator('.patient-detail-page')
  await drawer.getByRole('button', { name: 'Assegnazioni', exact: true }).click()
  await expect(drawer.getByText('Professionisti assegnati')).toBeVisible()
  await drawer.getByRole('button', { name: 'Gestisci assegnazione' }).click()
  await chooseCombo(drawer, 'Professionista', 'PR-001')
  await drawer.getByRole('combobox', { name: 'Stato' }).selectOption('0')
  await drawer.getByRole('textbox', { name: 'Motivo' }).fill('Revoca sintetica')
  await drawer.getByRole('button', { name: 'Conferma' }).click()
  await expect.poll(() => writes.find(w => w.method.endsWith('security.lifecycle.set_assignment'))).toBeTruthy()
  const write = writes.find(w => w.method.endsWith('security.lifecycle.set_assignment'))!
  expect(write.body).toMatchObject({ patient: 'PAT-001', center: 'CENTRO-A', practitioner: 'PR-001', active: '0', reason: 'Revoca sintetica' })
  expect(write.headers['x-frappe-csrf-token']).toBe('synthetic-test-token')
})

test('emissione pacchetto usa modello autorizzato e centro corrente', async ({ page }) => {
  const writes: { method: string; body: Record<string, unknown>; headers: Record<string, string> }[] = []
  await mockApi(page, writes)
  await page.goto('./')
  await openSection(page, 'Pazienti')
  await page.getByRole('row', { name: /Paziente Sintetico/ }).click()
  const drawer = page.locator('.patient-detail-page')
  await drawer.getByRole('button', { name: 'Riepilogo', exact: true }).click()
  await drawer.getByRole('button', { name: 'Emetti pacchetto' }).click()
  await chooseCombo(drawer, 'Modello', 'TEMPLATE-001')
  await drawer.getByRole('textbox', { name: 'Motivo' }).fill('Emissione sintetica')
  await drawer.getByRole('button', { name: 'Conferma' }).click()
  await expect.poll(() => writes.find(w => w.method.endsWith('operations.packages.issue'))).toBeTruthy()
  const write = writes.find(w => w.method.endsWith('operations.packages.issue'))!
  expect(write.body).toMatchObject({ template: 'TEMPLATE-001', patient: 'PAT-001', centers: ['CENTRO-A'], reason: 'Emissione sintetica' })
  expect(write.body.request_key).toMatch(/^[0-9a-f]{32}$/)
  expect(write.headers['x-frappe-csrf-token']).toBe('synthetic-test-token')
})

test('XML ricevuto: classificazione esplicita prepara bozza tramite servizio di dominio', async ({ page }, testInfo) => {
  const writes: { method: string; body: Record<string, unknown>; headers: Record<string, string> }[] = []
  await mockApi(page,writes)
  await page.goto('./#Amministrazione')
  await page.getByRole('tab',{name:'Fatture ricevute'}).click()
  await page.getByRole('button',{name:'SYN-001'}).click()
  await page.getByRole('button',{name:'Prepara bozza'}).click()
  const dialog=page.getByRole('dialog',{name:'Prepara bozza'})
  await chooseCombo(dialog,'Visita sintetica','ITEM-001')
  await chooseCombo(dialog,'Categoria di spesa','EXP-001')
  await dialog.getByLabel('Motivo dell’operazione').fill('Classificazione sintetica')
  await dialog.screenshot({path:testInfo.outputPath('classificazione-fattura.png')})
  await dialog.getByRole('button',{name:'Conferma',exact:true}).click()
  await expect.poll(()=>writes.find(w=>w.method.endsWith('finance.incoming.draft'))).toBeTruthy()
  const entry=writes.find(w=>w.method.endsWith('finance.incoming.draft'))!
  expect(entry.body).toMatchObject({name:'XML-001',items:['ITEM-001'],expense_account:'EXP-001',reason:'Classificazione sintetica'})
  expect(entry.headers['x-frappe-csrf-token']).toBe('synthetic-test-token')
  expect(writes.some(w=>w.method.endsWith('incoming.submit'))).toBeFalsy()
})

test('report economici collega le misure ai documenti e filtra per professionista', async ({ page }, testInfo) => {
  await mockApi(page)
  await page.goto('./#Amministrazione')
  await page.getByRole('tab',{name:'Report'}).click()
  await expect(page.getByRole('heading',{name:'Documenti del report'})).toBeVisible()
  await expect(page.getByRole('row',{name:/INV-001/})).toContainText('600,00')
  const query=page.waitForRequest(r=>r.url().includes('finance.economics.dashboard') && new URL(r.url()).searchParams.get('practitioner')==='PR-001')
  await page.getByRole('combobox',{name:'Professionista'}).selectOption('PR-001')
  await query
  await expect(page.getByRole('heading',{name:'Confronto sedi'})).toBeVisible()
  await expect(page.getByRole('link',{name:'Esporta risultati e dettaglio CSV'})).toHaveAttribute('href',/practitioner=PR-001/)
  await page.screenshot({path:testInfo.outputPath('report-economico.png'),fullPage:true})
})

test('mobile: menu, Agenda e Amministrazione senza overflow orizzontale', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile')
  await mockApi(page)
  await page.goto('./')
  await expect(page.getByRole('heading', { name: 'Agenda' })).toBeVisible()
  await page.screenshot({ path: 'test-results/mobile-agenda.png', fullPage: true })
  await page.getByRole('button', { name: 'Apri menu' }).click()
  await page.getByRole('button', { name: 'Amministrazione', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Amministrazione' })).toBeVisible()
  await page.waitForTimeout(250)
  await page.screenshot({ path: 'test-results/mobile-finanza.png', fullPage: true })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test('ruolo senza accesso finanza non vede la sezione', async ({ page }) => {
  await mockApi(page, [], false)
  await page.goto('./')
  await expect(page.getByRole('heading', { name: 'Agenda' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Amministrazione', exact: true })).toHaveCount(0)
})

test('hash diretto non apre finanza senza ruolo; errore API visibile', async ({ page }) => {
  await mockApi(page, [], false)
  await page.goto('./#Amministrazione')
  await expect(page.getByRole('heading', { name: 'Agenda' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Amministrazione' })).toHaveCount(0)
})

test('AUDIT-04 ricerca locale trova il paziente nel centro e apre la scheda', async ({ page }, testInfo) => {
  await mockApi(page)
  const requests: string[] = []
  page.on('request', request => {
    if (request.url().includes('operations.workspace.patient_search')) requests.push(request.url())
  })
  await page.goto('./#Pazienti')
  await page.getByRole('textbox', { name: 'Cerca pazienti' }).fill('Paziente')
  await expect(page.locator('tbody')).toContainText('Paziente Sintetico')
  await page.screenshot({ path: `test-results/audit-02-search-${testInfo.project.name}.png`, fullPage: true })
  expect(requests.some(url => new URL(url).searchParams.get('center') === 'CENTRO-A')).toBeTruthy()
  await page.locator('tbody tr').first().click()
  await expect(page.getByRole('heading', { name: 'Paziente Sintetico' })).toBeVisible()
  await expect(page.locator('.patient-detail-page')).toBeVisible()
})

test('AUDIT-02 hash sconosciuto e non autorizzato convergono su route lecita', async ({ page }, testInfo) => {
  await mockApi(page, [], false)
  await page.goto('./#Amministrazione')
  await expect(page.locator('.breadcrumbs strong')).toHaveText('Agenda')
  await expect.poll(() => decodeURIComponent(new URL(page.url()).hash.slice(1))).toBe('Agenda')
  await page.evaluate(() => { location.hash = '%ZZ' })
  await expect(page.locator('.breadcrumbs strong')).toHaveText('Agenda')
  await expect.poll(() => decodeURIComponent(new URL(page.url()).hash.slice(1))).toBe('Agenda')
  if (testInfo.project.name === 'mobile') await page.getByRole('button', { name: 'Apri menu' }).click()
  await page.getByRole('button', { name: 'Pazienti', exact: true }).click()
  await page.reload()
  await expect(page.locator('.breadcrumbs strong')).toHaveText('Pazienti')
  await page.goBack()
  await expect(page.locator('.breadcrumbs strong')).toHaveText('Agenda')
})

test('AUDIT-02 menu e ricerca mobile restano usabili con tastiera', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile')
  await mockApi(page)
  await page.goto('./')
  await page.getByRole('button', { name: 'Apri menu' }).click()
  await expect(page.getByRole('complementary', { name: 'Navigazione principale' }).getByRole('button', { name: 'Chiudi menu' })).toBeFocused()
  await expect.poll(() => page.locator('.sidebar').evaluate(element => Math.round(new DOMMatrixReadOnly(getComputedStyle(element).transform).m41))).toBe(0)
  expect(await page.locator('.sidebar').evaluate(element => Number(getComputedStyle(element).zIndex))).toBeGreaterThan(
    await page.locator('.topbar').evaluate(element => Number(getComputedStyle(element).zIndex)))
  const closeIsOnTop = await page.getByRole('complementary', { name: 'Navigazione principale' }).getByRole('button', { name: 'Chiudi menu' }).evaluate(element => {
    const rect = element.getBoundingClientRect()
    return element.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2))
  })
  expect(closeIsOnTop).toBe(true)
  await page.screenshot({ path: 'test-results/audit-02-mobile-menu.png', fullPage: true })
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Apri menu' })).toBeFocused()
  await expect(page.getByRole('button', { name: 'Apri ricerca pazienti' })).toHaveCount(0)
  await openSection(page, 'Pazienti')
  await page.getByRole('textbox', { name: 'Cerca pazienti' }).fill('Paziente')
  await expect(page.locator('tbody')).toContainText('Paziente Sintetico')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test('AUDIT-02 sidebar mobile chiusa non cattura Tab', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile')
  await mockApi(page)
  await page.goto('./')
  await page.keyboard.press('Tab')
  await expect(page.getByRole('link', { name: 'Vai al contenuto' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: 'Apri menu' })).toBeFocused()
})

test('AUDIT-04 cambio centro scarta risultati tardivi della ricerca locale', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop')
  await mockApi(page, [], true, {}, { centers: [{ name: 'CENTRO-A', branch: 'Centro A' }, { name: 'CENTRO-B', branch: 'Centro B' }] })
  let started = false
  await page.route('**/api/method/centrochange_core.operations.workspace.patient_search*', async route => {
    const selected = new URL(route.request().url()).searchParams.get('center')
    const query = new URL(route.request().url()).searchParams.get('query') || ''
    if (selected === '*' && query === 'Paziente') { started = true; await new Promise(resolve => setTimeout(resolve, 600)) }
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ message: { patients: selected === 'CENTRO-B' ? [] : boot.patients, truncated: false } }) })
  })
  await page.route('**/api/method/centrochange_core.operations.workspace.bootstrap*', async route => {
    const selected = new URL(route.request().url()).searchParams.get('center')
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ message: { ...boot, center: selected || 'CENTRO-A', centers: [{ name: 'CENTRO-A', branch: 'Centro A' }, { name: 'CENTRO-B', branch: 'Centro B' }], patients: selected === 'CENTRO-B' ? [] : boot.patients } }) })
  })
  await page.goto('./#Pazienti')
  await expect(page.locator('.topbar .center-selector')).toHaveCount(0)
  await page.getByRole('textbox', { name: 'Cerca pazienti' }).fill('Paziente')
  await expect.poll(() => started).toBe(true)
  await page.getByRole('group', { name: 'Filtra pazienti per sede' }).getByRole('button', { name: 'Centro B' }).click()
  await expect(page.getByRole('textbox', { name: 'Cerca pazienti' })).toHaveValue('')
  await page.waitForTimeout(700)
  await expect(page.getByText('Nessun paziente trovato nel centro.')).toBeVisible()
})

test('AUDIT-04 ricerca locale mostra errore ed esito vuoto senza dati di altri centri', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop')
  await mockApi(page)
  await page.route('**/api/method/centrochange_core.operations.workspace.patient_search*', async route => {
    const query = new URL(route.request().url()).searchParams.get('query')
    await route.fulfill(query === 'errore'
      ? { status: 503, contentType: 'application/json', body: JSON.stringify({ exc: 'Unavailable' }) }
      : { contentType: 'application/json', body: JSON.stringify({ message: { patients: [], truncated: false } }) })
  })
  await page.goto('./#Pazienti')
  const search = page.getByRole('textbox', { name: 'Cerca pazienti' })
  await search.fill('errore')
  await expect(page.getByRole('alert').filter({ hasText: 'Operazione non riuscita' })).toBeVisible()
  await search.fill('nessuno')
  await expect(page.getByText('Nessun paziente trovato nel centro.')).toBeVisible()
})

test('AUDIT-02 menu utente usa logout Frappe e footer coerente', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop')
  const writes: { method: string; body: Record<string, unknown>; headers: Record<string, string> }[] = []
  await mockApi(page, writes)
  await page.goto('./')
  await expect(page.locator('.app-footer')).toHaveText('Centro Change · Area riservata')
  await page.getByRole('button', { name: 'Menu utente' }).click()
  await page.getByRole('button', { name: 'Esci', exact: true }).last().click()
  await expect(page).toHaveURL(/\/login\?redirect-to=\/premium/)
  const logout = writes.find(write => write.method === 'logout')
  expect(logout?.headers['x-frappe-csrf-token']).toBe('synthetic-test-token')
})

test('logout recupera un CSRF scaduto solo dopo rifiuto esplicito', async ({ page }, testInfo) => {
  await mockApi(page)
  await page.goto('./')
  const tokens: string[] = []
  await page.route('**/api/method/logout', async route => {
    tokens.push(route.request().headers()['x-frappe-csrf-token'] || '')
    await route.fulfill(tokens.length === 1
      ? { status: 400, json: { exc_type: 'CSRFTokenError' } }
      : { status: 200, json: { message: 'ok' } })
  })
  await page.route('**/premium', route => route.fulfill({ status: 200, contentType: 'text/html',
    body: '<html><head><meta name="csrf-token" content="fresh-synthetic-token"></head></html>' }))
  if (testInfo.project.name === 'mobile') {
    await page.getByRole('button', { name: 'Apri menu' }).click()
    await page.getByRole('button', { name: 'Esci', exact: true }).first().click()
  } else {
    await page.getByRole('button', { name: 'Menu utente' }).click()
    await page.getByRole('button', { name: 'Esci', exact: true }).last().click()
  }
  await expect(page).toHaveURL(/\/login\?redirect-to=\/premium/)
  expect(tokens).toEqual(['synthetic-test-token', 'fresh-synthetic-token'])
})

test('logout non ripete un errore generico di autorizzazione', async ({ page }, testInfo) => {
  await mockApi(page)
  await page.goto('./')
  let attempts = 0
  await page.route('**/api/method/logout', async route => {
    attempts++
    await route.fulfill({ status: 403, json: { exc_type: 'PermissionError' } })
  })
  if (testInfo.project.name === 'mobile') {
    await page.getByRole('button', { name: 'Apri menu' }).click()
    await page.getByRole('button', { name: 'Esci', exact: true }).first().click()
  } else {
    await page.getByRole('button', { name: 'Menu utente' }).click()
    await page.getByRole('button', { name: 'Esci', exact: true }).last().click()
  }
  await expect(page.getByRole('alert')).toContainText('Uscita non riuscita')
  expect(attempts).toBe(1)
})

test('AUDIT-02 utente solo Amministrazione riceve landing e URL consentiti', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop')
  await mockApi(page, [], true, {}, {}, null, { can_write: false, is_manager: false }, false)
  await page.goto('./#Agenda')
  await expect(page.locator('.breadcrumbs strong')).toHaveText('Amministrazione')
  await expect.poll(() => decodeURIComponent(new URL(page.url()).hash.slice(1))).toBe('Amministrazione')
  await expect(page.getByRole('button', { name: 'Pazienti', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Apri ricerca pazienti' })).toHaveCount(0)
})

test('AUDIT-04 ricerca locale segnala risultati troncati', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop')
  await mockApi(page)
  await page.route('**/api/method/centrochange_core.operations.workspace.patient_search*', route =>
    route.fulfill({ contentType: 'application/json', body: JSON.stringify({ message: { patients: boot.patients, truncated: true } }) }))
  await page.goto('./#Pazienti')
  await page.getByRole('textbox', { name: 'Cerca pazienti' }).fill('Paziente')
  await expect(page.getByText('Mostrati i primi 50 risultati. Affina la ricerca.')).toBeVisible()
})

test('date umane e cambio ora Europe/Rome conservano giorno canonico', async ({ page }) => {
  await mockApi(page)
  await page.goto('./')
  const result = await page.evaluate(async () => {
    const modulePath = new URL('src/api.ts', location.href).href
    const api = await import(modulePath)
    return [api.displayDate('2026-03-29'), api.displayDate('2026-10-25'), api.romeDateAt(new Date('2026-03-29T00:30:00Z')), api.romeDateAt(new Date('2026-03-29T01:30:00Z')), api.romeDateAt(new Date('2026-10-25T00:30:00Z'))]
  })
  expect(result).toEqual(['29/03/2026', '25/10/2026', '2026-03-29', '2026-03-29', '2026-10-25'])
})

test('navigazione non chiama CRUD generico né domini terzi', async ({ page, baseURL }) => {
  await mockApi(page)
  const urls: string[] = []
  page.on('request', request => urls.push(request.url()))
  await page.goto('./')
  await expect(page.getByRole('heading', { name: 'Agenda' })).toBeVisible()
  expect(urls.filter(url => url.includes('/api/resource/'))).toEqual([])
  expect(urls.filter(url => new URL(url).origin !== new URL(baseURL!).origin)).toEqual([])
})

test('data italiana non valida blocca prenotazione e ISO valido raggiunge API', async ({ page }) => {
  const writes: { method: string; body: Record<string, unknown>; headers: Record<string, string> }[] = []
  await mockApi(page, writes)
  await page.goto('./')
  await page.getByRole('button', { name: 'Nuova prenotazione', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Nuova prenotazione' })
  await dialog.getByRole('textbox', { name: 'Nota organizzativa (facoltativa)' }).fill('Controllo data sintetica')
  await dialog.locator('.date-input').fill('31/02/2026')
  await dialog.getByRole('button', { name: 'Conferma prenotazione' }).click()
  expect(writes.filter(w => w.method.endsWith('scheduling.booking.book'))).toHaveLength(0)
  await dialog.locator('.date-input').fill('29/03/2026')
  await dialog.getByRole('button', { name: 'Conferma prenotazione' }).click()
  await expect.poll(() => writes.filter(w => w.method.endsWith('scheduling.booking.book')).length).toBe(1)
  expect(writes.at(-1)?.body.appointment_date).toBe('2026-03-29')
})

test('pagamento fattura invoca servizio ERPNext con CSRF e chiave idempotente', async ({ page }) => {
  const writes: { method: string; body: Record<string, unknown>; headers: Record<string, string> }[] = []
  await mockApi(page,writes)
  await page.goto('./#Amministrazione')
  await page.getByRole('tab',{name:'Pagamenti pazienti'}).click()
  await chooseCombo(page,'Paziente','PAT-001')
  const panel=page.getByRole('region',{name:'Posizione pagamenti del paziente'})
  await expect(panel.locator('.billing-balance')).toContainText('4 sedute da saldare')
  await expect(panel.locator('.billing-balance strong')).toContainText('166,00')
  for(const name of ['APP-1','APP-2','APP-3','APP-4'])await panel.getByLabel('Seleziona '+name).check()
  await panel.getByLabel('Operazione').selectOption('payment')
  await panel.getByLabel('Metodo di pagamento').selectOption('POS')
  await panel.getByLabel('Causale').fill('Collaudo sintetico')
  await panel.getByRole('button',{name:'Registra pagamento',exact:true}).click()
  await expect.poll(()=>writes.some(w=>w.method.endsWith('patient_billing.process'))).toBeTruthy()
  const call=writes.find(w=>w.method.endsWith('patient_billing.process'))!
  expect(call.body).toMatchObject({action:'payment',patient:'PAT-001',appointments:['APP-1','APP-2','APP-3','APP-4'],mode_of_payment:'POS'})
  expect(call.body.request_key).toMatch(/^[a-f0-9]{32}$/)
  expect(call.body.posting_date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  expect(call.headers['x-frappe-csrf-token']).toBe('synthetic-test-token')
})

test('quattro sedute cumulative da 166 euro richiedono un solo pagamento con fattura e data canonica', async ({ page }) => {
  const writes: { method: string; body: Record<string, unknown>; headers: Record<string, string> }[] = []
  await mockApi(page,writes)
  await page.goto('./#Amministrazione')
  await page.getByRole('tab',{name:'Pagamenti pazienti'}).click()
  await chooseCombo(page,'Paziente','PAT-001')
  const panel=page.getByRole('region',{name:'Posizione pagamenti del paziente'})
  await expect(panel.locator('.billing-balance')).toContainText('4 sedute da saldare')
  await expect(panel.locator('.billing-balance strong')).toContainText('166,00')
  for(const name of ['APP-1','APP-2','APP-3','APP-4'])await panel.getByLabel('Seleziona '+name).check()
  await panel.getByLabel('Operazione').selectOption('payment_and_invoice')
  await panel.getByLabel('Metodo di pagamento').selectOption('POS')
  await panel.getByLabel('Causale').fill('Collaudo sintetico')
  await panel.getByRole('button',{name:'Registra pagamento e crea fattura',exact:true}).click()
  await expect.poll(()=>writes.some(w=>w.method.endsWith('patient_billing.process'))).toBeTruthy()
  const call=writes.find(w=>w.method.endsWith('patient_billing.process'))!
  expect(call.body).toMatchObject({action:'payment_and_invoice',patient:'PAT-001',appointments:['APP-1','APP-2','APP-3','APP-4'],mode_of_payment:'POS'})
  expect(call.body.request_key).toMatch(/^[a-f0-9]{32}$/)
  expect(call.body.posting_date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  expect(call.headers['x-frappe-csrf-token']).toBe('synthetic-test-token')
})

test('pagamenti pazienti distingue seduta da pagare, saldata e già fatturata', async ({page})=>{
  const writes: {method:string;body:Record<string,unknown>;headers:Record<string,string>}[]=[]
  await mockApi(page,writes)
  const base = billingPosition([44,39,39])
  const sessions = base.sessions.map((session,i)=>({
    ...session, paid:i===0?0:39, remaining:i===0?44:0, invoice:i===1?null:'FAT-222', invoiced:i===1?0:session.tariff
  }))
  await page.route('**/centrochange_core.finance.patient_billing.position*', route=>route.fulfill({json:{message:{
    ...base,sessions,due_count:1,due_total:44,customer_label:'Intestatario dimostrativo'
  }}}))
  await page.goto('./#Amministrazione')
  await page.getByRole('tab',{name:'Pagamenti pazienti'}).click()
  await chooseCombo(page,'Paziente','PAT-001')
  const panel=page.getByRole('region',{name:'Posizione pagamenti del paziente'})
  await expect(panel.getByText('1 seduta da saldare',{exact:true})).toBeVisible()
  await expect(panel.getByLabel('Seleziona APP-3')).toBeDisabled()
  await expect(panel.locator('.bill-session').nth(2).getByRole('link',{name:'Visualizza PDF'})).toHaveAttribute('href',/name=FAT-222/)
  await expect(panel.locator('.bill-session').nth(2).getByRole('button')).toHaveCount(0)
  await panel.getByRole('button',{name:'Crea fattura',exact:true}).click()
  await expect(panel.getByLabel('Metodo di pagamento')).toHaveCount(0)
  await panel.getByLabel('Causale').fill('Solo fattura, seduta già pagata')
  await panel.locator('.billing-action').getByRole('button',{name:'Crea fattura',exact:true}).click()
  await expect.poll(()=>writes.filter(w=>w.method.endsWith('patient_billing.process')).length).toBe(1)
  expect(writes.find(w=>w.method.endsWith('patient_billing.process'))?.body).toMatchObject({action:'invoice',appointments:['APP-2']})
  await expect(panel.getByLabel('Seleziona APP-2')).not.toBeChecked()
  await panel.getByLabel('Seleziona APP-2').check()
  await expect(panel.getByLabel('Operazione')).toHaveValue('invoice')
  await expect(panel.getByText('1 seduta selezionata',{exact:true})).toBeVisible()
  await expect(panel.getByRole('link',{name:'PDF fattura FAT-222'})).toHaveCount(1)
  await panel.getByLabel('Seleziona APP-2').uncheck()
  await panel.getByLabel('Seleziona APP-1').check()
  await expect(panel.getByLabel('Operazione')).toHaveValue('payment')
  await expect(panel.getByRole('option',{name:'Crea fattura',exact:true})).toHaveJSProperty('disabled',true)
})

test('fornitori e fatture ricevute distinguono il collegamento al professionista', async ({page})=>{
  await mockApi(page)
  await page.route('**/centrochange_core.finance.reporting.bootstrap*', route=>route.fulfill({json:{message:{
    ...financeBoot,suppliers:[
      {name:'SUP-P',supplier_name:'Studio Demo',tax_id:'DEMO-P',is_practitioner:true},
      {name:'SUP-E',supplier_name:'Studio Demo',tax_id:'DEMO-E',is_practitioner:false}
    ]
  }}}))
  await page.route('**/centrochange_core.finance.incoming.workspace*', route=>route.fulfill({json:{message:{
    rows:['practitioner','external','unassigned'].map(kind=>({name:kind,issuer_kind:kind,invoice_number:kind,issuer_name:'Studio Demo',state:'Needs Classification',total:25})),
    has_more:false,shared_cost_centers:[],supplier_groups:[],payment_modes:[]
  }}}))
  await page.goto('./#Amministrazione')
  await page.getByRole('tab',{name:'Fornitori'}).click()
  const professionals=page.getByRole('heading',{name:'Professionisti del centro'}).locator('..')
  const externals=page.getByRole('heading',{name:'Fornitori esterni'}).locator('..')
  await expect(professionals).toContainText('DEMO-P')
  await expect(professionals).not.toContainText('DEMO-E')
  await expect(externals).toContainText('DEMO-E')
  await page.getByRole('searchbox').fill('DEMO-P')
  await expect(externals).toContainText('Nessun risultato')
  await page.getByRole('tab',{name:'Fatture ricevute'}).click()
  for(const [key,label] of [['practitioner','Professionista del centro'],['external','Fornitore esterno'],['unassigned','Da identificare']]){
    await expect(page.getByRole('row').filter({has:page.getByRole('button',{name:key,exact:true})})).toContainText(label)
  }
  const input=await page.getByRole('searchbox').boundingBox()
  const button=await page.getByRole('button',{name:'Cerca',exact:true}).boundingBox()
  expect(Math.abs(button!.height-input!.height)).toBeLessThanOrEqual(2)
  expect(button!.width).toBeLessThan(110)
})
test('attivazione della scheda fatture aggiorna rubrica e scelta del fornitore nella stessa sessione', async ({page})=>{
  await mockApi(page)
  let activated=false
  const supplier={name:'SUP-NEW',supplier_name:'Ada Dimostrativa',is_practitioner:true}
  await page.route('**/centrochange_core.finance.reporting.bootstrap*', route=>route.fulfill({json:{message:{
    ...financeBoot,suppliers:activated?[supplier]:[],
  }}}))
  await page.route('**/centrochange_core.finance.compensation.summary*', route=>route.fulfill({json:{message:{
    can_write:true,supplier:activated?supplier.name:null,sessions:[],totals:{},rules:[],statements:[],invoice_options:[],
  }}}))
  await page.route('**/centrochange_core.finance.bridge.map_practitioner', route=>{
    activated=true
    return route.fulfill({json:{message:{supplier:supplier.name}}})
  })
  await page.route('**/centrochange_core.finance.incoming.workspace*', route=>route.fulfill({json:{message:{
    rows:[{name:'SOURCE-TEST',invoice_number:'DEMO-NEW',issuer_name:'Ada Dimostrativa',state:'Needs Supplier Mapping',issuer_kind:'unassigned',total:25}],
    has_more:false,shared_cost_centers:[],supplier_groups:[],payment_modes:[],
  }}}))
  await page.goto('./#Amministrazione')
  await page.getByRole('tab',{name:'Compensi professionisti'}).click()
  await chooseCombo(page,'Professionista','PR-001')
  await page.getByRole('button',{name:'Attiva scheda per le fatture'}).click()
  await expect(page.getByText('Scheda amministrativa attivata.')).toBeVisible()
  await page.getByRole('tab',{name:'Fornitori',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Professionisti del centro'}).locator('..')).toContainText('Ada Dimostrativa')
  await page.getByRole('tab',{name:'Fatture ricevute'}).click()
  await page.getByRole('button',{name:'DEMO-NEW'}).click()
  await page.getByRole('button',{name:'Collega fornitore'}).click()
  await chooseCombo(page,'Fornitore','SUP-NEW')
  await expect(page.getByRole('button',{name:'Conferma',exact:true})).toBeEnabled()
})

test('AUDIT-11 guest sceglie modalità, Direttore, slot 20 minuti gratuiti e prenota solo colloquio', async ({ page }, testInfo) => {
  const writes: { method: string; body: Record<string, unknown>; headers: Record<string, string> }[] = []
  await mockApi(page, writes)
  await page.goto('./public.html')
  await expect(page.getByRole('heading', { name: 'Prenota il tuo primo incontro' })).toBeVisible()
  await expect(page.getByRole('radio', { name: /^In sede/ })).toBeVisible()
  await expect(page.getByRole('radio', { name: /^Online/ })).toBeVisible()
  await expect(page.getByText('+ Prima Seduta', { exact: false })).toHaveCount(0)
  await expect(page.getByText(/sedute successive vengono concordate/i)).toBeVisible()
  await expect(page.getByText(/(?:39|44) €/)).toHaveCount(0)
  await expect(page.getByText('Prenota un appuntamento di gruppo')).toHaveCount(0)
  await expect(page.getByText('Fai un regalo')).toHaveCount(0)
  await page.getByRole('radio', { name: /^Online/ }).check()
  await page.getByRole('button', { name: 'Continua' }).click()
  await page.getByRole('radio', { name: /Francesca/ }).check()
  await page.getByRole('button', { name: 'Continua' }).click()
  const dateInput = page.locator('.booking-calendar-form input')
  const searchButton = page.locator('.booking-calendar-form button.booking-search')
  await expect(dateInput).toBeVisible()
  await expect(searchButton).toBeVisible()
  const dateBox = (await dateInput.boundingBox())!
  const buttonBox = (await searchButton.boundingBox())!
  if (page.viewportSize() && page.viewportSize()!.width >= 900) {
    expect(Math.abs(dateBox.y - buttonBox.y)).toBeLessThanOrEqual(1.5)
    expect(Math.abs(dateBox.height - buttonBox.height)).toBeLessThanOrEqual(1.5)
    expect(dateBox.height).toBeGreaterThanOrEqual(46)
    expect(dateBox.height).toBeLessThanOrEqual(50)
  }
  await page.getByRole('button', { name: 'Cerca disponibilità' }).click()
  await expect(page.getByRole('radio', { name: /10:00/ })).toBeVisible()
  await page.screenshot({ path: 'test-results/' + testInfo.project.name + '-first-meeting.png', fullPage: true })
  await page.getByRole('radio', { name: /10:00/ }).check()
  await page.getByRole('button', { name: 'Continua' }).click()
  await expect(page.getByText('Inserisci i tuoi dati per confermare il primo colloquio.')).toBeVisible()
  await page.getByRole('textbox', { name: /^Nome/ }).fill('SYNTHETIC Ada')
  await page.getByRole('textbox', { name: 'Cognome' }).fill('Test')
  await page.getByRole('textbox', { name: 'Email' }).fill('ada@example.invalid')
  await expect(page.getByLabel(/sesso|genere/i)).toHaveCount(0)
  await expect(page.getByRole('checkbox', {name:'Assegna il paziente a questo professionista'})).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: 'CAP' })).not.toHaveAttribute('required')
  await page.getByRole('textbox', { name: 'Comune' }).fill('Comune di prova')
  await page.screenshot({path: 'test-results/' + testInfo.project.name + '-guest-address.png', fullPage:true})
  await page.getByRole('button', { name: 'Conferma primo incontro' }).click()
  await expect(page.getByRole('heading', { name: 'Prenotazione registrata' })).toBeVisible()
  await expect(page.getByText(/colloquio conoscitivo gratuito di 20 minuti/i)).toBeVisible()
  await expect(page.getByText(/Da pagare online: 0 €/i)).toBeVisible()
  const booking = writes.find(w => w.method.endsWith('scheduling.public_booking.first_meeting'))!
  expect(booking.body).toMatchObject({ mode: 'online', route: 'Francesca', appointment_date: today })
  expect(booking.body.city).toBe('Comune di prova')
  expect(booking.body).not.toHaveProperty('sex')
  expect(booking.body).not.toHaveProperty('assign_patient')
  expect(booking.body).not.toHaveProperty('patient')
  expect(booking.body).not.toHaveProperty('appointment_type')
  expect(booking.body).not.toHaveProperty('price')
  expect(booking.headers['x-frappe-csrf-token']).toBe('synthetic-test-token')
})


test('AUDIT-11 onsite Marco e cambio modalità invalidano lo slot precedente', async ({ page }) => {
  const writes: { method: string; body: Record<string, unknown>; headers: Record<string, string> }[] = []
  await mockApi(page, writes)
  await page.goto('./public.html')
  await page.getByRole('radio', { name: /^In sede/ }).check()
  await page.getByRole('button', { name: 'Continua' }).click()
  await page.getByRole('radio', { name: 'Marco' }).check()
  await page.getByRole('button', { name: 'Continua' }).click()
  await page.getByRole('button', { name: 'Cerca disponibilità' }).click()
  await page.getByRole('radio', { name: /10:00/ }).check()
  await page.getByRole('button', { name: 'Indietro' }).click()
  await page.getByRole('radio', { name: 'Francesca' }).check()
  await page.getByRole('button', { name: 'Continua' }).click()
  await expect(page.getByRole('radio', { name: /10:00/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Continua' })).toBeDisabled()
  await page.getByRole('button', { name: 'Cerca disponibilità' }).click()
  await expect(page.getByRole('radio', { name: /10:00/ })).toBeVisible()
  const calls = writes.filter(w => w.method.endsWith('scheduling.public_booking.first_meeting'))
  expect(calls).toHaveLength(0)
})


test('AUDIT-11 date input e search button allineamento e responsive viewports', async ({ page }) => {
  const writes: { method: string; body: Record<string, unknown>; headers: Record<string, string> }[] = []
  await mockApi(page, writes)

  for (const width of [1280, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('./public.html')
    await page.getByRole('radio', { name: /^In sede/ }).check()
    await page.getByRole('button', { name: 'Continua' }).click()
    await page.getByRole('radio', { name: 'Marco' }).check()
    await page.getByRole('button', { name: 'Continua' }).click()
    const input = page.locator('.booking-calendar-form input')
    const button = page.locator('.booking-calendar-form button.booking-search')
    const inBox = (await input.boundingBox())!
    const btnBox = (await button.boundingBox())!
    expect(Math.abs(inBox.y - btnBox.y)).toBeLessThanOrEqual(1.5)
    expect(Math.abs(inBox.height - btnBox.height)).toBeLessThanOrEqual(1.5)
    expect(inBox.height).toBeGreaterThanOrEqual(46)
    expect(inBox.height).toBeLessThanOrEqual(50)
  }

  for (const width of [390, 375]) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('./public.html')
    await page.getByRole('radio', { name: /^In sede/ }).check()
    await page.getByRole('button', { name: 'Continua' }).click()
    await page.getByRole('radio', { name: 'Marco' }).check()
    await page.getByRole('button', { name: 'Continua' }).click()
    const form = page.locator('.booking-calendar-form')
    const input = page.locator('.booking-calendar-form input')
    const button = page.locator('.booking-calendar-form button.booking-search')
    const inBox = (await input.boundingBox())!
    const btnBox = (await button.boundingBox())!
    const formBox = (await form.boundingBox())!
    expect(btnBox.y).toBeGreaterThan(inBox.y + inBox.height)
    expect(btnBox.width).toBeGreaterThanOrEqual(formBox.width - 40)
  }
})


test('rettifica nota conserva riferimento alla versione precedente', async ({ page }) => {
  const writes: { method: string; body: Record<string, unknown>; headers: Record<string, string> }[] = []
  await mockApi(page, writes)
  await page.goto('./')
  await page.getByText('Paziente Sintetico').first().click()
  const drawer = page.getByRole('dialog', { name: 'Paziente Sintetico' })
  await drawer.getByRole('tab', { name: 'Note' }).click()
  await expect(drawer.getByText('Ultima rettifica registrata')).toBeVisible()
  await expect(drawer.getByText('Versioni precedenti (1)')).toBeVisible()
  await drawer.getByText('Versioni precedenti (1)').click()
  await expect(drawer.getByText('Nota sintetica', { exact: true })).toBeVisible()
  await drawer.getByRole('button', { name: 'Rettifica' }).click()
  await drawer.getByRole('textbox', { name: 'Rettifica nota' }).fill('Nota sintetica rettificata')
  await drawer.getByRole('button', { name: 'Registra rettifica' }).click()
  await expect.poll(() => writes.some(w => w.method.endsWith('operations.notes.add_note'))).toBe(true)
  const note = writes.find(w => w.method.endsWith('operations.notes.add_note'))!
  expect(note.body.corrects).toBe('NOTE-002')
  expect(note.body.private).toBe(0)
})

test('gestione accessi invoca servizio membership auditato', async ({ page }) => {
  const writes: { method: string; body: Record<string, unknown>; headers: Record<string, string> }[] = []
  await mockApi(page, writes)
  await page.goto('./#Gestione%20accessi')
  await expect(page.getByRole('heading', { name: 'Gestione accessi' })).toBeVisible()
  await page.getByRole('button', { name: 'Gestisci appartenenza', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Appartenenza al centro' })
  await dialog.getByRole('combobox', { name: 'Account di accesso' }).fill('synthetic@example.invalid')
  await dialog.getByRole('option').first().click()
  await expect(dialog.getByRole('button', { name: 'Rivedi modifica' })).toBeDisabled()
  await dialog.getByRole('combobox', { name: 'Nuovo stato' }).selectOption('0')
  await dialog.getByRole('textbox', { name: 'Motivo della modifica' }).fill('Revisione sintetica')
  await dialog.getByRole('button', { name: 'Rivedi modifica' }).click()
  expect(writes.some(w => w.method.endsWith('security.lifecycle.set_membership'))).toBe(false)
  await expect(dialog.getByText('Motivo: Revisione sintetica')).toBeVisible()
  await dialog.getByRole('button', { name: 'Conferma modifica' }).click()
  await expect.poll(() => writes.some(w => w.method.endsWith('security.lifecycle.set_membership'))).toBe(true)
  expect(writes.at(-1)?.body.center).toBe('CENTRO-A')
})

test('registro modifiche mostra autore, motivo e prima/dopo senza mutazioni', async ({ page }, testInfo) => {
  const writes: { method: string; body: Record<string, unknown>; headers: Record<string, string> }[] = []
  await mockApi(page, writes)
  await page.goto('./')
  await openSection(page, 'Registro modifiche')
  await expect(page.getByRole('heading', { name: 'Registro modifiche' })).toBeVisible()
  await page.getByRole('row', { name: /Prenotazione spostata/ }).click()
  const drawer = page.getByRole('dialog', { name: 'Prenotazione spostata' })
  await expect(drawer.getByText('Riprogrammazione sintetica')).toBeVisible()
  await expect(drawer.getByText('ora seduta')).toBeVisible()
  await expect(drawer.getByText('09:00')).toBeVisible()
  await expect(drawer.getByText('10:00')).toBeVisible()
  await drawer.screenshot({ path: `test-results/${testInfo.project.name}-audit-detail.png` })
  expect(writes).toEqual([])
})

test('sweep grafico delle sezioni operative e amministrative', async ({ page }, testInfo) => {
  await mockApi(page)
  const consoleErrors: string[] = []
  page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()) })
  page.on('pageerror', error => consoleErrors.push(error.message))
  const sections = ['Pazienti', 'Disponibilità', 'Report', 'Amministrazione', 'Gestione accessi', 'Notifiche']
  await page.goto('./')
  await expect(page.getByRole('heading', { name: 'Agenda', exact: true })).toBeVisible()
  for (const section of sections) {
    await page.evaluate(value => { location.hash = encodeURIComponent(value) }, section)
    await expect(page.getByRole('heading', { name: section === 'Report' ? 'Report professionista' : section, exact: true })).toBeVisible()
    await expect(page.locator('.panel-loading')).toHaveCount(0)
    const slug = section.toLowerCase().replaceAll(' ', '-')
    await page.screenshot({ path: `test-results/${testInfo.project.name}-${slug}.png`, fullPage: true })
  }
  expect(consoleErrors).toEqual([])
})

test('AUDIT-05 MUST-FIX 1: Agenda con filtro professionisti multiplo e ricercabile', async ({ page }) => {
  const practitioners = [
    { name: 'PR-001', practitioner_name: 'Dott.ssa Rossi' },
    { name: 'PR-002', practitioner_name: 'Dott. Bianchi' },
    { name: 'PR-003', practitioner_name: 'Dott. Verdi' }
  ]
  await mockApi(page, [], true, {}, { practitioners })
  await page.goto('./#Agenda')
  await expect(page.getByRole('heading', { name: 'Agenda', exact: true })).toBeVisible()

  const trigger = page.getByRole('button', { name: 'Filtro professionisti' })
  await expect(trigger).toBeVisible()
  await expect(trigger).toContainText('Tutti i professionisti (3)')

  await trigger.click()
  const popover = page.locator('.practitioner-multi-popover')
  await expect(popover).toBeVisible()

  const searchInput = popover.getByRole('textbox', { name: 'Cerca professionista' })
  await searchInput.fill('Bianchi')
  await expect(popover.getByRole('checkbox', { name: 'Dott. Bianchi' })).toBeVisible()
  await expect(popover.getByRole('checkbox', { name: 'Dott. Verdi' })).toHaveCount(0)

  await searchInput.clear()
  await popover.locator('.multi-popover-item', { hasText: 'Dott.ssa Rossi' }).click()
  await expect(popover.locator('.multi-popover-chips')).toContainText('Dott.ssa Rossi')

  await popover.getByRole('button', { name: 'Tutti' }).click({ force: true })
  await expect(popover.locator('.multi-popover-chips')).toHaveCount(0)
})

test('AUDIT-05 MUST-FIX 1b: Account Professionista non vede filtro Tutti i professionisti', async ({ page }) => {
  const practitioner = { name: 'PR-001', practitioner_name: 'Dott.ssa Rossi' }
  await mockApi(page, [], false, {}, { roles: ['CC Professional'], practitioners: [practitioner] })
  await page.goto('./#Agenda')
  await expect(page.getByRole('heading', { name: 'Agenda', exact: true })).toBeVisible()

  await expect(page.getByRole('button', { name: 'Filtro professionisti' })).toHaveCount(0)
  await expect(page.locator('.agenda-practitioner-label')).toContainText('Dott.ssa Rossi')
})

test('Report professionista non espone dati o export se la richiesta fallisce', async ({ page }) => {
  let agendaCalled = false
  await mockApi(page)
  await page.route('**/api/method/centrochange_core.operations.workspace.agenda*', route => {
    agendaCalled = true
    return route.fulfill({contentType:'application/json', body:JSON.stringify({message:{appointments:[{name:'LEAK-APP'}]}})})
  })
  await page.route('**/api/method/centrochange_core.finance.report_dashboard.professional*', route =>
    route.fulfill({status:500,contentType:'application/json',body:JSON.stringify({exc:'InternalServerError'})}))
  await page.goto('./#Report')
  await expect(page.getByRole('heading',{name:'Report professionista'})).toBeVisible()
  await expect(page.locator('.inline-error').last()).toBeVisible()
  await expect(page.locator('.heading-action a').filter({hasText:'Esporta CSV'})).toHaveAttribute('aria-disabled','true')
  await expect(page.getByText('LEAK-APP')).toHaveCount(0)
  expect(agendaCalled).toBe(false)
})

test('AUDIT-05: Report approvato presenta tutti i risultati server e filtra il professionista', async ({page}) => {
  await mockApi(page)
  const calls: string[] = []
  await page.route('**/api/method/centrochange_core.finance.report_dashboard.professional*', route => {
    const url = new URL(route.request().url())
    calls.push(url.search)
    const rows = Array.from({length:120},(_,i)=>approvedReportRow({
      name:'APP-ROW-'+i, patient_name:'Paziente '+i,
      operational_payment:{state:'Saldata',remaining_cents:0}
    }))
    return route.fulfill({contentType:'application/json',body:JSON.stringify({
      message:{appointments:rows,total:120,cash_cents:0,remaining_cents:0}
    })})
  })
  await page.goto('./#Report')
  await expect(page.getByRole('heading',{name:'Report professionista'})).toBeVisible()
  await expect(page.locator('.report-approved-table tbody tr')).toHaveCount(120)
  await expect(page.locator('.metric-card').filter({hasText:'Sedute totali'})).toContainText('120')
  await page.getByRole('combobox',{name:'Professionista',exact:true}).selectOption('PR-001')
  await expect.poll(()=>calls.some(q=>q.includes('practitioner=PR-001'))).toBe(true)
  await expect(page.getByRole('button',{name:'Analisi avanzata'})).toHaveCount(0)
})

test('AUDIT-05: seduta futura mantiene pagamento In programma nel nuovo Report', async ({page}) => {
  await mockApi(page)
  await mockApprovedReport(page,[approvedReportRow({
    name:'APP-FUTURE',appointment_date:'2099-01-01',
    patient:'PAT-FUTURE',patient_name:'Paziente Futuro',status:'Open',cc_performed:0,
    cc_classified_future:true,cc_closure_state:'Pending',
    operational_payment:{state:'In programma',remaining_cents:0}
  })])
  await page.goto('./#Report')
  const row=page.locator('.report-approved-table tbody tr').first()
  await expect(row).toContainText('Paziente Futuro')
  await expect(row).toContainText('In programma')
  await expect(row).not.toContainText('Non pagata')
  await expect(page.getByRole('button',{name:'Analisi avanzata'})).toHaveCount(0)
})

test('AUDIT-05 UAT: riconciliazione Report — 8 sedute, 6 svolte da incassare, 2 annullate', async ({page}) => {
  await mockApi(page)
  const unpaid=Array.from({length:6},(_,i)=>approvedReportRow({
    name:'APP-UNPAID-'+i,patient_name:'Paziente '+i,cc_paid:0,
    operational_payment:{state:'Da incassare',remaining_cents:10000}
  }))
  const cancelled=Array.from({length:2},(_,i)=>approvedReportRow({
    name:'APP-CANCELLED-'+i,status:'Cancelled',cc_performed:0,
    patient_name:'Paziente annullato '+i,
    operational_payment:{state:'Non dovuto',remaining_cents:0}
  }))
  await mockApprovedReport(page,[...unpaid,...cancelled],0,60000)
  await page.goto('./#Report')
  await expect(page.locator('.metric-card').filter({hasText:'Sedute totali'})).toContainText('8')
  await expect(page.locator('.metric-card').filter({hasText:'Sedute svolte'})).toContainText('6')
  await expect(page.locator('.metric-card').filter({hasText:'Da incassare'})).toContainText('600')
  const rows=page.locator('.report-approved-table tbody tr')
  await expect(rows).toHaveCount(8)
  for(let i=0;i<6;i++) await expect(rows.nth(i)).toContainText('Da incassare')
  for(let i=6;i<8;i++) {
    await expect(rows.nth(i)).toContainText('Annullata')
    await expect(rows.nth(i)).toContainText('Non dovuto')
  }
})

test('AUDIT-05 UAT: Report distingue annullata Non dovuto da svolta Saldata', async ({page}) => {
  await mockApi(page)
  await mockApprovedReport(page,[
    approvedReportRow({name:'APP-CANC',patient_name:'Paziente Annullato',status:'Cancelled',cc_performed:0,operational_payment:{state:'Non dovuto',remaining_cents:0}}),
    approvedReportRow({name:'APP-PAID',patient_name:'Paziente Pagato',operational_payment:{state:'Saldata',remaining_cents:0}})
  ],10000,0)
  await page.goto('./#Report')
  const rows=page.locator('.report-approved-table tbody tr')
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText('Annullata')
  await expect(rows.first()).toContainText('Non dovuto')
  await expect(rows.first()).not.toContainText('Non pagata')
  await expect(rows.nth(1)).toContainText('Svolta')
  await expect(rows.nth(1)).toContainText('Saldata')
})

test('AUDIT-05 UAT: Metriche ribbon Agenda coerenti con filtro professionisti e stati temporali', async ({ page }) => {
  // Wednesday and Thursday stay inside the same week, regardless of the CI date.
  const day = '2026-11-04'
  await page.clock.setFixedTime(new Date(day+'T12:00:00+01:00'))
  const p1 = { name:'PR-001', practitioner_name:'Dott.ssa Rossi', centers:[boot.center] }
  const p2 = { name:'PR-002', practitioner_name:'Dott. Bianchi', centers:[boot.center] }
  const session = { ...appointment, appointment_date:day, practitioner:p1.name, practitioner_name:p1.practitioner_name }
  const second = { ...session, practitioner:p2.name, practitioner_name:p2.practitioner_name }
  const appointments = [
    { ...session, name:'APP-1', appointment_time:'09:00:00', cc_performed:1, status:'Closed' },
    { ...session, name:'APP-2', appointment_time:'10:00:00', cc_performed:0, status:'Cancelled' },
    { ...second, name:'APP-3', appointment_date:'2026-11-05', appointment_time:'15:00:00' },
    { ...second, name:'APP-4', appointment_time:'08:00:00' }
  ]
  await mockApi(page, [], false, {}, { practitioners:[p1,p2] })
  await page.route('**/api/method/centrochange_core.operations.workspace.agenda?*', route => {
    const params = new URL(route.request().url()).searchParams
    const names = params.get('practitioner')?.split(',') || []
    const visible = appointments.filter(row =>
      (params.get('center') === '*' || params.get('center') === row.cc_center) &&
      row.appointment_date >= params.get('start')! && row.appointment_date <= params.get('end')! &&
      (!names.length || !names[0] || names.includes(row.practitioner)))
    return route.fulfill({ json:{message:{appointments:visible, practitioners:[p1,p2], total:visible.length,truncated:false}} })
  })

  await page.goto('./#Agenda')
  await expect(page.getByRole('heading', { name: 'Agenda', exact: true })).toBeVisible()

  // Initially "Tutti i professionisti" is active (both P1 and P2):
  // Total displayed = 4
  // Svolte = 1 (APP-1)
  // Sedute da chiudere = 1 (APP-4 only! APP-2 is cancelled, APP-3 is future tomorrow!)
  // Professionisti = 2
  const metricsRibbon = page.locator('.metrics-grid').first()
  await expect(metricsRibbon.locator('.metric-card').filter({ hasText: 'Sedute nel periodo' })).toContainText('4')
  await expect(metricsRibbon.locator('.metric-card').filter({ hasText: 'Sedute svolte' })).toContainText('1')
  await expect(metricsRibbon.locator('.metric-card').filter({ hasText: 'Sedute da chiudere' })).toContainText('1')
  await expect(metricsRibbon.locator('.metric-card').filter({ hasText: 'Professionisti' })).toContainText('2')

  // Now select only Dott.ssa Rossi (PR-001)
  await page.getByRole('button', { name: 'Filtro professionisti' }).click()
  await page.locator('.multi-popover-item', { hasText: 'Dott.ssa Rossi' }).locator('input[type="checkbox"]').click()
  await page.keyboard.press('Escape')

  // Ribbon should now update to PR-001 ONLY:
  // Total displayed = 2 (APP-1 and APP-2)
  // Svolte = 1
  // Sedute da chiudere = 0 (APP-1 is performed, APP-2 is cancelled)
  // Professionisti = 1
  await expect(metricsRibbon.locator('.metric-card').filter({ hasText: 'Sedute nel periodo' })).toContainText('2')
  await expect(metricsRibbon.locator('.metric-card').filter({ hasText: 'Sedute svolte' })).toContainText('1')
  await expect(metricsRibbon.locator('.metric-card').filter({ hasText: 'Sedute da chiudere' })).toContainText('0')
  await expect(metricsRibbon.locator('.metric-card').filter({ hasText: 'Professionisti' })).toContainText('1')
})

test('AUDIT-05 UAT: cancellazione tardiva dovuta mantiene residuo e export nel Report approvato', async ({page}) => {
  await mockApi(page)
  await mockApprovedReport(page,[approvedReportRow({
    name:'APP-LATE-1',patient_name:'Paziente Late',
    status:'Cancelled',cc_performed:0,cc_economic_state:'Due',
    cc_price_snapshot:80,operational_payment:{state:'Da incassare',remaining_cents:8000}
  })],0,8000)
  await page.goto('./#Report')
  await expect(page.locator('.metric-card').filter({hasText:'Da incassare'})).toContainText('80')
  const row=page.locator('.report-approved-table tbody tr').first()
  await expect(row).toContainText('Annullata')
  await expect(row).toContainText('Da incassare')
  await expect(row).toContainText('80')
  await expect(page.locator('.heading-action a').filter({hasText:'Esporta CSV'})).toHaveAttribute('href',/report_dashboard\.professional_export/)
})

test('AUDIT-05 UAT: nuovo Report EUR non espone il filtro multivaluta della vista dismessa', async ({page}) => {
  await mockApi(page)
  await mockApprovedReport(page,[
    approvedReportRow({name:'APP-EUR-1',patient_name:'Paziente A',cc_currency_snapshot:'EUR',cc_price_snapshot:44}),
    approvedReportRow({name:'APP-EUR-2',patient_name:'Paziente B',cc_currency_snapshot:'EUR',cc_price_snapshot:44})
  ],8800,0)
  await page.goto('./#Report')
  await expect(page.locator('.report-approved-table tbody tr')).toHaveCount(2)
  await expect(page.locator('.report-currency')).toHaveCount(0)
  await expect(page.getByRole('combobox',{name:'Stato pagamento'})).toBeVisible()
  const exportLink=page.locator('.heading-action a').filter({hasText:'Esporta CSV'})
  await expect(exportLink).toHaveAttribute('href',/report_dashboard\.professional_export/)
  await expect(exportLink).not.toHaveAttribute('href',/currency=USD/)
})

test('AUDIT-05: validazione date italiane, bisestili e canoniche senza timezone', () => {
  expect(parseItalianDate('29/02/2024')).toBe('2024-02-29')
  expect(parseItalianDate('29/02/2025')).toBeNull()
  expect(parseItalianDate('31/04/2026')).toBeNull()
  expect(parseItalianDate('26/10/2026')).toBe('2026-10-26')
  expect(parseItalianDate('2026-10-26')).toBeNull()
})

test('AUDIT-05: dashboard Report valida date, calendario e blocca esportazione con periodo inverso', async ({page}) => {
  await mockApi(page)
  await page.goto('./#Report')
  const start=page.getByRole('textbox',{name:'data iniziale (GG/MM/AAAA)'})
  const end=page.getByRole('textbox',{name:'data finale (GG/MM/AAAA)'})
  await start.fill('29/02/2025')
  await expect(page.getByText(/Inserisci un periodo valido di massimo 93 giorni/)).toBeVisible()
  await expect(page.locator('.heading-action a').filter({hasText:'Esporta CSV'})).toHaveAttribute('aria-disabled','true')
  await start.fill('28/09/2026')
  await end.fill('04/10/2026')
  await expect(page.getByRole('heading',{name:'Report professionista'})).toBeVisible()
  await page.getByRole('button',{name:'Apri calendario data iniziale'}).click()
  await expect(page.getByRole('dialog',{name:'Calendario data iniziale'})).toBeVisible()
  await page.getByRole('dialog',{name:'Calendario data iniziale'}).getByRole('button',{name:'28/09/2026'}).click()
  await expect(start).toHaveValue('28/09/2026')
  await end.fill('27/09/2026')
  await expect(page.getByText(/Inserisci un periodo valido di massimo 93 giorni/)).toBeVisible()
})

test('AUDIT-05: orari multipli non possono essere salvati senza revisione', async ({ page }) => {
  const writes: { method: string; body: Record<string, unknown>; headers: Record<string, string> }[] = []
  await mockApi(page, writes)
  await page.route('**/api/method/centrochange_core.operations.workspace.schedules*', route => route.fulfill({
    contentType: 'application/json', body: JSON.stringify({ message: [{ name: 'SCHED-MULTI', practitioner: 'PR-001', modified: '2026-10-26 10:00:00',
      time_slots: [
        { day: 'Monday', from_time: '09:00:00', to_time: '12:00:00' },
        { day: 'Monday', from_time: '14:00:00', to_time: '17:00:00' },
        { day: 'Tuesday', from_time: '09:00:00', to_time: '18:00:00' }
      ], absences: [] }] })
  }))
  await page.goto('./#Disponibilit%C3%A0')
  await page.getByRole('button', { name: 'Modifica orario' }).click()
  const dialog = page.getByRole('dialog', { name: 'Modifica disponibilità' })
  await expect(dialog.getByLabel('Dalle (fascia 1)')).toHaveValue('09:00')
  await expect(dialog.getByLabel('Dalle (fascia 2)')).toHaveValue('14:00')
  await expect(dialog.locator('input[type="time"]')).toHaveCount(0)
  await dialog.getByLabel('Dalle (fascia 1)').fill('10:00')
  await dialog.getByLabel('Motivo').fill('Rettifica prova')
  await expect(dialog.getByRole('button', { name: 'Conferma' })).toBeDisabled()
  expect(writes.find(write => write.method.endsWith('availability.set_schedule'))).toBeUndefined()
  await dialog.getByRole('checkbox', { name: /Ho confrontato le fasce precedenti/ }).check()
  await dialog.getByRole('button', { name: 'Conferma' }).click()
  await expect.poll(() => writes.find(write => write.method.endsWith('availability.set_schedule'))).toBeTruthy()
  const payload = writes.find(write => write.method.endsWith('availability.set_schedule'))!.body
  expect(payload.time_slots).toEqual([
    { day: 'Monday', from_time: '10:00', to_time: '12:00' },
    { day: 'Monday', from_time: '14:00', to_time: '17:00' },
    { day: 'Tuesday', from_time: '09:00', to_time: '18:00' }
  ])
  expect(payload.expected_modified).toBe('2026-10-26 10:00:00')
})


test('AUDIT-05: registro spiega Active=1 senza inventare il valore precedente', async ({ page }) => {
  await mockApi(page)
  await page.route('**/api/method/centrochange_core.security.audit_view.events*', route => route.fulfill({
    contentType: 'application/json', body: JSON.stringify({ message: { events: [{
      name: 'AUDIT-ACTIVE', event_type: 'CENTER_MEMBERSHIP', actor: 'direzione@example.invalid',
      event_time: today + ' 11:30:00', reference_name: 'MEM-TEST', reason: 'Aggiornamento sintetico',
      before_state: '{}', after_state: JSON.stringify({ Active: 1 })
    }], has_more: false } })
  }))
  await page.goto('./#Registro%20modifiche')
  await page.getByRole('row', { name: /Appartenenza al centro/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Appartenenza al centro' })
  await expect(dialog.getByText('Stato appartenenza')).toBeVisible()
  await expect(dialog.getByText('Prima: Non registrato')).toBeVisible()
  await expect(dialog.getByText('Dopo: Attivo')).toBeVisible()
})

test('AUDIT-05: CSV professionista usa export server e applica selezione senza limite pagina', async ({page}) => {
  await mockApi(page)
  await page.goto('./#Report')
  await page.getByRole('combobox',{name:'Professionista',exact:true}).selectOption('PR-001')
  const csv=page.locator('.heading-action a').filter({hasText:'Esporta CSV'})
  await expect(csv).toHaveAttribute('href',/finance\.report_dashboard\.professional_export/)
  await expect(csv).toHaveAttribute('href',/practitioner=PR-001/)
  await expect(csv).not.toHaveAttribute('href',/page=1/)
  await expect(csv).toHaveAttribute('aria-disabled','false')
})

test('AUDIT-05 UAT-05-31: SCHEDULE_CHANGED mostra diff vero per giorno senza mostrare giorni invariati', async ({ page }) => {
  await mockApi(page)
  await page.route('**/api/method/centrochange_core.security.audit_view.events*', route => route.fulfill({
    contentType: 'application/json', body: JSON.stringify({ message: { events: [{
      name: 'AUDIT-SCHED-1', event_type: 'SCHEDULE_CHANGED', actor: 'direzione@example.invalid',
      event_time: today + ' 13:56:00', reference_name: 'CC-12507e71086733d4', reason: 'Aggiunta martedì',
      before_state: JSON.stringify([{ day: 'Monday', from_time: '09:00:00', to_time: '12:00:00' }]),
      after_state: JSON.stringify([
        { day: 'Monday', doctype: 'Healthcare Schedule Time Slot', from_time: '09:00:00', to_time: '12:00:00' },
        { day: 'Tuesday', doctype: 'Healthcare Schedule Time Slot', from_time: '09:00:00', to_time: '12:00:00' }
      ])
    }], has_more: false } })
  }))
  await page.goto('./#Registro%20modifiche')
  await page.getByRole('row', { name: /Orario aggiornato/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Orario aggiornato' })
  await expect(dialog.getByText('Martedì', { exact: true })).toBeVisible()
  await expect(dialog.getByText('Prima: Nessuna fascia oraria')).toBeVisible()
  await expect(dialog.getByText('Dopo: 09:00 – 12:00')).toBeVisible()
  // Lunedì non deve comparire perché identico prima e dopo
  await expect(dialog.getByText('Lunedì')).toHaveCount(0)
  // Non deve comparire il vecchio fallback di errore
  await expect(dialog.getByText('Dettaglio della modifica non disponibile in forma comparabile.')).toHaveCount(0)
})


test('AUDIT-05 UAT-05-31: SCHEDULE_CHANGED con orari identici o malformati gestiti con messaggi onesti', async ({ page }) => {
  await mockApi(page)
  await page.route('**/api/method/centrochange_core.security.audit_view.events*', route => route.fulfill({
    contentType: 'application/json', body: JSON.stringify({ message: { events: [
      {
        name: 'AUDIT-SCHED-IDENTICAL', event_type: 'SCHEDULE_CHANGED', actor: 'direzione@example.invalid',
        event_time: today + ' 14:00:00', reference_name: 'CC-SAME', reason: 'Replay senza modifiche',
        before_state: JSON.stringify([{ day: 'Monday', from_time: '09:00', to_time: '12:00' }]),
        after_state: JSON.stringify([{ day: 'Monday', from_time: '09:00', to_time: '12:00' }])
      },
      {
        name: 'AUDIT-SCHED-MALFORMED', event_type: 'SCHEDULE_CHANGED', actor: 'direzione@example.invalid',
        event_time: today + ' 14:05:00', reference_name: 'CC-BAD', reason: 'Dati incompleti',
        before_state: '{not valid json',
        after_state: '{also bad'
      }
    ], has_more: false } })
  }))
  await page.goto('./#Registro%20modifiche')

  // Identico
  await page.getByRole('row', { name: /Replay senza modifiche/ }).click()
  const dialog1 = page.getByRole('dialog', { name: 'Orario aggiornato' })
  await expect(dialog1.getByText('Nessuna variazione di orario registrata.')).toBeVisible()
  await page.getByRole('button', { name: 'Chiudi' }).click()

  // Malformato
  await page.getByRole('row', { name: /Dati incompleti/ }).click()
  const dialog2 = page.getByRole('dialog', { name: 'Orario aggiornato' })
  await expect(dialog2.getByText('Dati dell’orario non disponibili o non conformi.')).toBeVisible()
})


test('AUDIT-05 UAT-05-33: notifiche localizzano importi in euro e date scadenza italiane', async ({ page }) => {
  await mockApi(page)
  await page.route('**/api/method/centrochange_core.operations.notifications.inbox*', route => {
      return route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          message: {rows: [
            {
              name: 'NOTIF-PAY-1',
              message: 'Prima di una seduta successiva è richiesta la verifica del pagamento. Importi aperti: 100.00 EUR — scadenza 2026-10-15. Bonifico DEV simulato: CC SYNTHETIC BANK.',
              state: 'Sent',
              creation: '2026-10-15 11:08:02'
            },
            {
              name: 'NOTIF-PAY-2',
              message: 'Prima di una seduta successiva è richiesta la verifica del pagamento. Importi aperti: 50.00 EUR — scadenza 2026-09-30; 25.50 EUR — scadenza 2026-10-01. Istruzioni di pagamento DEV presso la segreteria.',
              state: 'Sent',
              creation: '2026-10-12 11:08:03'
            }
          ], more:false}
        })
      })
  })

  await page.goto('./#Notifiche')
  await expect(page.getByText('100,00 € — scadenza 15/10/2026')).toBeVisible()
  await expect(page.getByText('Coordinate per bonifico bancario del centro.')).toBeVisible()
  await expect(page.getByText('50,00 € — scadenza 30/09/2026; 25,50 € — scadenza 01/10/2026')).toBeVisible()
})


test('AUDIT-05 UAT-05-34: Auto Locked mostra Esito da registrare e Pagamento Da definire', async ({page}) => {
  await mockApi(page)
  await mockApprovedReport(page,[approvedReportRow({
    name:'APP-AUTO-LOCKED',patient_name:'Paziente Uno',
    status:'Open',cc_closure_state:'Auto Locked',cc_economic_state:'Pending',
    cc_performed:0,cc_paid:0,cc_classified_to_close:true,
    operational_payment:{state:'Da definire',remaining_cents:0}
  })])
  await page.goto('./#Report')
  const table=page.locator('.report-approved-table')
  await expect(table.getByText('Esito da registrare')).toBeVisible()
  await expect(table.getByText('Da definire')).toBeVisible()
  await expect(table.getByText('Da incassare')).toHaveCount(0)
})

test('CORE #173: «Chiudi la mia giornata» apre modale, mostra riepilogo e arretrati, e invia chiusura', async ({ page }) => {
  const writes: { method: string; body: Record<string, unknown>; headers: Record<string, string> }[] = []
  await mockApi(page, writes, true, {}, { roles: ['CC Professional'] })
  await page.goto('./#Agenda')
  await expect(page.getByRole('button', { name: 'Chiudi la mia giornata' }).first()).toBeVisible()
  await page.getByRole('button', { name: 'Chiudi la mia giornata' }).first().click()
  await expect(page.getByRole('heading', { name: 'Chiudi la mia giornata' })).toBeVisible()
  await expect(page.getByText('Sedute arretrate da completare')).toBeVisible()
  await expect(page.getByText('12/10/2026')).toBeVisible()
  const confirmBtn = page.getByRole('button', { name: 'Conferma chiusura giornata' })
  await expect(confirmBtn).toBeVisible()
  await expect(confirmBtn).toBeDisabled()
  await page.getByRole('button', { name: 'Svolta', exact: true }).click()
  await expect(confirmBtn).toBeEnabled()
  await confirmBtn.click()
  await expect(page.getByRole('heading', { name: 'Chiudi la mia giornata' })).toHaveCount(0)
  expect(writes.some(w => w.method.endsWith('lifecycle.close_day'))).toBe(true)
})

test('CORE #173 UAT-173-01: «Non svolta» non fa false promesse economiche e mostra stato economico', async ({ page }) => {
  const writes: { method: string; body: Record<string, unknown>; headers: Record<string, string> }[] = []
  await mockApi(page, writes, true, {}, { roles: ['CC Professional'] })
  await page.goto('./#Agenda')
  await page.getByRole('button', { name: 'Chiudi la mia giornata' }).first().click()
  await expect(page.getByRole('heading', { name: 'Chiudi la mia giornata' })).toBeVisible()

  // Click 'Non svolta'
  await page.getByRole('button', { name: 'Non svolta', exact: true }).click()

  // Verify text does NOT claim session will not be charged
  await expect(page.getByText('non sarà addebitata')).toHaveCount(0)

  // Verify correct Italian wording
  await expect(page.getByText('La seduta verrà registrata come non svolta. Eventuali importi già dovuti o penali restano invariati.')).toBeVisible()
  await expect(page.getByText('Situazione economica registrata:')).toBeVisible()
})

test('CORE #173: etichetta pagamento sintetico non espone il codice tecnico', () => {
  // Il vecchio Report aveva una colonna Metodo; nelle due dashboard approvate
  // il formatter resta necessario nei dettagli operativi che la utilizzano.
  const label=paymentMethodLabel('CC-MVP-POS-2f7eae6f7a09 Carta POS')
  expect(label).toBe('POS')
  expect(label).not.toContain('CC-MVP-POS-2f7eae6f7a09')
})

test('CORE #173 UAT-173-UX-DATE-POPOVER-CLIPPED: Popover calendario condiviso rimane allineato e interamente dentro i confini della modale e del viewport', async ({ page }, testInfo) => {
  const writes: { method: string; body: Record<string, unknown>; headers: Record<string, string> }[] = []
  await mockApi(page, writes, true, {}, { roles: ['CC Professional'] })
  await page.goto('./#Agenda')
  await page.getByRole('button', { name: 'Chiudi la mia giornata' }).first().click()
  const modal = page.locator('.modal')
  await expect(modal).toBeVisible()

  // Open calendar popover from DateInput in toolbar
  const trigger = modal.locator('.cc-date-trigger').first()
  await expect(trigger).toBeVisible()
  await trigger.click()

  const popover = modal.locator('.cc-date-popover')
  await expect(popover).toBeVisible()

  // Assert popover is within modal bounds on desktop (zero left clipping)
  const modalBox = await modal.boundingBox()
  const popoverBox = await popover.boundingBox()
  expect(modalBox).not.toBeNull()
  expect(popoverBox).not.toBeNull()
  if (modalBox && popoverBox) {
    expect(popoverBox.x).toBeGreaterThanOrEqual(modalBox.x)
    expect(popoverBox.x + popoverBox.width).toBeLessThanOrEqual(modalBox.x + modalBox.width)
  }

  // Save evidence screenshot
  await page.screenshot({ path: test.info().outputPath(`fixed-calendar-popover-${testInfo.project.name}.png`) })

  // Escape key closes popover and refocuses trigger
  await page.keyboard.press('Escape')
  await expect(popover).toHaveCount(0)

  // Re-open and test outside click closes popover
  await trigger.click()
  await expect(popover).toBeVisible()
  await page.locator('.modal-head').click({ position: { x: 5, y: 5 } })
  await expect(popover).toHaveCount(0)
})

test('CORE #173 UAT-173-UX-ECONOMIC-NOTE-READABILITY: Informativa economica su «Non svolta» ha classe dedicata, font 13px e contrasto elevato WCAG AAA', async ({ page }, testInfo) => {
  const writes: { method: string; body: Record<string, unknown>; headers: Record<string, string> }[] = []
  await mockApi(page, writes, true, {}, { roles: ['CC Professional'] })
  await page.goto('./#Agenda')
  await page.getByRole('button', { name: 'Chiudi la mia giornata' }).first().click()
  await expect(page.getByRole('heading', { name: 'Chiudi la mia giornata' })).toBeVisible()

  await page.getByRole('button', { name: 'Non svolta', exact: true }).click()

  const economicNote = page.locator('.day-closure-economic-note')
  await expect(economicNote).toBeVisible()

  const textElem = economicNote.locator('.economic-note-text')
  await expect(textElem).toBeVisible()
  await expect(textElem).toHaveText('La seduta verrà registrata come non svolta. Eventuali importi già dovuti o penali restano invariati.')

  const statusElem = economicNote.locator('.economic-note-status')
  await expect(statusElem).toBeVisible()
  await expect(statusElem).toContainText('Situazione economica registrata:')

  // Check computed styles
  const styles = await textElem.evaluate(el => {
    const cs = window.getComputedStyle(el)
    return { fontSize: cs.fontSize, color: cs.color }
  })
  expect(styles.fontSize).toBe('13px')
  expect(styles.color).toBe('rgb(51, 65, 85)') // #334155, contrast 9.90:1 against #f8fafc (WCAG AAA)

  // Capture screenshot of improved economic note
  if (testInfo.project.name === 'desktop') {
    await page.screenshot({ path: test.info().outputPath('fixed-economic-note-contrast-desktop.png') })
  }
})

test('CORE #173: Popover calendario su toolbar destra rimane allineato a destra senza fuoriuscire', async ({ page }, testInfo) => {
  await mockApi(page)
  await page.goto('./#Registro%20modifiche')
  await expect(page.locator('.panel-toolbar.audit-filters')).toBeVisible()

  const trigger = page.locator('.toolbar-right .cc-date-trigger').last()
  await expect(trigger).toBeVisible()
  await trigger.click()

  const popover = page.locator('.cc-date-popover')
  await expect(popover).toBeVisible()
  const popoverBox = await popover.boundingBox()
  const viewport = page.viewportSize()
  expect(popoverBox).not.toBeNull()
  expect(viewport).not.toBeNull()
  if (popoverBox && viewport) {
    const inputBox = await trigger.locator('..').boundingBox()
    expect(inputBox).not.toBeNull()
    if (inputBox && testInfo.project.name === 'desktop') {
      expect(Math.abs(popoverBox.x + popoverBox.width - inputBox.x - inputBox.width)).toBeLessThan(3)
    } else if (inputBox) {
      expect(Math.abs(popoverBox.x - inputBox.x)).toBeLessThan(3)
    }
    expect(popoverBox.x).toBeGreaterThanOrEqual(0)
    expect(popoverBox.x + popoverBox.width).toBeLessThanOrEqual(viewport.width + 5)
  }

  if (testInfo.project.name === 'desktop') {
    await page.screenshot({ path: testInfo.outputPath('calendario-toolbar.png') })
  }
})

test('AUDIT-06: UX-A06-01, UX-A06-02, UX-A06-06, UX-A06-11 Servizi, professionisti del centro e drawer', async ({ page }, testInfo) => {
  await mockApi(page)
  await page.route('**/api/method/centrochange_core.operations.workspace.bootstrap*', route => route.fulfill({ json: { message: { ...boot, services: [{ name: 'TYPE-P', cc_service_label: 'Seduta successiva', duration: 45, cc_price_snapshot: 44, cc_currency_snapshot: 'EUR' }] } } }))
  await page.goto('./')

  // UX-A06-06: Single center context badge in topbar
  const centerContext = page.locator('.center-selector.center-context')
  await expect(centerContext).toBeVisible()
  await expect(centerContext).toContainText('Centro A')

  await openSection(page, 'Servizi')
  await expect(page.getByRole('heading', { name: 'Servizi', exact:true })).toBeVisible()

  // The directory is available in Professionisti, never repeated below the catalog.
  await expect(page.getByRole('heading', { name: 'Professionisti del centro' })).toHaveCount(0)

  // Counter unfiltered
  await expect(page.locator('.panel-title p').first()).toContainText('1 servizio')

  // UX-A06-01: Empty search text & counter
  await page.getByRole('searchbox', { name: 'Cerca servizi' }).fill('servizio-non-esistente-xyz')
  await expect(page.getByText('Nessun servizio trovato')).toBeVisible()
  await expect(page.getByText('Modifica la ricerca o azzera i filtri.')).toBeVisible()
  await expect(page.locator('.panel-title p').first()).toContainText('0 di')

  // Clear search
  await page.getByRole('searchbox', { name: 'Cerca servizi' }).fill('')
  await expect(page.getByRole('row', { name: /^Seduta/ })).toBeVisible()

  // UX-A06-02: Open drawer and verify no duplicate title in detail-summary
  await page.getByRole('row', { name: /^Seduta/ }).click()
  const drawer = page.getByRole('dialog', { name: 'Seduta' })
  await expect(drawer).toBeVisible()
  // detail-summary has only Chip and Center, no redundant <h3>
  const summaryHeadings = drawer.locator('.detail-summary h3')
  await expect(summaryHeadings).toHaveCount(0)

  if (testInfo.project.name === 'desktop') {
    await page.screenshot({ path: test.info().outputPath('remediation-services-desktop.png') })
  } else {
    await page.screenshot({ path: test.info().outputPath('remediation-services-mobile.png') })
  }
  await drawer.getByRole('button', { name: 'Chiudi' }).click()
})

test('la seduta 45/44 si paga alla seduta e non alla prenotazione', async ({ page }) => {
  await mockApi(page, [], true, {}, { services: [{ name: 'SYNTHETIC-SESSION', cc_service_label: 'Seduta successiva', cc_service_item: 'ITEM-001', duration: 45, cc_price_snapshot: 44, cc_currency_snapshot: 'EUR' }] })
  await page.goto('./')
  await openSection(page, 'Agenda')
  await page.getByRole('button', { name: 'Nuova prenotazione', exact: true }).click()
  const summary = page.getByRole('dialog', { name: 'Nuova prenotazione' }).locator('.booking-summary-card')
  await expect(summary).toContainText('Tariffa della seduta (da pagare alla seduta):')
  await expect(summary).toContainText('44,00')
  await expect(summary).not.toContainText('Importo dovuto alla prenotazione')
})

test('AUDIT-06: UX-A06-04, UX-A06-08, UX-A06-09 Agenda prenotazione 24h, preview tariffa e breakdown pacchetto', async ({ page }, testInfo) => {
  await mockApi(page)
  await page.goto('./')
  await openSection(page, 'Agenda')

  await page.getByRole('button', { name: 'Nuova prenotazione', exact: true }).click()
  const modal = page.getByRole('dialog', { name: 'Nuova prenotazione' })
  await expect(modal).toBeVisible()

  // UX-A06-04: 24h Time24Input present with HH:mm format
  const timeInput = modal.getByPlaceholder('HH:mm')
  await expect(timeInput).toBeVisible()
  await expect(timeInput).toHaveValue('09:00')

  // UX-A06-08: Booking preview card shows service, duration, list price
  const summaryCard = modal.locator('.booking-summary-card')
  await expect(summaryCard).toBeVisible()
  await expect(summaryCard).toContainText('Durata:')
  await expect(summaryCard).toContainText('Prezzo di listino')

  // UX-A06-09: Select package and verify breakdown & accounting note
  const packageCombobox = modal.getByLabel('Pacchetto')
  await packageCombobox.click()
  const packageOption = page.getByRole('option', { name: /Pacchetto/ }).first()
  if (await packageOption.isVisible()) {
    await packageOption.click()
    const pkgBreakdown = modal.locator('.booking-package-card')
    await expect(pkgBreakdown).toBeVisible()
    await expect(pkgBreakdown).toContainText('Unità disponibili:')
    await expect(pkgBreakdown).toContainText('Unità da riservare: 1 seduta')
    await expect(pkgBreakdown).toContainText('Disponibilità residua prevista:')
    await expect(pkgBreakdown).toContainText('Una seduta resta riservata')
    await expect(pkgBreakdown).toContainText('Verrà scalata alla chiusura')
    await expect(summaryCard).toContainText('0,00')
  }

  if (testInfo.project.name === 'desktop') {
    await page.screenshot({ path: test.info().outputPath('remediation-booking-desktop.png') })
  } else {
    await page.screenshot({ path: test.info().outputPath('remediation-booking-mobile.png') })
  }
  await modal.getByRole('button', { name: 'Annulla' }).click()
})

test('AUDIT-06: UX-A06-10 Disponibilità ordinamento giorni canonici, raggruppamento e confronto orario', async ({ page }, testInfo) => {
  await mockApi(page)
  await page.goto('./')
  await openSection(page, 'Disponibilità')

  await expect(page.getByRole('heading', { name: 'Disponibilità' })).toBeVisible()
  const scheduleCard = page.locator('.schedule-card').first()
  await expect(scheduleCard).toBeVisible()

  // Open schedule editor
  await page.getByRole('button', { name: 'Modifica orario' }).click()
  const modal = page.getByRole('dialog', { name: 'Modifica disponibilità' })
  await expect(modal).toBeVisible()

  // UX-A06-10: Comparison card visible with high contrast
  const compCard = modal.locator('.schedule-comparison-card')
  await expect(compCard).toBeVisible()
  await expect(compCard).toContainText('Confronto orario settimanale:')
  await expect(compCard).toContainText('Orario precedente')
  await expect(compCard).toContainText('Nuovo orario proposto')

  if (testInfo.project.name === 'desktop') {
    await page.screenshot({ path: test.info().outputPath('remediation-availability-desktop.png') })
  } else {
    await page.screenshot({ path: test.info().outputPath('remediation-availability-mobile.png') })
  }
  await modal.getByRole('button', { name: 'Indietro' }).click()
})

test('AUDIT-06: UX-A06-03, UX-A06-05, UX-A06-07, UX-A06-12 Archivi, lessico, datepicker, autocomplete e modal review', async ({ page }, testInfo) => {
  await mockApi(page)
  await page.goto('./#Archivi')
  await expect(page.getByRole('heading', { name: 'Archivi' })).toBeVisible()

  // UX-A06-05: Plural check (1 scheda when count is 1)
  await expect(page.locator('.archive-panel .panel-title p')).toContainText('1 scheda')

  // Navigate to Modelli pacchetto and check UX-A06-12 (Numero di sedute incluse)
  await page.getByRole('button', { name: 'Modelli pacchetto' }).click()
  await expect(page.getByRole('columnheader', { name: 'Numero di sedute incluse' })).toBeVisible()

  // Navigate to Tariffe
  await page.getByRole('button', { name: 'Tariffe' }).click()
  await expect(page.getByRole('heading', { name: 'Tariffe' })).toBeVisible()

  // Open detail drawer and verify UX-A06-02 (no duplicate title in detail-summary)
  const rows = page.locator('.archive-panel tbody tr')
  await expect(rows.first()).toBeVisible()
  await rows.first().click()
  const drawer = page.getByRole('dialog')
  await expect(drawer).toBeVisible()
  await expect(drawer.locator('.detail-summary h3')).toHaveCount(0)

  // Open edit modal and verify review confirmation modal
  await drawer.getByRole('button', { name: /Modifica/ }).click()
  const editModal = page.getByRole('dialog', { name: /Modifica/ })
  await expect(editModal).toBeVisible()
  await editModal.getByRole('button', { name: /Rivedi modifica/ }).click()

  // Confirmation review modal
  const confirmModal = page.getByRole('dialog', { name: /Conferma modifica/ })
  await expect(confirmModal).toBeVisible()

  if (testInfo.project.name === 'desktop') {
    await page.screenshot({ path: test.info().outputPath('remediation-archivi-review-desktop.png') })
  } else {
    await page.screenshot({ path: test.info().outputPath('remediation-archivi-review-mobile.png') })
  }
  await confirmModal.getByRole('button', { name: 'Torna al form' }).click()
  await editModal.getByRole('button', { name: 'Annulla' }).click()
})

test('AUDIT-07: calcolo preavviso cancellazione Europe/Rome, DST e soglie esatte 48h', () => {
  // 1. Standard time vs DST in Europe/Rome
  const dStandard = parseRomeAppointmentUtcMs('2026-10-30', '09:00:00')
  expect(new Date(dStandard).toISOString()).toBe('2026-10-30T08:00:00.000Z')

  // Spring transition: 28 March (UTC+1) -> 30 March (UTC+2)
  const dSpringBefore = parseRomeAppointmentUtcMs('2026-03-28', '10:00:00')
  expect(new Date(dSpringBefore).toISOString()).toBe('2026-03-28T09:00:00.000Z')
  const dSpringAfter = parseRomeAppointmentUtcMs('2026-03-30', '10:00:00')
  expect(new Date(dSpringAfter).toISOString()).toBe('2026-03-30T08:00:00.000Z')

  // Autumn transition: 24 October (UTC+2) -> 26 October (UTC+1)
  const dAutumnBefore = parseRomeAppointmentUtcMs('2026-10-24', '10:00:00')
  expect(new Date(dAutumnBefore).toISOString()).toBe('2026-10-24T08:00:00.000Z')
  const dAutumnAfter = parseRomeAppointmentUtcMs('2026-10-26', '10:00:00')
  expect(new Date(dAutumnAfter).toISOString()).toBe('2026-10-26T09:00:00.000Z')

  // 2. Threshold tests (172800s = 48h)
  const appMs = parseRomeAppointmentUtcMs('2026-10-30', '10:00:00')

  // 47:59:59 (172799 seconds) -> Late
  const late = computeCancellationNotice('2026-10-30', '10:00:00', appMs - 172799 * 1000)
  expect(late.isTimely).toBe(false)
  expect(late.diffSeconds).toBe(172799)
  expect(late.noticeDisplay).toBe('47 ore e 59 min')

  // 48:00:00 (172800 seconds) -> Timely
  const exact = computeCancellationNotice('2026-10-30', '10:00:00', appMs - 172800 * 1000)
  expect(exact.isTimely).toBe(true)
  expect(exact.diffSeconds).toBe(172800)
  expect(exact.noticeDisplay).toBe('48 ore e 0 min')

  // 48:00:01 (172801 seconds) -> Timely
  const early = computeCancellationNotice('2026-10-30', '10:00:00', appMs - 172801 * 1000)
  expect(early.isTimely).toBe(true)
  expect(early.diffSeconds).toBe(172801)
  expect(early.noticeDisplay).toBe('48 ore e 0 min')

  // Past start time (<= 0)
  const past = computeCancellationNotice('2026-10-30', '10:00:00', appMs + 1000)
  expect(past.isTimely).toBe(false)
  expect(past.noticeDisplay).toBe('Orario di inizio già superato')

  // Less than 1 hour (< 3600s)
  const underHour = computeCancellationNotice('2026-10-30', '10:00:00', appMs - 1800 * 1000)
  expect(underHour.isTimely).toBe(false)
  expect(underHour.noticeDisplay).toBe('Meno di 1 ora')
})

test('AUDIT-07: form cancellazione mostra anteprima deterministica senza gergo interno', async ({ page }) => {
  await mockApi(page)
  await page.goto('./')
  await page.getByText('Paziente Sintetico').first().click()
  const drawer = page.getByRole('dialog', { name: 'Paziente Sintetico' })
  await expect(drawer).toBeVisible()

  await drawer.getByRole('button', { name: 'Cancella' }).click()
  const previewCard = drawer.locator('.cancellation-preview-card')
  await expect(previewCard).toBeVisible()

  await expect(previewCard).not.toContainText('(«Dovuto»)')
  await expect(previewCard).toContainText('Orario italiano.')
  await expect(previewCard).toContainText('quando confermi la cancellazione')
})

test('AUDIT-07: notifiche Direzione ripulite da gergo Notification Log in-app e spaziature corrette', async ({ page }) => {
  await mockApi(page)
  await page.route('**/api/method/centrochange_core.operations.notifications.inbox*', route => {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          message: {rows: [
            {
              name: 'CC-NOTIF-001',
              title: 'Sollecito pagamento',
              message: 'Prima di una seduta successiva è richiesta la verifica del pagamento. 120.00 EUR — scadenza 2026-10-15. Bonifico DEV simulato: CC SYNTHETIC BANK.',
              kind: 'PAYMENT_BLOCK',
              state: 'Enqueued',
              recipient: 'cc-http-uat0000001-a@example.invalid',
              channel: 'In-App',
              creation: '2026-10-27 10:00:00'
            }
          ], more:false}
        })
      })
  })

  await page.goto('./#Notifiche')
  const panel = page.locator('.panel').filter({ has: page.getByRole('heading', { name: 'Notifiche e comunicazioni interne' }) })
  await expect(panel).not.toContainText('Notification Log in-app')
  await expect(panel).toContainText('Avvisi nell’app, dal più recente.')

  await expect(panel).toContainText('15/10/2026. Coordinate per bonifico bancario del centro.')
  await expect(panel).not.toContainText('15/10/2026.Coordinate')
})

test('AUDIT-08: alias Dashboard apre Report approvato con aggregati e stato Non svolta', async ({page}) => {
  await mockApi(page)
  await mockApprovedReport(page,[
    approvedReportRow({name:'APP-SVOLTA',patient_name:'Paziente Alfa',operational_payment:{state:'Saldata',remaining_cents:0}}),
    approvedReportRow({name:'APP-NOSHOW',patient_name:'Paziente Beta',cc_performed:0,cc_closure_state:'Closed',operational_payment:{state:'Non dovuto',remaining_cents:0}})
  ],8000,0)
  await page.goto('./#Dashboard')
  await expect(page.getByRole('heading',{name:'Report professionista'})).toBeVisible()
  await expect(page.locator('.metric-card').filter({hasText:'Sedute totali'})).toContainText('2')
  await expect(page.locator('.metric-card').filter({hasText:'Sedute svolte'})).toContainText('1')
  const table=page.locator('.report-approved-table')
  await expect(table.getByText('Svolta',{exact:true})).toBeVisible()
  await expect(table.getByText('Non svolta',{exact:true})).toBeVisible()
  await expect(table.getByText('Non dovuto',{exact:true})).toBeVisible()
  await expect(page.getByRole('button',{name:'Analisi avanzata'})).toHaveCount(0)
})

test('AUDIT-08: esportazione Report professionista rispetta filtro e validità del periodo', async ({page}) => {
  await mockApi(page)
  await page.goto('./#Report')
  const csv=page.locator('.heading-action a').filter({hasText:'Esporta CSV'})
  await expect(csv).toHaveAttribute('href',/finance\.report_dashboard\.professional_export/)
  await page.getByRole('combobox',{name:'Professionista',exact:true}).selectOption('PR-001')
  await expect(csv).toHaveAttribute('href',/practitioner=PR-001/)
  const start=page.getByRole('textbox',{name:'data iniziale (GG/MM/AAAA)'})
  await start.fill('29/02/2025')
  await expect(csv).toHaveAttribute('aria-disabled','true')
  await expect(page.getByText(/Inserisci un periodo valido/)).toBeVisible()
})

test('ISSUE-156: card apre pagamenti, registra un parziale e rettifica nella posizione paziente', async ({page})=>{
  const writes:{method:string;body:Record<string,unknown>;headers:Record<string,string>}[]=[]
  await mockApi(page,writes)
  await page.route('**/api/method/centrochange_core.finance.patient_billing.position*',route=>{
    const posted=writes.some(w=>w.method.endsWith('patient_billing.process'))
    const reversed=writes.some(w=>w.method.endsWith('operational_receipts.reverse'))
    const receipt={name:'R1',date:today,mode_of_payment:'POS',amount:100,center:'CENTRO-A',reason:'Incasso sintetico',allocations:[{appointment:'APP-1',appointment_date:today,service_label:'Seduta sintetica',cents:5000}],reversed}
    return route.fulfill({json:{message:billingPosition([88,88],posted&&!reversed?50:0,posted?[receipt]:[])}})
  })
  await page.goto('./#Agenda')
  await page.locator('.week-event').first().click()
  await page.getByRole('button',{name:/Apri pagamenti e fatture/}).click()
  const panel=page.getByRole('region',{name:'Posizione pagamenti del paziente'})
  for(const name of ['APP-1','APP-2']){
    await panel.getByLabel('Seleziona '+name).check()
    await panel.getByLabel('Importo da incassare (€)').last().fill('50')
  }
  await panel.getByLabel('Metodo di pagamento').selectOption('POS')
  await panel.getByLabel('Causale').fill('Incasso sintetico')
  await panel.getByRole('button',{name:'Registra pagamento',exact:true}).click()
  await expect(panel.locator('.billing-balance')).toContainText('2 sedute da saldare')
  await expect(panel.locator('.billing-balance strong')).toContainText('76,00')
  expect(writes.find(w=>w.method.endsWith('patient_billing.process'))?.body.allocations).toEqual([{appointment:'APP-1',amount:50},{appointment:'APP-2',amount:50}])
  await panel.locator('details summary').click()
  await panel.getByRole('button',{name:'Correggi pagamento'}).click()
  await panel.getByLabel('Causale').fill('Rettifica sintetica')
  await panel.getByRole('button',{name:'Conferma rettifica'}).click()
  await expect(panel.locator('.billing-balance')).toContainText('2 sedute da saldare')
  await expect(panel.locator('.billing-balance strong')).toContainText('176,00')
  expect(writes.find(w=>w.method.endsWith('operational_receipts.reverse'))?.body.receipt).toBe('R1')

})

test('Notifiche Manager mostrano gli esiti pendenti per professionista senza dati paziente', async ({ page }) => {
  await mockApi(page)
  await page.route('**/api/method/centrochange_core.operations.notifications.pending_outcomes*', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ message: [{ date: '2026-11-05', practitioner: 'PR-001', practitioner_name: 'Dott.ssa Rossi', count: 2 }] }) }))
  await page.goto('./#Notifiche')
  const alerts = page.getByRole('region', { name: 'Esiti da verificare' })
  await expect(alerts).toContainText('Dott.ssa Rossi')
  await expect(alerts).toContainText('2 sedute senza esito')
  await expect(alerts.getByRole('button', { name: 'Apri situazione' })).toBeVisible()
})

test('dashboard report: viste, filtri e saldo parziale', async ({ page }) => {
  await mockApi(page, [], true, {}, { roles: ['CC Manager'] })
  await page.route('**/api/method/centrochange_core.finance.report_dashboard.professional*', route => {
    const u = new URL(route.request().url())
    const state = u.searchParams.get('payment_state') || 'Tutti'
    const appointment = { name:'APP-SYN', patient_name:'Persona sintetica', practitioner_name:'Professionista sintetico', appointment_date:'2026-11-04', appointment_time:'09:00', cc_performed:1, cc_price_snapshot:44, operational_payment:{state:'Parziale',remaining_cents:2400} }
    const appointments = state === 'Tutti' || state === 'Parziale' ? [appointment] : []
    return route.fulfill({contentType:'application/json',body:JSON.stringify({message:{appointments,total:appointments.length,cash_cents:2000,remaining_cents:appointments.length?2400:0}})})
  })
  await page.goto('./#Report')
  await expect(page.getByRole('heading', {name:'Report professionista'})).toBeVisible()
  await expect(page.getByText('Persona sintetica')).toBeVisible()
  await page.screenshot({path:`/tmp/cc156-report-prof-${test.info().project.name}.png`,fullPage:true})
  await page.getByLabel('Stato pagamento').selectOption('Parziale')
  await expect(page.getByText('Persona sintetica')).toBeVisible()
  await expect(page.getByRole('link',{name:'Esporta CSV'})).toHaveAttribute('href', /payment_state=Parziale/)
  await page.getByRole('button', {name:'Report intestatari'}).click()
  await expect(page.getByRole('heading', {name:'Report intestatari'}).first()).toBeVisible()
  await page.screenshot({path:`/tmp/cc156-report-client-${test.info().project.name}.png`,fullPage:true})
  await page.getByRole('button', {name:'Report professionista'}).click()
  await expect(page.getByText('Persona sintetica')).toBeVisible()
})

test('dashboard report: stato vuoto senza overflow anche tablet', async ({page}) => {
  await mockApi(page, [], true, {}, {roles:['CC Manager']})
  await page.route('**/api/method/centrochange_core.finance.report_dashboard.professional*', route => route.fulfill({contentType:'application/json',body:JSON.stringify({message:{appointments:[],total:0,cash_cents:0,remaining_cents:0}})}))
  await page.route('**/api/method/centrochange_core.finance.patient_reporting.patient_view*', route => route.fulfill({contentType:'application/json',body:JSON.stringify({message:{rows:[]}})}))
  await page.setViewportSize({width:768,height:1024})
  await page.goto('./#Report')
  await expect(page.getByText('Nessuna seduta nel periodo')).toBeVisible()
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.getByRole('button',{name:'Report intestatari'}).click()
  await expect(page.getByText('Nessun dato nel periodo.').first()).toBeVisible()
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('dashboard report: commercialista accede solo al report cliente', async ({page}) => {
  await mockApi(page, [], true, {}, {}, null, {can_write:false,is_manager:false}, false)
  await page.goto('./#Report')
  await expect(page.getByRole('heading',{name:'Report intestatari'}).first()).toBeVisible()
  await expect(page.getByRole('button',{name:'Report professionista'})).toHaveCount(0)
  await expect(page.getByRole('button',{name:'Pazienti',exact:true})).toHaveCount(0)
})

test('Nuovo professionista non richiede reparto o qualifica', async ({page}) => {
  await mockApi(page)
  await page.goto('./#Professionisti')
  await page.getByRole('button', {name:'Nuovo professionista'}).click()
  const dialog=page.getByRole('dialog', {name:'Nuovo professionista'})
  await expect(dialog.getByLabel('Reparto')).toHaveCount(0)
  await expect(dialog.getByLabel('Qualifica')).toHaveCount(0)
  await expect(dialog.getByLabel('Email personale iniziale (contatto e accesso)')).toBeVisible()
})

test('Qualità Premium: cambio di passo, ordine degli orari e validazione italiana', async ({page}) => {
  await mockApi(page)
  await page.route('**/api/method/centrochange_core.scheduling.public_booking.available_slots*', route => route.fulfill({
    json: { message: { mode: 'sede', route: 'Marco', duration: 20, price: 0, currency: 'EUR',
      slots: [{ date: '2026-12-15', time: '14:00:00' }, { date: '2026-12-15', time: '9:00:00' }] } }
  }))
  await page.goto('./public.html')
  await page.getByRole('radio', {name: /^In sede/}).check()
  await page.getByRole('button', {name: 'Continua'}).click()
  await expect(page.getByRole('heading', {level: 1})).toBeFocused()
  await page.getByRole('radio', {name: /Marco/}).check()
  await page.getByRole('button', {name: 'Continua'}).click()
  await page.getByRole('button', {name: 'Cerca disponibilità'}).click()
  const hours = page.getByRole('radiogroup', {name: 'Orari disponibili'}).getByRole('radio')
  await expect(hours.first()).toHaveAccessibleName(/09:00/)
  await hours.first().check()
  await page.getByRole('button', {name: 'Continua'}).click()
  const title = page.getByRole('heading', {level: 1})
  await expect(title).toBeFocused()
  await expect(title).toBeInViewport()
  await page.getByRole('button', {name: 'Conferma primo incontro'}).click()
  const first = page.getByRole('textbox', {name: /^Nome/})
  await expect(first).toBeFocused()
  expect(await first.evaluate(el => (el as HTMLInputElement).validationMessage)).toContain('Compila')
})

test('Qualità Premium: una risposta illeggibile o tecnica non conferma la ricerca', async ({page}) => {
  await mockApi(page)
  await page.goto('./public.html')
  await page.getByRole('radio', {name: /^Online/}).check()
  await page.getByRole('button', {name: 'Continua'}).click()
  await page.getByRole('radio', {name: /Marco/}).check()
  await page.getByRole('button', {name: 'Continua'}).click()
  const url = '**/api/method/centrochange_core.scheduling.public_booking.available_slots*'
  const button = page.getByRole('button', {name: 'Cerca disponibilità'})
  await page.route(url, route => route.fulfill({ status: 500, json: {
    exc_type: 'ValidationError', _server_messages: JSON.stringify([JSON.stringify({message: '<b>Payment Entry</b> exception in frappe.db'})]) } }))
  await button.click()
  await expect(page.getByRole('alert')).toHaveText('Operazione non riuscita. Verifica i dati e riprova.')
  await page.route(url, route => route.fulfill({ status: 200, contentType: 'text/html', body: 'Gateway response' }))
  await button.click()
  await expect(page.getByRole('alert')).toContainText('Risposta non disponibile')
  await expect(page.getByRole('button', {name:'Continua'})).toBeDisabled()
})

test('documenti unificati anche in sola lettura, senza bilancio o libro giornale', async ({page}) => {
  await mockApi(page, [], true, {}, {}, null, {can_write:false,is_manager:false}, false)
  await page.goto('./#Amministrazione')
  await page.getByRole('tab',{name:'Esportazioni'}).click()
  await expect(page.getByRole('tab',{name:'Impostazioni'})).toHaveCount(0)
  const links = page.getByRole('link',{name:/· CSV/})
  await expect(links).toHaveCount(4)
  await expect(page.getByText(/Libro giornale|Bilancio di verifica/)).toHaveCount(0)
  const names = ['sales','purchases','payments','receivables']
  for (const [i,name] of names.entries()) {
    const url = new URL(await links.nth(i).getAttribute('href') || '',page.url())
    expect(url.searchParams.get('center')).toEqual('CENTRO-A')
    expect(url.searchParams.get('register')).toEqual(name)
    expect(url.searchParams.get('company_view')).toBe('1')
    expect(url.searchParams.get('start')).toMatch(/-01$/)
    expect(url.searchParams.has('company')).toBeFalsy()
  }
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy()
})

test('profilo locale collega un fornitore verificato ai compensi', async ({page})=>{
  await mockApi(page)
  await page.route('**/centrochange_core.finance.reporting.bootstrap*',route=>route.fulfill({json:{message:{
    ...financeBoot,suppliers:[{name:'SUP-001',supplier_name:'Fornitore di prova'}]
  }}}))
  await page.route('**/centrochange_core.finance.compensation.summary*',route=>route.fulfill({json:{message:{
    can_write:true,can_map_supplier:true,existing_supplier_only:true,sessions:[],totals:{},rules:[],statements:[],invoice_options:[]
  }}}))
  await page.goto('./#Amministrazione')
  await page.getByRole('tab',{name:'Compensi professionisti'}).click()
  await chooseCombo(page,'Professionista','PR-001')
  const link=page.getByRole('button',{name:'Collega fornitore'})
  await expect(link).toBeDisabled()
  await chooseCombo(page,'Fornitore verificato','SUP-001')
  const req=page.waitForRequest(r=>r.url().endsWith('finance.bridge.map_practitioner'))
  await link.click()
  expect((await req).postDataJSON()).toMatchObject({supplier:'SUP-001',practitioner:'PR-001'})
})

test('modelli email gestionali, anteprima, salvataggio e storico',async({page},testInfo)=>{
  await mockApi(page)
  const model={can_simulate:true,kind:'reminder',title:'Promemoria appuntamento',variables:['data','ora'],body:'Seduta del [[data]] alle [[ora]]',version:''}
  let saved=false
  await page.route('**/centrochange_core.operations.mail_templates.*',route=>{
    const action=new URL(route.request().url()).pathname.split('.').pop()
    if(action==='catalog')return route.fulfill({json:{message:[model]}})
    if(action==='history')return route.fulfill({json:{message:saved?[{reason:'Testo più breve',event_time:'2026-12-16'}]:[]}})
    expect(route.request().headers()['x-frappe-csrf-token']).toBe('synthetic-test-token')
    const body=route.request().postDataJSON()
    expect(body.kind).toBe('reminder')
    if(action==='preview')return route.fulfill({json:{message:'Visita del 18/12/2026 alle 15:30'}})
    if(action==='simulate'){
      expect(body.version).toBe('v2')
      return route.fulfill({json:{message:{replay:false}}})
    }
    expect(action).toBe('save')
    expect(body).toMatchObject({body:'Visita del [[data]] alle [[ora]]',version:'',reason:'Testo più breve'})
    saved=true
    return route.fulfill({json:{message:{...model,body:body.body,version:'v2'}}})
  })
  await page.goto('./#Notifiche')
  await page.getByRole('button',{name:'Gestisci modelli email'}).click()
  const modal=page.getByRole('dialog',{name:'Modelli email'})
  await modal.getByLabel('Testo del modello').fill('Visita del [[data]] alle [[ora]]')
  await modal.getByRole('button',{name:'Anteprima email'}).click()
  await expect(modal.getByText('Visita del 18/12/2026 alle 15:30')).toBeVisible()
  await modal.getByLabel('Motivo della modifica').fill('Testo più breve')
  await modal.getByRole('button',{name:'Salva modello'}).click()
  await expect(modal.getByText('Modello salvato.')).toBeVisible()
  await expect(modal.getByText(/16\/12\/2026 · Testo più breve/)).toBeVisible()
  await modal.getByRole('button',{name:'Registra simulazione'}).click()
  await expect(modal.getByText('Simulazione registrata senza invio.')).toBeVisible()
  await modal.screenshot({path:testInfo.outputPath('modelli.png')})
  await page.keyboard.press('Escape')
  await expect(modal).toHaveCount(0)
})

test('controlli fiscali sulla fattura senza invio',async({page})=>{
  await mockApi(page)
  await page.goto('./#Amministrazione')
  await page.getByRole('tab',{name:'Fatture emesse'}).click()
  await page.getByText('INV-001',{exact:true}).click()
  await page.getByRole('button',{name:'Verifica dati fiscali'}).click()
  await expect(page.getByText(/Preferenza TS da acquisire/)).toBeVisible()
  await expect(page.getByText(/Nessuna trasmissione attiva/)).toBeVisible()
  await expect(page.getByRole('link',{name:'PDF e stampa'})).toHaveAttribute('href',/documents.pdf.*INV-001/)
})

test('storico in agenda, pagine visibili e ripresa dopo errore',async({page})=>{
  await mockApi(page)
  let failed=false
  await page.route('**/api/method/centrochange_core.operations.workspace.patient_history*',route=>{
    const params=new URL(route.request().url()).searchParams
    const current=Number(params.get('page'))
    expect(params.get('page_length')).toBe('25')
    if(current===2&&!failed){
      failed=true
      return route.fulfill({status:503,json:{message:'Interruzione di prova'}})
    }
    const row={...appointment,cc_service_label:current===2?'Seduta precedente':'Seduta recente'}
    return route.fulfill({json:{message:{appointments:[row],page:current,total_pages:2,packages:[]}}})
  })
  await page.goto('./#Agenda')
  await page.locator('.week-event').first().click()
  const drawer=page.getByRole('dialog')
  await drawer.getByRole('tab',{name:'Storico'}).click()
  await expect(drawer.getByText('Pagina 1 di 2')).toBeVisible()
  await drawer.getByRole('button',{name:'Successiva'}).click()
  await drawer.getByRole('button',{name:'Riprova'}).click()
  await expect(drawer.getByText('Pagina 2 di 2')).toBeVisible()
  await expect(drawer.getByText(/Seduta precedente/)).toBeVisible()
  await expect(drawer.getByRole('button',{name:'Successiva'})).toBeDisabled()
  await drawer.getByRole('button',{name:'Precedente'}).click()
  await expect(drawer.getByText('Pagina 1 di 2')).toBeVisible()
})

test('V1 tastiera e nomi accessibili nelle aree gestionali e nei pannelli Finance', async ({page},info) => {
  test.setTimeout(100_000)
  await mockApi(page)
  await page.goto('./#Agenda')
  const failures:string[]=[]
  const counts:Record<string,number>={}
  const session=await page.context().newCDPSession(page)
  const controls=new Set(['link','button','checkbox','combobox','radio','searchbox','spinbutton','switch','tab','textbox'])
  async function check(area:string) {
    await expect(page.getByRole('heading',{level:1})).toBeVisible()
    await expect(page.locator('.panel-loading')).toHaveCount(0)
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    const tree=await session.send('Accessibility.getFullAXTree')
    const interactive=tree.nodes.filter(n=>!n.ignored && controls.has(n.role?.value))
    counts[area]=interactive.length
    expect(interactive.length).toBeGreaterThan(0)
    for (const n of interactive) {
      if (!String(n.name?.value || '').trim()) failures.push(area+' / '+String(n.role?.value))
    }
  }
  for(const area of ['Agenda','Pazienti','Professionisti','Servizi','Sedi','Disponibilità','Report',
      'Archivi','Gestione accessi','Registro modifiche','Notifiche','Amministrazione']){
    if(area!=='Agenda') await openSection(page,area)
    await check(area)
  }
  const tabs=page.getByRole('tablist',{name:'Amministrazione'}).getByRole('tab')
  await expect(tabs).toHaveCount(10)
  await tabs.first().focus()
  for(let i=0;i<10;i++){
    const tab=tabs.nth(i)
    await expect(tab).toBeFocused()
    await expect(tab).toHaveAttribute('aria-selected','true')
    const label=await tab.innerText()
    await expect(page.getByRole('tabpanel',{name:label,exact:true})).toBeVisible()
    await check('Amministrazione / '+label)
    await page.keyboard.press('ArrowRight')
  }
  await expect(tabs.first()).toBeFocused()
  for(const [key,i] of [['End',9],['Home',0],['ArrowLeft',9]] as const){
    await page.keyboard.press(key)
    await expect(tabs.nth(i)).toBeFocused()
  }
  await info.attach('controlli',{body:JSON.stringify(counts),contentType:'application/json'})
  expect(failures).toEqual([])
})

test('V1 tastiera e titolo della pagina personale dei compensi', async ({page})=>{
  await mockApi(page, [], false, {}, {roles:['CC Professional']})
  await page.goto('./#I%20miei%20compensi')
  await expect(page.getByRole('heading',{level:1,name:'I miei compensi'})).toBeVisible()
  await expect(page.locator('main h1')).toHaveCount(1)
  await expect(page.getByRole('heading',{level:3,name:'Prospetti e fatture'})).toBeVisible()
  for (const name of ['Modifica compenso','Autorizza selezione','Rinvia selezione']) {
    await expect(page.getByRole('button',{name,exact:true})).toHaveCount(0)
  }
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
})

test('V1 dialoghi: tastiera, campi obbligatori, errore server e ritorno al comando', async ({page},info)=>{
  await mockApi(page)
  await page.route('**/api/method/centrochange_core.operations.profiles.patient_creation_options*',
    route=>route.fulfill({json:{message:{genders:['Female']}}}))
  await page.route('**/api/method/centrochange_core.operations.workspace.create_patient',
    route=>route.fulfill({status:403,json:{exc_type:'PermissionError'}}))
  await page.goto('./#Pazienti')
  const launch=page.getByRole('button',{name:'Nuovo paziente'})
  await launch.press('Enter')
  const dialog=page.getByRole('dialog',{name:'Nuovo paziente'})
  const close=dialog.getByRole('button',{name:'Chiudi'})
  const submit=dialog.getByRole('button',{name:'Crea paziente'})
  await expect(close).toBeFocused()
  await expect(submit).toBeEnabled()
  await page.keyboard.press('Shift+Tab')
  await expect(submit).toBeFocused()
  await page.keyboard.press('Enter')
  const first=dialog.getByLabel(/^Nome/)
  await expect(first).toBeFocused()
  await first.fill('SYNTHETIC Prova')
  await dialog.getByLabel('Sesso anagrafico').selectOption('Female')
  await dialog.getByLabel('Identificativo sintetico').fill('SYNTHETIC-ROLLBACK')
  await dialog.getByLabel('Motivo').fill('Prova di accesso')
  await submit.press('Enter')
  const alert=dialog.getByRole('alert')
  await expect(alert).toBeVisible()
  await expect(alert).toBeFocused()
  await expect(first).toHaveValue('SYNTHETIC Prova')
  expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth && el.getBoundingClientRect().right<=innerWidth)).toBe(true)
  await page.screenshot({path:info.outputPath('dialogo.png')})
  // A failed site load leaves only Close and a non-tabbable alert after it.
  await dialog.evaluate(el => {
    for (const item of el.querySelectorAll<HTMLElement>('button,input,textarea,select,a,[tabindex]')) {
      if (item !== el.querySelector('button')) item.tabIndex = -1
    }
  })
  await page.keyboard.press('Tab')
  await expect(close).toBeFocused()
  await alert.focus()
  await page.keyboard.press('Shift+Tab')
  await expect(close).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(launch).toBeFocused()
})

test('V1 dialoghi: il calendario interno non interrompe il ciclo di tabulazione',async ({page})=>{
  await mockApi(page)
  await page.goto('./#Agenda')
  const launch=page.getByRole('button',{name:'Nuova prenotazione',exact:true}).first()
  await launch.click()
  const modal=page.getByRole('dialog',{name:'Nuova prenotazione'})
  const trigger=modal.getByRole('button',{name:/Apri calendario/}).first()
  await trigger.click()
  await expect(modal.getByRole('dialog')).toBeVisible()
  const close=modal.getByRole('button',{name:'Chiudi',exact:true})
  await close.focus()
  await page.keyboard.press('Shift+Tab')
  expect(await modal.evaluate(node=>node.contains(document.activeElement))).toBe(true)
  await trigger.focus()
  await page.keyboard.press('Escape')
  await expect(modal.getByRole('dialog')).toHaveCount(0)
  await expect(trigger).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(modal).toHaveCount(0)
  await expect(launch).toBeFocused()
})

test('Amministrazione apre tutte le sedi dal vecchio link e usa la sede della fattura per il PDF', async ({page})=>{
  await mockApi(page)
  const centers=[{name:'CENTRO-A',branch:'Sede A'},{name:'CENTRO-B',branch:'Sede B'}]
  await page.route('**/centrochange_core.finance.reporting.bootstrap*',route=>route.fulfill({json:{message:{...financeBoot,centers}}}))
  const dashboard=page.waitForRequest(r=>r.url().includes('finance.economics.dashboard'))
  await page.goto('./#Finanza')
  expect(new URL((await dashboard).url()).searchParams.get('center')).toBe('*')
  await expect(page.locator('.topbar .center-selector')).toHaveCount(0)
  await expect(page.getByRole('heading',{name:'Amministrazione'})).toBeVisible()
  await page.route('**/centrochange_core.finance.reporting.records*',route=>route.fulfill({json:{message:{rows:[{cc_center:'CENTRO-B',name:'FAT-B',docstatus:1,grand_total:44}],has_more:false}}}))
  const records=page.waitForRequest(r=>r.url().includes('finance.reporting.records'))
  await page.getByRole('tab',{name:'Fatture emesse'}).click()
  expect(new URL((await records).url()).searchParams.get('company_view')).toBe('1')
  await page.getByText('FAT-B',{exact:true}).click()
  await expect(page.getByRole('link',{name:'PDF e stampa'})).toHaveAttribute('href',/center=CENTRO-B/)
})

test('registri mensili · gennaio, saldi, documenti, cambio anno e periodo condiviso', async ({page},info)=>{
  await mockApi(page)
  const docs=[
    {name:'3/2026',party_label:'Giulia Verdi',grand_total:80,outstanding_amount:0,settlement:'paid',posting_date:'2026-01-30'},
    {name:'2/2026',party_label:'Paolo Bianchi',grand_total:44,outstanding_amount:20,settlement:'partial',posting_date:'2026-01-20'},
    {name:'1/2026',party_label:'Marta Rossi',grand_total:44,outstanding_amount:44,settlement:'open',posting_date:'2026-01-02'}
  ].map(r=>({...r,cc_center:'CENTRO-B',docstatus:1}))
  await page.route('**/centrochange_core.finance.reporting.records*',route=>{
    const params=new URL(route.request().url()).searchParams
    const rows=docs.filter(r=>r.posting_date>=params.get('from_date')! && r.posting_date<=params.get('to_date')!
      && (params.get('settlement')==='all'||r.settlement===params.get('settlement')))
    return route.fulfill({json:{message:{rows,has_more:false,summary:{count:rows.length,matches:rows.length,
      printable:rows.length,settled:rows.reduce((n,r)=>n+r.grand_total-r.outstanding_amount,0),total:rows.reduce((n,r)=>n+r.grand_total,0),due:rows.reduce((n,r)=>n+r.outstanding_amount,0)}}}})
  })
  await page.goto('./#Amministrazione')
  await page.getByRole('tab',{name:'Fatture emesse'}).click()
  const month=page.getByLabel('Mese',{exact:true}),year=page.getByLabel('Anno',{exact:true})
  await year.selectOption('2026')
  await month.selectOption('1')
  const panel=page.getByRole('tabpanel')
  await expect(panel.locator('tbody tr')).toHaveCount(3)
  await expect(panel.locator('.register-summary')).toContainText('168,00')
  await expect(panel.locator('.register-summary')).toContainText('64,00')
  await expect(panel.locator('.register-summary')).toContainText('104,00')
  await expect(panel.getByRole('link',{name:'Apri PDF'}).first()).toHaveAttribute('href',/center=CENTRO-B/)
  await expect(panel.getByRole('link',{name:'Scarica PDF (3)'})).toHaveAttribute('href',/download=pdf/)
  await expect(panel.getByRole('link',{name:'Scarica Excel'})).toHaveAttribute('href',/from_date=2026-01-01.*to_date=2026-01-31.*download=xlsx/)
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy()
  await page.screenshot({path:info.outputPath('gennaio.png'),fullPage:true,scale:'css'})
  await panel.getByRole('combobox',{name:'Stato',exact:true}).selectOption('partial')
  await expect(panel.locator('tbody tr')).toHaveCount(1)
  await expect(panel.locator('tbody')).toContainText('Paolo Bianchi')
  await expect(panel.locator('.register-summary')).toContainText('20,00')
  await page.getByRole('button',{name:'Mese precedente'}).click()
  await expect(year).toHaveValue('2025')
  await expect(month).toHaveValue('12')
  await expect(panel.getByText('Nessuna fattura emessa per questa ricerca')).toBeVisible()
  await page.getByRole('button',{name:'Mese successivo'}).click()
  const incoming=page.waitForRequest(r=>r.url().includes('finance.incoming.workspace'))
  await page.getByRole('tab',{name:'Fatture ricevute'}).click()
  expect(new URL((await incoming).url()).searchParams.get('from_date')).toBe('2026-01-01')
  await page.getByRole('button',{name:'Scegli date'}).click()
  await page.locator('.register-period .date-input').first().fill('01/02/2026')
  const apply=page.getByRole('button',{name:'Applica',exact:true})
  await expect(apply).toBeDisabled()
  await page.locator('.register-period .date-input').last().fill('10/02/2026')
  await apply.click()
  const expenses=page.waitForRequest(r=>r.url().includes('finance.economics.dashboard'))
  await page.getByRole('tab',{name:'Spese'}).click()
  const params=new URL((await expenses).url()).searchParams
  expect([params.get('start'),params.get('end')]).toEqual(['2026-02-01','2026-02-10'])
  await page.getByRole('tab',{name:'Esportazioni'}).click()
  await expect(page.getByRole('link',{name:/Fatture ricevute · CSV/})).toHaveAttribute('href',/start=2026-02-01.*end=2026-02-10/)
})

test('registri mensili · fattura ricevuta parziale e originali senza data',async({page},info)=>{
  await mockApi(page)
  await page.route('**/centrochange_core.finance.incoming.workspace*',route=>{
    const undated=new URL(route.request().url()).searchParams.get('undated')==='1'
    const rows=undated?[{name:'ORIG',state:'Needs Document Details',settlement:'review'}]:
      [{name:'IN-1',invoice_date:'2026-01-15',invoice_number:'15/A',issuer_name:'Studio Demo',issuer_kind:'external',
         total:100,native:{grand_total:100,outstanding_amount:60},settlement:'partial',state:'Submitted'}]
    return route.fulfill({json:{message:{rows,has_more:false,summary:{count:undated?0:1,matches:1,
      printable:0,settled:undated?0:40,total:undated?0:100,due:undated?0:60}}}})
  })
  await page.goto('./#Amministrazione')
  await page.getByRole('tab',{name:'Fatture ricevute'}).click()
  await page.getByLabel('Anno',{exact:true}).selectOption('2026')
  await page.getByLabel('Mese',{exact:true}).selectOption('1')
  await expect(page.locator('.register-summary')).toContainText('60,00')
  await expect(page.locator('.register-table')).toContainText('Parziale')
  await page.screenshot({path:info.outputPath('ricevute.png'),fullPage:true,scale:'css'})
  await page.getByLabel(/Mostra solo documenti senza data/).check()
  await expect(page.getByRole('button',{name:'Originale da verificare'})).toBeVisible()
  await expect(page.locator('.register-table')).toContainText('Da trascrivere')
  await expect(page.locator('.register-summary')).not.toContainText('60,00')
})

test('promemoria di prova per il centro, aggiornamento e conflitto',async({page},testInfo)=>{
  await mockApi(page)
  const model={kind:'reminder',title:'Promemoria appuntamento',variables:['data','ora'],
    body:'Seduta del [[data]] alle [[ora]]',version:'',trigger:'Per appuntamenti futuri con un recapito di prova.',reminder_hours:'0'}
  await page.route('**/centrochange_core.operations.mail_templates.catalog*',route=>route.fulfill({json:{message:[model]}}))
  await page.route('**/centrochange_core.operations.mail_templates.history*',route=>route.fulfill({json:{message:[]}}))
  await page.route('**/centrochange_core.operations.mail_events.configure_reminder',route=>{
    expect(route.request().headers()['x-frappe-csrf-token']).toBe('synthetic-test-token')
    const body=route.request().postDataJSON()
    if(body.value==='24'){
      expect(body.previous).toBe('72')
      return route.fulfill({status:409,json:{message:'Aggiorna'}})
    }
    expect(body).toMatchObject({previous:'0',value:'72'})
    return route.fulfill({json:{message:'72'}})
  })
  await page.goto('./#Notifiche')
  await page.getByRole('button',{name:'Gestisci modelli email'}).click()
  const modal=page.getByRole('dialog',{name:'Modelli email'})
  const control=modal.getByLabel('Quando preparare il promemoria')
  await expect(control).toHaveValue('0')
  await control.selectOption('72')
  await expect(modal.getByText(/Promemoria aggiornato/)).toBeVisible()
  await expect(control).toHaveValue('72')
  await modal.screenshot({path:testInfo.outputPath('promemoria.png')})
  await control.selectOption('24')
  await expect(modal.getByRole('alert')).toBeVisible()
  await expect(control).toHaveValue('72')
})

test('email sulla fattura solo su richiesta, senza duplicati',async({page},testInfo)=>{
  await mockApi(page)
  let calls=0
  await page.route('**/centrochange_core.finance.documents.detail*',route=>
    route.fulfill({json:{message:{sessions:[],payments:[],can_simulate_mail:true}}}))
  await page.route('**/centrochange_core.operations.mail_events.invoice',route=>{
    expect(route.request().headers()['x-frappe-csrf-token']).toBe('synthetic-test-token')
    expect(route.request().postDataJSON().name).toBe('INV-001')
    return route.fulfill({json:{message:{replay:calls++>0}}})
  })
  await page.goto('./#Amministrazione')
  await page.getByRole('tab',{name:'Fatture emesse'}).click()
  for(let i=0;i<2;i++){
    await page.getByText('INV-001',{exact:true}).click()
    const dialog=page.getByRole('dialog')
    const simulate=dialog.getByRole('button',{name:'Simula email sulla fattura'})
    await expect(simulate).toBeEnabled()
    expect(calls).toBe(i)
    await simulate.click()
    await expect(dialog.getByText(i?/Email già simulata/:/Email simulata senza allegati/)).toBeVisible()
    await expect(simulate).toBeDisabled()
    if(!i)await dialog.screenshot({path:testInfo.outputPath('email-fattura.png')})
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  }
})

for (const width of [1440,390]) {
  test('Dati per la fattura su scheda condivisa a '+width, async ({page}) => {
    await page.setViewportSize({width,height:900})
    await mockApi(page)
    let saved=false
    await page.route('**/centrochange_core.operations.profiles.patient_detail*',route=>route.fulfill({json:{message:{
      name:'PAT-001',first_name:'Paziente',last_name:'Sintetico',active_assignment:true,modified:'2026-11-07',
      fiscal_customer:'CUS-FAMILY',fiscal_customer_label:'Maria Prova',fiscal_payer_external:true,cc_address_city:'Altro',
      billing:{code:!saved,address:!saved,shared:true,demo:false,version:'v1'}
    }}}))
    await page.route('**/centrochange_core.operations.profiles.patient_billing_complete',route=>{
      expect(route.request().postDataJSON()).toMatchObject({code:'SNTTST00A01H501X',street:'Via di prova 1',city:'Roma',
        cap:'00100',province:'RM',expected_customer:'CUS-FAMILY',version:'v1',shared:'1'})
      saved=true
      return route.fulfill({json:{message:{replay:false}}})
    })
    await page.goto('./#Pazienti')
    await page.locator('tbody tr').first().click()
    await page.getByRole('button',{name:'Dati per la fattura'}).click()
    const modal=page.getByRole('dialog',{name:'Dati per la fattura'})
    await expect(modal.getByLabel('Comune')).toHaveValue('')
    await modal.getByLabel('Via e numero civico').fill('Via di prova 1')
    await modal.getByLabel('Codice fiscale').fill('SNTTST00A01H501X')
    await modal.getByLabel('CAP').fill('00100')
    await modal.getByLabel('Comune').fill('Roma')
    await modal.getByLabel('Provincia').fill('RM')
    await modal.getByRole('button',{name:'Salva dati'}).click()
    expect(saved).toBe(false)
    await modal.getByRole('checkbox').check()
    expect(await modal.evaluate(e=>e.scrollWidth<=e.clientWidth+1)).toBe(true)
    await modal.getByRole('button',{name:'Salva dati'}).click()
    await expect(page.getByText('Codice fiscale e indirizzo per la fattura presenti.')).toBeVisible()
  })
  test('Cambio modello imposte annullabile a '+width,async ({page})=>{
    await page.setViewportSize({width,height:900})
    await mockApi(page)
    await page.route('**/centrochange_core.finance.invoice_settings.read*',route=>route.fulfill({json:{message:{
      template:'Modello A',templates:['Modello A','Modello B'],mode:'POS',modes:['POS'],operational:true,verified:true,
      stamp:'',exemption:'',modified:'v1'
    }}}))
    await page.goto('./#Amministrazione')
    await page.getByRole('tab',{name:'Impostazioni',exact:true}).click()
    const select=page.getByLabel('Modello imposte')
    await select.selectOption('Modello B')
    await expect(page.getByText(/le nuove fatture e gli incassi resteranno sospesi/)).toBeVisible()
    await page.getByRole('button',{name:'Ripristina modello precedente'}).click()
    await expect(select).toHaveValue('Modello A')
    await expect(page.getByText(/le nuove fatture e gli incassi resteranno sospesi/)).toHaveCount(0)
  })
}
