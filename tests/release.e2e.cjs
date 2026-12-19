const { desktopFixture } = require('./desktopFixture.cjs')
const { checkOffline, checkStartup, out, skipGuide } = require('./pageFixture.cjs')
const { launchDesktop, profile } = desktopFixture('release')
const path = require('node:path'), fs = require('node:fs/promises'), assert = require('node:assert/strict')

const manifest = require('../package.json')
const { version } = manifest
const versionLabel = 'v' + version.replace(/^(\d+\.\d+)\.0(?=$|-)/, '$1').replace(/-beta\.(\d+)$/, ' beta$1')
const report = { checks: [], errors: [], screenshots: [] }
let app, page
async function launch() {
  app = await launchDesktop()
  page = await app.firstWindow()
  page.on('pageerror', error => report.errors.push(error.message))
  await page.locator('nav[aria-label=主导航]').waitFor()
  await checkStartup(page, process.env.LEXICON_PROFILE === '1')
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
/** Compare the running app to this build. Electron Builder rewrites only the package metadata. */
async function checkArchive() {
  const artifact = await app.evaluate(({ app }, { root, patterns }) => {
    if (!app.isPackaged) throw new Error('The archive check requires a packaged executable')
    const fs = process.getBuiltinModule('node:fs')
    const path = process.getBuiltinModule('node:path')
    const base = app.getAppPath()
    const list = (base, files) => files.filter(file => file.isFile()).map(file =>
      path.relative(base, path.join(file.parentPath, file.name)).replaceAll('\\', '/')).sort()
    const expected = list(root, fs.globSync(patterns, { cwd: root, withFileTypes: true }))
    const actual = list(base, fs.readdirSync(base, { withFileTypes: true, recursive: true }))
    const known = new Set(expected)
    const changed = actual.filter(name => name !== 'package.json' && known.has(name) &&
      !fs.readFileSync(path.join(base, name)).equals(fs.readFileSync(path.join(root, name))))
    const { main, version } = JSON.parse(fs.readFileSync(path.join(base, 'package.json'), 'utf8'))
    return { expected, actual, changed, main, version, archive: path.basename(base) }
  }, { root: path.resolve(__dirname, '..'), patterns: manifest.build.files })
  assert.equal(artifact.archive, 'app.asar')
  assert.equal(artifact.version, version)
  assert.equal(artifact.main, manifest.main)
  assert.deepEqual(artifact.actual, artifact.expected)
  assert.deepEqual(artifact.changed, [])
  report.checks.push(`Packaged metadata and ${artifact.actual.length - 1} resources match the local build`)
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
  if (process.argv.includes('--check-package')) await checkArchive()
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
