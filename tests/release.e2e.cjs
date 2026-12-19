const { desktopFixture } = require('./desktopFixture.cjs')
const { checkOffline, out, skipGuide } = require('./pageFixture.cjs')
const { launchDesktop, profile } = desktopFixture('release')
const path = require('node:path'), fs = require('node:fs/promises'), assert = require('node:assert/strict')

const version = require('../package.json').version
const versionLabel = 'v' + version.replace(/^(\d+\.\d+)\.0(?=$|-)/, '$1').replace(/-beta\.(\d+)$/, ' beta$1')
const report = { checks: [], errors: [], screenshots: [] }
let app, page
async function launch() {
  app = await launchDesktop()
  page = await app.firstWindow()
  page.on('pageerror', error => report.errors.push(error.message))
  await page.locator('nav[aria-label=主导航]').waitFor()
  const runtime = await app.evaluate(({ app, BrowserWindow }) => {
    const [window] = BrowserWindow.getAllWindows()
    const { contextIsolation, nodeIntegration, sandbox } = window.webContents.getLastWebPreferences()
    return { userData: app.getPath('userData'), contextIsolation, nodeIntegration, sandbox }
  })
  assert.equal(path.resolve(runtime.userData), path.resolve(profile))
  assert.equal(runtime.sandbox, true)
  assert.equal(runtime.contextIsolation, true)
  assert.equal(runtime.nodeIntegration, false)
  assert.deepEqual(await page.evaluate(() => [typeof window.lexicon?.loadSnapshot, typeof window.require, typeof window.process]),
    ['function', 'undefined', 'undefined'])
}
async function about() {
  await page.getByRole('navigation').getByRole('button', { name: '设置与备份', exact: true }).click()
  const label = page.locator('.settings-help [data-app-version]')
  assert.equal(await label.textContent(), 'Lexicon ' + versionLabel)
  assert.equal(await label.getAttribute('data-app-version'), version)
  assert.equal(await app.evaluate(({ app }) => app.getVersion()), version)
  return label
}
;(async () => {
  await launch()
  report.checks.push('Window isolation, restricted renderer globals, preload and synthetic profile checked at runtime')
  await checkOffline(page)
  report.checks.push('Offline fixture blocks remote and forwarded routes but serves the local dictionary')
  await skipGuide(page)
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 })
    const label = await about()
    if (width === 1440) {
      await page.locator('header [data-app-version]').hover()
      // The pointer can already be displaying a provider hint while Settings mounts.
      const hint = page.getByRole('tooltip')
      await page.getByRole('tooltip', { name: versionLabel, exact: true }).waitFor()
      assert.equal(await hint.textContent(), versionLabel)
      await page.keyboard.press('Escape')
      await hint.waitFor({ state: 'detached' })
    }
    await label.scrollIntoViewIfNeeded()
    const filename = 'release-about-' + width + '.png'
    await page.locator('.settings-help').screenshot({ path: path.join(out, filename), animations: 'disabled' })
    report.screenshots.push(filename)
  }
  report.checks.push(`Electron, About and header agree on ${versionLabel} at desktop and narrow widths`)
  await app.close(); app = null
  await launch()
  await about()
  assert.equal(await page.evaluate(() => typeof require), 'undefined')
  report.checks.push('Version remains correct after process relaunch, and the renderer remains isolated from Node APIs')
  assert.deepEqual(report.errors, [])
  report.passed = true
})().catch(error => { report.passed = false; report.failure = error.stack; process.exitCode = 1; console.error(error) }).finally(async () => {
  if (app) await app.close().catch(() => {})
  await fs.writeFile(path.join(out, 'release-report.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
})
