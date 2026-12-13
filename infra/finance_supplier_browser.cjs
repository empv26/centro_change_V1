const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')

// Caller supplies an authenticated isolated Chromium page. Never issue a source mutation on UAT.
async function checkSupplier(page, { evidenceDir }) {
  const url = new URL(page.url())
  assert.equal(url.protocol, 'http:')
  assert.equal(url.hostname, 'centrochange.local')
  assert.notEqual(url.port, '8082')
  const tag = 'SYNTHETIC-WEB-' + randomUUID().slice(0, 10)
  const tab = page.getByRole('tab', {name:'Fatture ricevute',exact:true})
  if (!await tab.isVisible()) await page.getByRole('button', {name:'Finanza',exact:true}).click()
  await tab.click()
  const section = page.getByRole('region', {name:'Fatture ricevute'})
  await section.getByRole('button', {name:'Acquisisci fattura',exact:true}).click()
  const form = page.getByRole('dialog',{name:'Acquisisci fattura'})
  await form.getByLabel('Denominazione fornitore').fill('Fornitore sintetico ' + tag)
  await form.getByLabel('Identificativo fiscale sintetico').fill(tag)
  await form.getByLabel('Numero documento').fill(tag)
  await form.getByLabel('Descrizione').fill('Manutenzione sintetica')
  await form.getByLabel('Prezzo unitario').fill('35')
  await form.getByLabel('Totale documento').fill('35')
  await form.getByLabel('Motivo dell’operazione').fill('Collaudo del ciclo fornitori')
  const committed = page.waitForResponse(r=>r.url().endsWith('/centrochange_core.finance.incoming.capture') && r.request().method()==='POST')
  await form.getByRole('button',{name:'Conferma',exact:true}).click()
  const response = await committed
  assert.equal(response.status(),200)
  const source = (await response.json()).message
  assert.ok(source.name)
  assert.equal(source.state,'Needs Supplier Mapping')
  assert.ok(!source.purchase_invoice)
  await section.getByRole('button',{name:tag,exact:true}).click()
  const view=page.getByRole('dialog',{name:tag})
  await view.getByRole('button',{name:'Collega fornitore'}).waitFor()
  await fs.mkdir(evidenceDir, {recursive:true})
  const width = page.viewportSize()?.width || 1280
  await view.screenshot({path:path.join(evidenceDir,'fattura-fornitore-'+(width<600?'mobile':'desktop')+'.png'),animations:'disabled'})
  await view.getByRole('button',{name:'Chiudi',exact:true}).click()
  await page.getByRole('tab',{name:'Impostazioni amministrative',exact:true}).click()
  await page.getByRole('button',{name:'Nuova categoria',exact:true}).click()
  const category=page.getByRole('dialog',{name:'Nuova categoria di spesa'})
  await category.getByLabel('Nome categoria').waitFor()
  await category.getByRole('button',{name:'Chiudi',exact:true}).click()
  return {manualSource:true,privateAccountingDraftAbsent:true,expenseCategories:true}
}

module.exports={checkSupplier}
