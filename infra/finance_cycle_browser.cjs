const assert = require('node:assert/strict')
const path = require('node:path')
const {checkSupplier} = require('./finance_supplier_browser.cjs')

async function open(page, center, section) {
  const url = new URL(page.url())
  assert.equal(url.origin,'http://centrochange.local:8099')
  url.pathname='/premium'; url.search=''; url.searchParams.set('center',center)
  url.hash=section
  await page.goto(url.href)
}

async function select(page, field, value, label) {
  const input=page.getByRole('combobox',{name:field,exact:true})
  await input.click()
  if(label)await input.fill(label)
  const list=page.getByRole('listbox')
  await list.locator('[role="option"]').filter({hasText:label || ''}).first().waitFor()
  const selected=list.locator('[data-value='+JSON.stringify(value)+']')
  await selected.click()
}

async function openStatement(panel, summary, name) {
  const index = summary.statements.findIndex(statement => statement.name === name)
  assert.ok(index >= 0, 'Published statement unavailable in the scoped list')
  const buttons = panel.getByRole('button',{name:'Apri prospetto'})
  await buttons.nth(summary.statements.length-1).waitFor()
  await buttons.nth(index).click()
}

async function checkFinance(browser, fixture, {contextFor,login,artifacts,progress=()=>{}}) {
  const f=fixture.finance
  let statementName
  for(const width of [390,1440]){
    const context=await contextFor(browser,width)
    try{
      const page=await context.newPage()
      await login(page,fixture.users.director)
      progress('pagamenti pazienti '+width)
      await open(page,f.center,'Amministrazione')
      await page.getByRole('tab',{name:'Pagamenti pazienti'}).click()
      await select(page,'Paziente',f.patient,f.label)
      const ledger=page.getByRole('region',{name:'Posizione pagamenti del paziente'})
      await ledger.getByText('4 sedute da saldare',{exact:true}).waitFor()
      assert.match(await ledger.locator('.billing-balance strong').innerText(),/166,00/)
      await ledger.screenshot({path:path.join(artifacts,'incassi-166-'+(width===390?'mobile':'desktop')+'.png'),animations:'disabled'})
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth))
      if(width===1440){
        for(const appt of f.sessions)await ledger.getByLabel('Seleziona '+appt).check()
        await ledger.getByLabel('Operazione').selectOption('payment_and_invoice')
        const paymentMethod = ledger.getByLabel('Metodo di pagamento')
        await paymentMethod.selectOption({label:'Contanti'})
        assert.ok(f.cash_methods.includes(await paymentMethod.inputValue()), 'The selected method must post to the fixture cash account')
        await ledger.getByLabel('Causale').fill('Pagamento cumulativo sintetico browser')
        const posted=page.waitForResponse(r=>r.url().endsWith('finance.patient_billing.process') && r.request().method()==='POST')
        await ledger.getByRole('button',{name:'Registra pagamento e crea fattura',exact:true}).click()
        const res=await posted
        assert.equal(res.status(),200)
        const accounting=(await res.json()).message
        assert.ok(accounting.invoice && accounting.payments.length===1)
        await ledger.getByText('0 sedute da saldare',{exact:true}).waitFor()
        assert.match(await ledger.locator('.billing-balance strong').innerText(),/0,00/)
        const native=await page.evaluate(async name=>{
          const response=await fetch('/api/method/centrochange_core.finance.receivables.position?'+new URLSearchParams({name}))
          if(!response.ok)throw new Error('Native invoice position unavailable')
          return (await response.json()).message
        },accounting.invoice)
        assert.equal(Number(native.total),166);assert.equal(Number(native.outstanding),0)
        progress('compensi professionisti')
        await page.getByRole('tab',{name:'Compensi professionisti'}).click()
        await select(page,'Professionista',f.practitioner)
        const panel=page.getByRole('region',{name:'Compensi professionisti'})
        const row=panel.getByLabel('Seleziona seduta '+f.sessions[0])
        await row.check()
        await panel.getByRole('button',{name:'Autorizza selezione'}).click()
        const dialog=page.getByRole('dialog',{name:'Autorizza compensi'})
        await dialog.getByLabel('Motivazione della decisione').fill('Liquidazione sintetica browser')
        const decision=page.waitForResponse(r=>r.url().endsWith('finance.compensation.decide'))
        const refreshed=page.waitForResponse(r=>r.url().includes('finance.compensation.summary') && r.ok())
        await dialog.getByRole('button',{name:'Conferma autorizzazione'}).click()
        const decisionResponse=await decision
        assert.equal(decisionResponse.status(),200)
        statementName=(await decisionResponse.json()).message.name
        await openStatement(panel,(await (await refreshed).json()).message,statementName)
        const details=page.getByRole('dialog',{name:'Prospetto compensi'})
        const published=page.waitForResponse(r=>r.url().endsWith('finance.compensation.publish'))
        await details.getByRole('button',{name:'Pubblica per il professionista'}).click()
        assert.equal((await published).status(),200)
      }
      progress('fatture ricevute '+width)
      await checkSupplier(page,{evidenceDir:artifacts})
    } finally {await context.close()}
  }
  const personal=await contextFor(browser,390)
  try {
    const page=await personal.newPage()
    await login(page,fixture.users.professional)
    progress('prospetto personale')
    const own=page.waitForResponse(r=>r.url().includes('finance.compensation.summary') && r.ok())
    await open(page,f.center,'I miei compensi')
    const panel=page.getByRole('region',{name:'Compensi professionisti'})
    await panel.getByRole('heading',{name:'I miei compensi'}).waitFor()
    await openStatement(panel,(await (await own).json()).message,statementName)
    const detail=page.getByRole('dialog',{name:'Prospetto compensi'})
    await detail.getByText(/Pubblicato nell’area personale/).waitFor()
    assert.equal(await panel.getByRole('button',{name:'Modifica compenso'}).count(),0)
    await detail.screenshot({path:path.join(artifacts,'compensi-personali-mobile.png'),animations:'disabled'})
  } finally {await personal.close()}
}

module.exports={checkFinance}
