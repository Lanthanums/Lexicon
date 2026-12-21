import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { completedGuide } from './pageFixture.cjs'

/** Serve a built bundle locally. Block all external traffic, including dictionary requests. */
export async function withBrowser(run, { pageOptions, outDir = 'dist', firstRun = false } = {}) {
  const host = '127.0.0.1'
  const server = await preview({
    // Serve static output only. Loading the dev configuration inherits the live Youdao proxy.
    configFile: false,
    build: { outDir },
    // Start above low Windows client ports. Vite cannot advance on EACCES from a client using 4173.
    // Vite still advances past other previews. Port 0 can select a browser-blocked port such as 5060.
    preview: { host, port: 25173 },
  })
  let browser
  try {
    const address = server.httpServer.address()
    assert.ok(address && typeof address !== 'string', 'Preview must listen on a local TCP port')
    assert.equal(address.address, host, 'The test preview must bind to loopback')
    const origin = `http://${host}:${address.port}`
    browser = await chromium.launch({ executablePath: process.env.LEXICON_TEST_BROWSER, headless: true })
    const page = await browser.newPage({
      // Seed once. Reloading the app must exercise its actual stored preferences.
      storageState: firstRun ? undefined : { cookies: [], origins: [{ origin, localStorage: [completedGuide] }] },
      ...pageOptions,
    })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/*', route => {
      const url = new URL(route.request().url())
      const forwarded = url.pathname === '/fwd' || url.pathname.startsWith('/youdao/')
      return url.origin === origin && !forwarded ? route.continue() : route.abort()
    })
    await run(page, origin)
    assert.deepEqual(errors, [])
  } finally {
    try { await browser?.close() } finally { await server.close() }
  }
}

/** Inject one library before startup. Reloads must read the application's own saves. */
export async function openSeededLibrary(page, url, library) {
  const raw = typeof library === 'string' ? library : JSON.stringify(library)
  const write = value => localStorage.setItem('lexicon-state-v1', value)
  const seed = await page.addInitScript(write, raw)
  try {
    await page.goto(url)
  } finally {
    await seed.dispose()
  }
}

/** Pause the desktop backup handshake so a test can interact before the replacement commits. */
export async function installPendingBackup(page) {
  await page.addInitScript(() => {
    globalThis.lexicon = {
      loadSnapshot: async () => null, saveSnapshot: async () => {}, setTheme: async () => {},
      hasBeforeImport: async () => false, loadBeforeImport: async () => null,
      saveBeforeImport: () => new Promise(resolve => { globalThis.finishBackup = resolve }),
      finishBeforeImport: async accept => { globalThis.accepted = accept },
    }
  })
  return async function beginImport(fixture) {
    await page.getByRole('button', { name: '设置与备份', exact: true }).click()
    await page.locator('input[type=file]').setInputFiles({
      name: 'pending.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(fixture)),
    })
    await page.getByRole('button', { name: '确认导入', exact: true }).click()
    await page.waitForFunction(() => globalThis.finishBackup)
    return async () => {
      await page.evaluate(() => globalThis.finishBackup())
      await page.waitForFunction(() => typeof globalThis.accepted === 'boolean')
      return page.evaluate(() => globalThis.accepted)
    }
  }
}
