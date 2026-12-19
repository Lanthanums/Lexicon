import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from 'vite'

/** Serve a built bundle locally. Block all external traffic, including dictionary requests. */
export async function withBrowser(run, { pageOptions, outDir = 'dist' } = {}) {
  const server = await preview({
    build: { outDir },
    preview: { host: '127.0.0.1', port: 0, strictPort: true },
  })
  let browser
  try {
    const address = server.httpServer.address()
    assert.ok(address && typeof address !== 'string', 'Preview must listen on a local TCP port')
    const origin = `http://127.0.0.1:${address.port}`
    browser = await chromium.launch({ executablePath: process.env.LEXICON_TEST_BROWSER, headless: true })
    const page = await browser.newPage(pageOptions)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/*', route =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    await run(page, origin)
    assert.deepEqual(errors, [])
  } finally {
    try { await browser?.close() } finally { await server.close() }
  }
}
