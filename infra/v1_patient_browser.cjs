// Synthetic monthly database only. Session credentials stay in the private pipe.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { chromium } = require('playwright')
const origin = 'http://centrochange.local:8080'
let stage = 'init'

async function intake(browser, fixture, width, key) {
  const page = await browser.newPage({viewport:{width,height:width===390?844:900},locale:'it-IT',
    timezoneId:'Europe/Rome',serviceWorkers:'block'})
  try {
    stage = key+' '+width+' login'
    page.setDefaultTimeout(25000)
    await page.route('**/*',r=>new URL(r.request().url()).origin===origin ? r.continue() : r.abort())
    const account = fixture.users[key]
    assert(account.usr.endsWith('@example.invalid'))
    await page.goto(origin+'/login')
    assert(await page.evaluate(async data=>{
      const response=await fetch('/api/method/login',{method:'POST',body:new URLSearchParams(data)})
      return response.ok && (await response.json()).message==='Logged In'
    },account))
    const url = origin+'/premium?center='+encodeURIComponent(fixture.center)+'#Pazienti'
    await page.goto(url)
    await page.locator('main h1').first().waitFor()
    const launch=page.getByRole('button',{name:'Nuovo paziente'})
    if (key !== 'm') {
      assert.equal(await launch.count(),0)
      console.log(stage,'creation hidden')
      return
    }
    const uid = 'SYNTHETIC-'+require('node:crypto').randomUUID()
    const first='SYNTHETIC Prova '+width
    stage=width+' open'
    await launch.press('Enter')
    const form=page.getByRole('dialog',{name:'Nuovo paziente'})
    const save=form.getByRole('button',{name:'Crea paziente'})
    const name=form.getByLabel(/^Nome/)
    await save.click()
    assert(await name.evaluate(el=>document.activeElement===el))
    stage=width+' edit'
    await name.fill(first)
    await form.getByLabel('Cognome').fill('Esempio')
    await form.getByLabel('Sesso anagrafico').selectOption('Female')
    await form.getByLabel('Identificativo sintetico').fill(uid)
    await form.getByLabel('Motivo').fill('Verifica anagrafica sintetica')
    assert(await form.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && el.getBoundingClientRect().right<=innerWidth))
    if (process.env.CC_INTAKE_SHOTS==='1') {
      await name.focus()
      await page.screenshot({path:'/shots/intake-'+width+'.png'})
    }
    stage=width+' create'
    const endpoint='/api/method/centrochange_core.operations.workspace.create_patient'
    const [response,profile]=await Promise.all([
      page.waitForResponse(r=>new URL(r.url()).pathname===endpoint),
      page.waitForResponse(r=>new URL(r.url()).pathname.endsWith('.operations.profiles.patient_detail')),
      save.click(),
    ])
    assert.equal(response.status(),200)
    const result=(await response.json()).message
    assert(result.name && !result.replay)
    stage=width+' detail'
    const record=(await profile.json()).message
    assert(record.name===result.name && record.first_name===first && record.fiscal_customer)
    const detail=page.locator('.patient-detail-page[data-active-tab]')
    await detail.waitFor()
    await detail.getByRole('heading').first().waitFor()
    await detail.getByRole('navigation',{name:'Sezioni della scheda paziente'}).waitFor()
    stage=width+' replay'
    const repeat=await page.evaluate(async ({endpoint,payload})=>{
      const res=await fetch(endpoint,{method:'POST',body:payload,headers:{'Content-Type':'application/json',
        'X-Frappe-CSRF-Token':document.querySelector('meta[name=csrf-token]').content}})
      return (await res.json()).message
    },{endpoint,payload:response.request().postData()})
    assert(repeat.replay && repeat.name===result.name)
    stage=width+' reload'
    await page.reload()
    await page.locator('main h1').first().waitFor()
    const found=await page.evaluate(async ({center,query})=>{
      const res=await fetch('/api/method/centrochange_core.operations.workspace.patient_search?'+new URLSearchParams({center,query}))
      return (await res.json()).message.patients.map(p=>p.name)
    },{center:fixture.center,query:uid})
    assert.deepEqual(found,[result.name])
    console.log(stage,'created, profile verified, idempotent, persisted')
  } finally {await page.close()}
}

async function main(){
  assert.equal(process.env.CC_SYNTHETIC_CLONE_BROWSER,'1')
  const fixture=JSON.parse(fs.readFileSync(0,'utf8'))
  const browser=await chromium.launch({args:['--host-resolver-rules=MAP centrochange.local 127.0.0.1','--no-proxy-server']})
  try {
    for(const width of [1440,390])for(const key of 'sma')await intake(browser,fixture,width,key)
  } finally {await browser.close()}
}
main().catch(e=>{console.error('FAIL',stage,e.name);process.exitCode=1})
