// Pinned Playwright on the isolated monthly restore. Ephemeral login fixture on stdin only.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { chromium } = require('playwright')
const origin = 'http://centrochange.local:8080'
let stage = 'setup'
const views = {
  Agenda:'msabc', Pazienti:'msabc', Professionisti:'msabc', Servizi:'msabc', Sedi:'m',
  Disponibilità:'msabc', Report:'msftabc', Amministrazione:'msft', 'I miei compensi':'abc',
  Archivi:'msft', 'Gestione accessi':'m', 'Registro modifiche':'m', Notifiche:'msabc',
}

async function check(browser, fixture, key, width) {
  stage = key+' '+width+' login'
  const context = await browser.newContext({viewport:{width,height:width===390?844:900},
    locale:'it-IT', timezoneId:'Europe/Rome', serviceWorkers:'block'})
  const result={views:0,redirects:0,tabs:0,downloads:0,controls:0}
  try {
    context.setDefaultTimeout(12000)
    const page = await context.newPage()
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin ? route.continue() : route.abort())
    const ax=await context.newCDPSession(page)
    const interactive=new Set(['link','button','checkbox','combobox','radio','searchbox','spinbutton','switch','tab','textbox'])
    const errors = []
    page.on('pageerror',()=>errors.push('pageerror'))
    page.on('response',response=>{
      const url=new URL(response.url())
      if(response.status()<400 || !url.pathname.startsWith('/api/method/'))return
      if(response.status()===403 &&
         (('ft'.includes(key) && url.pathname.endsWith('.operations.workspace.bootstrap')) ||
          ('abc'.includes(key) && url.pathname.endsWith('.finance.reporting.bootstrap'))))return
      errors.push([url.pathname.split('.').slice(-2).join('.'),response.status()])
    })
    const form=fixture.users[key]
    assert(form.usr.endsWith('@example.invalid'))
    await page.goto(origin+'/login')
    const logged=await page.evaluate(async data=>{
      const response=await fetch('/api/method/login',{method:'POST',body:new URLSearchParams(data)})
      return response.ok && (await response.json()).message==='Logged In'
    },form)
    assert(logged)
    stage=key+' '+width+' menu'
    const home='ft'.includes(key)?'Amministrazione':'Agenda'
    await page.goto(origin+'/premium?center='+encodeURIComponent(fixture.center)+'#'+home)
    await page.locator('main h1').first().waitFor()
    const menu=await page.locator('.sidebar .nav-item').allTextContents()
    assert.deepEqual(menu.map(v=>v.trim()).sort(),Object.keys(views).filter(v=>views[v].includes(key)).sort())
    async function checkLayout(){
      await page.locator('main h1').first().waitFor()
      await page.waitForLoadState('networkidle')
      assert(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth),'overflow')
      const nodes=(await ax.send('Accessibility.getFullAXTree')).nodes
      const controls=nodes.filter(n=>!n.ignored && interactive.has(n.role?.value))
      assert(controls.length>0)
      for(const control of controls)assert(String(control.name?.value||'').trim(),'missing name '+control.role.value)
      result.controls+=controls.length
      assert.deepEqual(errors,[])
    }
    for (const [view,roles] of Object.entries(views)){
      stage=key+' '+width+' '+view
      await page.evaluate(v=>{location.hash=encodeURIComponent(v)},view)
      const allowed=roles.includes(key)
      const expected=allowed?view:home
      await page.waitForFunction(v=>decodeURIComponent(location.hash.slice(1))===v &&
        document.querySelector('.nav-item[aria-current="page"]')?.textContent.trim()===v,expected)
      if(!allowed){result.redirects++; continue}
      await checkLayout()
      result.views++
      if(view!=='Amministrazione')continue
      const tabs=page.getByRole('tablist',{name:'Amministrazione'}).getByRole('tab')
      const total=key==='t'?4:10
      assert.equal(await tabs.count(),total)
      await tabs.first().focus()
      for(let i=0;i<total;i++){
        const tab=tabs.nth(i)
        const label=await tab.innerText()
        stage=key+' '+width+' '+label
        assert.equal(await tab.getAttribute('aria-selected'),'true')
        await page.getByRole('tabpanel',{name:label,exact:true}).waitFor()
        await checkLayout()
        result.tabs++
        if(label==='Esportazioni'){
          await page.getByRole('button',{name:'Scegli date'}).click()
          const fields=page.locator('.register-period .date-input')
          for(const [index,value] of ['01/11/2026','30/11/2026'].entries()){
            await fields.nth(index).fill(value)
            await fields.nth(index).blur()
          }
          await page.getByRole('button',{name:'Applica',exact:true}).click()
          const links=page.getByRole('link',{name:/· CSV/})
          assert.equal(await links.count(),4)
          for(let index=0;index<4;index++){
            const link=links.nth(index)
            const endpoint=new URL(await link.getAttribute('href'),origin)
            assert.equal(endpoint.origin,origin)
            assert.equal(endpoint.searchParams.get('center'),fixture.center)
            assert.equal(endpoint.searchParams.get('company_view'),'1')
            assert.equal(endpoint.searchParams.get('start'),'2026-11-01')
            assert.equal(endpoint.searchParams.get('end'),'2026-11-30')
            const pending=page.waitForEvent('download')
            await link.click()
            const download=await pending
            assert.equal(await download.failure(),null)
            const csv=fs.readFileSync(await download.path(),'utf8')
            assert(csv.trim().split('\n').length>1)
            if(index===0) assert(csv.includes(fixture.bill) && csv.includes(fixture.otherBill))
            await download.delete()
            result.downloads++
          }
        }
        await tab.press('ArrowRight')
        assert(await tabs.nth((i+1)%total).evaluate(n=>n===document.activeElement))
      }
    }
    assert.deepEqual(errors,[])
    console.log(key,width,JSON.stringify(result))
  } finally {await context.close()}
}

async function main(){
  assert.equal(process.env.CC_SYNTHETIC_CLONE_BROWSER,'1')
  const fixture=JSON.parse(fs.readFileSync(0,'utf8'))
  const browser=await chromium.launch({args:['--host-resolver-rules=MAP centrochange.local 127.0.0.1','--no-proxy-server']})
  try {
    for(const width of [1440,390])for(const key of 'mtsfabc')await check(browser,fixture,key,width)
    for(const width of [1440,390])for(const view of Object.keys(views)){
      stage='Guest '+width+' '+view
      const page=await browser.newPage({viewport:{width,height:width===390?844:900}})
      await page.route('**/*',route=>new URL(route.request().url()).origin===origin ? route.continue() : route.abort())
      await page.goto(origin+'/premium#'+encodeURIComponent(view))
      await page.waitForLoadState('networkidle')
      assert.equal(await page.locator('.finance-workspace,.sidebar .nav-item').count(),0)
      assert(!await page.locator('body').innerText().then(text=>text.includes(fixture.bill)))
      assert.equal(new URL(page.url()).pathname,'/login')
      await page.close()
      console.log(stage,'login required')
    }
  } finally {await browser.close()}
}
main().catch(e=>{console.error('FAIL',stage,e.name,e.code==='ERR_ASSERTION'?e.message.slice(0,320):'');process.exitCode=1})
