// Real, synthetic Frappe only. Credentials enter on stdin and never enter an artifact.
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { createRequire } = require('node:module')

const origin = 'http://centrochange.local:8099'
const localFixture = process.env.CC_SYNTHETIC_CLONE_BROWSER === '1'
const scratch = localFixture ? process.env.CC_CLONE_BROWSER_WORKDIR : process.env.RUNNER_TEMP
const artifacts = path.join(scratch || '', 'cc211-browser')
const launch = { headless: true, args: ['--host-resolver-rules=MAP centrochange.local 127.0.0.1', '--no-proxy-server'] }
const dependency = createRequire(path.resolve(__dirname, '../frontend/premium/package.json'))
let stage = 'browser startup'

async function contextFor(browser, width) {
  const context = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 960 },
    locale: 'it-IT', timezoneId: 'Europe/Rome', serviceWorkers: 'block' })
  // Only the real local HTTP service is reachable from this scenario. Never fulfil requests.
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    return url.origin === origin ? route.continue() : route.abort()
  })
  context.setDefaultTimeout(20000)
  return context
}

const verifiedFonts = new Set()
async function verifyRenderedFont(page, selector) {
  if (verifiedFonts.has(selector)) return
  await page.locator(selector).first().waitFor()
  await page.evaluate(() => document.fonts.ready.then(() => true))
  const client = await page.context().newCDPSession(page)
  try {
    await client.send('DOM.enable')
    await client.send('CSS.enable')
    const {root} = await client.send('DOM.getDocument')
    const {nodeId} = await client.send('DOM.querySelector', {nodeId: root.nodeId, selector})
    const {fonts} = await client.send('CSS.getPlatformFontsForNode', {nodeId})
    assert.ok(fonts.some(f => f.isCustomFont && f.glyphCount > 0 && /^Inter/.test(f.familyName)),
      'Expected self-hosted Inter for visible text in ' + selector)
    verifiedFonts.add(selector)
  } finally {
    await client.detach()
  }
}

async function login(page, actor) {
  const role = stage
  const responses = {}
  let failedScripts = 0
  let pageErrors = 0
  const onResponse = response => {
    const url = new URL(response.url())
    if (url.origin !== origin) return
    const route = {'/login':'form', '/premium':'premium', '/app':'desk',
      '/api/method/login':'authentication', '/api/method/centrochange_core.operations.workspace.bootstrap':'bootstrap'}
    if (route[url.pathname]) responses[route[url.pathname]] = response.status()
    if (response.request().method()==='POST' && ['/','/login','/api/method/login'].includes(url.pathname)) {
      responses.authentication = response.status()
      response.json().then(data => {
        const known = ['Logged In', 'No App', 'Password Reset']
        responses.loginOutcome = known.includes(data.message) ? data.message : 'other'
      }).catch(() => {})
    }
    if (response.request().resourceType() === 'script' && !response.ok()) failedScripts++
  }
  const onPageError = () => {pageErrors++}
  page.on('response',onResponse)
  page.on('pageerror',onPageError)
  try {
    stage = role + ' form navigation'
    await page.goto(origin + '/login?redirect-to=/premium', {waitUntil:'domcontentloaded'})
    stage = role + ' native form'
    await verifyRenderedFont(page, '.form-login button[type=submit]')
    await page.locator('#login_email').fill(actor.user)
    await page.locator('#login_password').fill(actor.password)
    stage = role + ' native submit'
    await page.locator('.form-login button[type=submit]').click()
    stage = role + ' premium redirect'
    await page.waitForURL(url => url.origin===origin && /^\/premium\/?$/.test(url.pathname))
    stage = role + ' principal'
    const identified = await page.evaluate(async user => {
      const response = await fetch('/api/method/frappe.auth.get_logged_user', {credentials:'same-origin'})
      return response.ok && (await response.json()).message===user
    }, actor.user)
    assert.equal(identified, true)
    stage = role + ' agenda rendering'
    await page.getByRole('heading', { name: 'Agenda', exact: true }).waitFor()
    await verifyRenderedFont(page, 'main h1')
  } catch (error) {
    // Whitelist structure and route names only. Never log a URL, response body, form or cookie.
    const dest = new URL(page.url())
    const routes = ['/','/login','/premium','/premium/','/app','/desk','/update-password']
    const destination = dest.origin === origin && routes.includes(dest.pathname) ? dest.pathname : 'other'
    const present = async sel => (await page.locator(sel).count().catch(() => 0)) > 0
    console.error('Native login diagnostics ' + JSON.stringify({destination, sameHost:dest.hostname==='centrochange.local',
      samePort:dest.port==='8099', protocol:['http:','https:'].includes(dest.protocol)?dest.protocol:'other',
      responses, failedScripts, pageErrors,
      loginInput:await present('#login_email'), premiumMain:await present('#main'),
      gotSessionCookie:(await page.context().cookies(origin)).some(c=>c.name==='sid' && c.value!=='Guest')}))
    throw error
  } finally {page.off('response',onResponse);page.off('pageerror',onPageError)}
}

async function capture(page, element, filename) {
  await element.screenshot({path: path.join(artifacts, filename), animations:'disabled',
    mask: [page.locator('.week-event strong, .week-professional strong, [type=email], [type=password]')]})
}

function method(response, suffix) {
  return new URL(response.url()).pathname === '/api/method/centrochange_core.' + suffix
}

async function selectedOption(dialog, name, expected) {
  const box = dialog.getByRole('combobox', {name: new RegExp('^'+name+'\\b')})
  await box.click()
  const option = dialog.getByRole('listbox').locator('[aria-selected="true"]')
  assert.equal(await option.getAttribute('data-value'), expected)
  await box.press('Escape')
}

async function choose(dialog, field, value) {
  const box = dialog.getByRole('combobox', {name:new RegExp('^'+field+'\\b')})
  await box.click()
  const options = dialog.getByRole('listbox')
  const target = await options.getByRole('option').evaluateAll((buttons, v) =>
    buttons.findIndex(button => button.dataset.value === v), value)
  assert.ok(target >= 0)
  await options.getByRole('option').nth(target).click()
}

async function assertTariffColors(events, colors) {
  await events.nth(1).waitFor()
  const actual = await events.evaluateAll(nodes => nodes.map(node => ({
    top:node.getBoundingClientRect().top, color:getComputedStyle(node).borderLeftColor
  })).sort((a,b)=>a.top-b.top).map(event=>event.color))
  const expected = colors.map(color => {
    assert.match(color,/^#[a-f0-9]{6}$/i)
    return 'rgb('+color.slice(1).match(/../g).map(c=>parseInt(c,16)).join(', ')+')'
  })
  assert.deepEqual(actual,expected)
}

async function agenda(page, fixture) {
  stage = 'agenda resources and weekend'
  await page.getByRole('combobox', {name:'Sede agenda'}).selectOption(fixture.site)
  const atVenue = ({site,practitioner}) => [...document.querySelectorAll('.week-row')].some(r =>
    r.dataset.center === site && r.dataset.practitioner === practitioner)
  const venue = {site:fixture.site,practitioner:fixture.practitioner}
  await page.waitForFunction(atVenue, venue)
  stage = 'agenda next week and real availability'
  const monday = await page.locator('.week-day').first().getAttribute('data-date')
  await page.getByRole('button', {name:'Periodo successivo'}).click()
  const row = page.locator('.week-row')
  const grid = page.getByRole('region', {name:'Agenda settimanale'})
  await page.waitForFunction(({site,practitioner,monday}) =>
    document.querySelector('.week-day')?.dataset.date > monday &&
    [...document.querySelectorAll('.week-row')].some(r => r.dataset.center === site &&
      r.dataset.practitioner === practitioner && r.querySelector('.week-add')), {...venue,monday})
  const rows = await row.all()
  let selected
  for (const candidate of rows) {
    if (await candidate.getAttribute('data-center') === fixture.site &&
        await candidate.getAttribute('data-practitioner') === fixture.practitioner) selected = candidate
  }
  assert.ok(selected)
  async function geometry() {
    const cells = await selected.locator('.week-cell').evaluateAll(nodes => nodes.map(n => {
      const r = n.getBoundingClientRect()
      return [r.width, r.height, new Date(n.dataset.date + 'T12:00:00Z').getUTCDay()]
    }))
    assert.deepEqual(cells.map(c => c[2]), [1,2,3,4,5,6,0])
    assert.ok(cells.every(c => c[0] > 0 && c[1] > 0 &&
      Math.abs(c[0]-cells[0][0]) <= 1.5 && Math.abs(c[1]-cells[0][1]) <= 1.5))
  }
  await geometry()
  await page.setViewportSize({width:390,height:844})
  await grid.evaluate(el => {el.scrollLeft = el.scrollWidth})
  await geometry()
  assert.ok(await grid.evaluate(el => el.scrollLeft + el.clientWidth >= el.scrollWidth - 2))
  await capture(page, grid, 'agenda-weekend-mobile.png')
  await page.setViewportSize({width:1440,height:960})

  stage = 'native appointment and prefilled venue'
  const dayCell = selected.locator('.week-cell[data-date="' + fixture.date + '"]')
  const plus = dayCell.locator('.week-slot[data-time="09:00"] .week-add')
  const choice = await plus.evaluate(button => {
    const slot = button.closest('.week-slot'), cell = button.closest('.week-cell')
    const bounds = button.getBoundingClientRect(), container = slot.getBoundingClientRect()
    return { day:cell.dataset.date, time:slot.dataset.time, right:Math.abs(container.right-bounds.right),
      bottom:Math.abs(container.bottom-bounds.bottom) }
  })
  assert.ok(choice.right <= 2 && choice.bottom <= 2)
  stage = 'native booking prefill'
  await plus.click()
  const dialog = page.getByRole('dialog',{name:'Nuova prenotazione'})
  stage = 'native booking prefilled venue'
  assert.equal(await dialog.getByRole('combobox',{name:'Sede',exact:true}).inputValue(),fixture.site)
  stage = 'native booking prefilled practitioner'
  await selectedOption(dialog, 'Professionista', fixture.practitioner)
  stage = 'native booking prefilled date'
  assert.equal(await dialog.getByPlaceholder('GG/MM/AAAA').inputValue(),choice.day.split('-').reverse().join('/'))
  stage = 'native booking prefilled time'
  assert.equal(await dialog.getByPlaceholder('HH:mm').inputValue(),choice.time)
  stage = 'native booking patient selection'
  await choose(dialog, 'Paziente', fixture.patient)
  stage = 'native booking service selection'
  await choose(dialog, 'Servizio', fixture.service)
  stage = 'native booking submission'
  const [booked] = await Promise.all([page.waitForResponse(r => method(r, 'scheduling.booking.book')),
    dialog.getByRole('button',{name:'Conferma prenotazione'}).click()])
  assert.ok(booked.ok())
  const appointment = (await booked.json()).message.name
  assert.ok(appointment)
  await dialog.waitFor({state:'hidden'})
  stage = 'native booking readback'
  const preserved = await page.evaluate(async ({appointment,day,time,site,practitioner,patient}) => {
    const query = new URLSearchParams({center:site, start:day, end:day, practitioner})
    const response = await fetch('/api/method/centrochange_core.operations.workspace.agenda?' + query)
    const row = (await response.json()).message.appointments.find(r => r.name === appointment)
    return response.ok && row && row.patient===patient && row.cc_center===site &&
      row.practitioner===practitioner && row.appointment_date===day && row.appointment_time.split(':').slice(0,2).map(n=>n.padStart(2,'0')).join(':')===time &&
      Number(row.cc_price_snapshot)===39 && Number(row.duration)===45
  }, {appointment,day:choice.day,time:choice.time,site:fixture.site,practitioner:fixture.practitioner,patient:fixture.patient})
  assert.equal(preserved, true)
  stage = 'configured tariff colours in weekly agenda'
  await assertTariffColors(dayCell.locator('.week-event'),fixture.colors)
  await grid.evaluate(el => {el.scrollLeft=0; el.scrollTop=0})
  await capture(page, grid, 'agenda-desktop.png')
  stage = 'configured tariff colours in daily agenda'
  await page.getByRole('button',{name:'Giorno',exact:true}).click()
  await assertTariffColors(page.locator('.rbc-event'),fixture.colors)
}

async function catalog(page) {
  stage = 'catalogue and venue'
  await page.getByRole('button',{name:'Servizi',exact:true}).click()
  await page.getByRole('button',{name:'Configura servizi',exact:true}).click()
  const cards = page.locator('.schedule-grid').first()
  for (const price of [39,44]) await cards.locator('article').filter({hasText:new RegExp('45 min.*' + price + ',00')}).first().waitFor()
  await capture(page, cards, 'catalogo-desktop.png')
  stage = 'venue navigation'
  await page.getByRole('button',{name:'Sedi',exact:true}).click()
  const card = page.locator('article').filter({hasText:'Sede sintetica browser'})
  await card.getByRole('button',{name:'Modifica sede'}).click()
  const dialog = page.getByRole('dialog',{name:'Modifica sede'})
  stage = 'venue editor'
  assert.equal(await dialog.getByRole('textbox',{name:/^Nome sede/}).inputValue(),'Sede sintetica browser')
  await capture(page, dialog, 'sede-desktop.png')
}

async function professional(browser, fixture) {
  stage = 'professional navigation'
  const context = await contextFor(browser,390)
  try {
    const page = await context.newPage()
    await login(page,fixture.users.professional)
    await page.locator('.week-row').first().waitFor()
    assert.ok(await page.locator('.week-row').evaluateAll((rows,id) =>
      rows.length>0 && rows.every(r => r.dataset.practitioner===id),fixture.practitioner))
    await page.getByRole('button',{name:'Apri menu'}).click()
    assert.equal(await page.getByRole('button',{name:'Sedi',exact:true}).count(),0)
    await page.getByRole('button',{name:'Servizi',exact:true}).click()
    await page.getByRole('heading',{name:/Servizi/}).first().waitFor()
    assert.equal(await page.getByRole('button',{name:'Configura servizi',exact:true}).count(),0)
  } finally {await context.close()}
}

async function guest(browser) {
  stage = 'public booking and optional address'
  const context = await contextFor(browser,390)
  try {
    const page = await context.newPage()
    await page.goto(origin+'/primo-incontro')
    await verifyRenderedFont(page, '.booking-public h1')
    await page.getByRole('radio',{name:/In sede/i}).check()
    await page.getByRole('button',{name:'Continua'}).click()
    await page.getByRole('radio',{name:/Marco/i}).check()
    await page.getByRole('button',{name:'Continua'}).click()
    stage = 'public Guest slots'
    await page.getByRole('button',{name:'Cerca disponibilità'}).click()
    await page.getByRole('radiogroup',{name:'Orari disponibili'}).getByRole('radio').first().check()
    await page.getByRole('button',{name:'Continua'}).click()
    stage = 'public Guest address'
    const address = page.getByRole('group',{name:'Indirizzo (facoltativo)'})
    assert.equal(await address.locator('input').count(),5)
    assert.equal(await address.locator('input[required]').count(),0)
    assert.equal(await page.getByLabel(/sesso|genere/i).count(),0)
    await capture(page, address,'guest-indirizzo-mobile.png')
    await page.getByLabel('Nome',{exact:false}).first().fill('Ospite')
    await page.getByLabel('Cognome',{exact:false}).fill('Sintetico')
    await page.getByLabel('Email',{exact:false}).fill('browser.guest@example.invalid')
    for (const [label,value] of Object.entries({Via:'Via Sintetica','Numero civico':'12/B',CAP:'00100',Comune:'Comune Sintetico',Provincia:'RM'})) {
      await address.getByLabel(label,{exact:true}).fill(value)
    }
    stage = 'public Guest confirmation'
    await page.getByRole('button',{name:'Conferma primo incontro'}).click()
    await page.getByRole('heading',{name:'Prenotazione registrata'}).waitFor()
  } finally {await context.close()}
}

async function main() {
  let chromium
  try {chromium = dependency('playwright').chromium} catch (e) {
    if (process.argv[2] === '--prerequisites' && e.code === 'MODULE_NOT_FOUND') {process.exitCode=77; return}
    throw e
  }
  let browser
  try {browser=await chromium.launch(launch)} catch(e) {
    if (process.argv[2] === '--prerequisites' && /Executable doesn't exist|missing dependencies|error while loading shared libraries/i.test(e.message)) {
      process.exitCode=77; return
    }
    throw e
  }
  try {
    if (process.argv[2] === '--prerequisites') return
    assert.ok(scratch && (localFixture || process.env.GITHUB_ACTIONS === 'true'))
    let input=''
    for await (const chunk of process.stdin) input+=chunk
    const fixture=JSON.parse(input)
    assert.equal(fixture.users.director.user, 'marco.direzione@presentation.example.invalid')
    assert.equal(fixture.users.professional.user, 'giulia.moretti@presentation.example.invalid')
    await fs.mkdir(artifacts,{mode:0o700,recursive:true})
    stage='ciclo Finance desktop/mobile'
    await require('./finance_cycle_browser.cjs').checkFinance(browser,fixture,{contextFor,login,artifacts,progress:step=>{stage=step}})
    if(process.argv[2]==='--finance-only'){console.log('PASS native Chromium Finance desktop/mobile');return}
    const context=await contextFor(browser,1440)
    try {
      const page=await context.newPage()
      stage='director login'
      await login(page,fixture.users.director)
      await agenda(page,fixture)
      await catalog(page)
    } finally {await context.close()}
    await professional(browser,fixture)
    await guest(browser)
    console.log('PASS native Chromium: two roles, mobile and desktop, agenda prefill and persisted appointment, catalogue, venue, Guest address')
  } finally {await browser.close()}
}
main().catch(error => {
  const kind = ['AssertionError','TimeoutError','TypeError'].includes(error.name) ? error.name : 'Error'
  console.error('FAIL real clone browser: '+stage+' ('+kind+')');process.exitCode=1
})
