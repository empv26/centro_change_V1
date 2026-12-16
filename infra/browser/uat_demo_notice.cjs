// Public UAT smoke. Never enter patient data, submit a booking or call a provider.
const assert = require('node:assert/strict')
const { chromium } = require('playwright')

const origin = 'https://centro-uat.empv.it'

async function verify(browser, width, height, director, mode) {
  const page = await browser.newPage({ viewport: { width, height }, serviceWorkers: 'block' })
  const errors = []
  page.on('pageerror', () => errors.push('JavaScript'))
  await page.route('**/*', route => {
    const request = route.request()
    if (request.method() === 'GET' && new URL(request.url()).origin === origin) return route.continue()
    errors.push('Unexpected request')
    return route.abort()
  })
  try {
    await page.goto(origin + '/primo-incontro')
    const notice = page.locator('#cc-uat-demo')
    await notice.waitFor()
    assert.match(await notice.innerText(), /Orari simulati.*@example\.invalid/)
    const next = page.getByRole('button', { name: 'Continua' })
    for (const choice of [mode, director]) {
      assert(await next.isDisabled())
      const radio = page.getByRole('radio', { name: new RegExp('^' + choice) })
      await radio.press('Space')
      assert(await radio.isChecked())
      await next.press('Enter')
    }
    await page.getByRole('button', { name: 'Cerca disponibilità' }).click()
    await page.locator('.booking-slot').first().click()
    await next.click()
    await page.getByRole('textbox', { name: 'Email' }).waitFor()
    await page.evaluate(() => document.fonts.ready)
    const bounds = await notice.boundingBox()
    assert(bounds && bounds.y === 0)
    const heading = await page.getByRole('heading', { name: 'Completa la prenotazione' }).boundingBox()
    assert(heading && heading.y >= bounds.height)
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert.deepEqual(errors, [])
    console.log('PASS', width, director, mode)
  } finally {
    await page.close()
  }
}

async function main() {
  const browser = await chromium.launch()
  try {
    await verify(browser, 1440, 900, 'Marco', 'In sede')
    await verify(browser, 390, 844, 'Francesca', 'Online')
  } finally {
    await browser.close()
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
