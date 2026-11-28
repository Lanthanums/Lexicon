import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { preview } from 'vite'
import { chromium } from 'playwright'

const { importBrowserFixture } = createRequire(import.meta.url)('./desktopFixture.cjs')
const server = await preview({ preview: { host: '127.0.0.1', port: 0, strictPort: true } })
let browser
try {
  browser = await chromium.launch({ executablePath: process.env.LEXICON_TEST_BROWSER, headless: true })
  const page = await browser.newPage()
  const pageErrors = []
  page.on('pageerror', error => pageErrors.push(error.message))
  const address = server.httpServer.address()
  assert.ok(address && typeof address !== 'string', 'Preview must listen on a local TCP port')
  const origin = `http://127.0.0.1:${address.port}`
  await page.route('**/*', route =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
  await page.addInitScript(() => localStorage.setItem('lexicon-guide-v3', 'complete'))
  await page.goto(origin)
  const nav = page.getByRole('navigation', { name: '主导航' })
  await nav.getByRole('button', { name: '设置与备份' }).click()
  assert.equal(await page.getByRole('button', { name: '打开数据文件夹' }).count(), 0)
  assert.equal(await page.evaluate(() => typeof window.lexicon), 'undefined')

  const legacy = {
    words: { probe: { id: 'probe', text: 'sample', gloss: '样例', meanings: [], source: 'manual', groupId: 'g', addedAt: 1 } },
    groups: { g: { id: 'g', wordIds: ['probe'], manual: false, createdAt: 1 } },
    stats: { probe: { correct: 3, wrong: 1, level: 2 } },
  }
  await importBrowserFixture(page, 'old-browser-profile.json', legacy)
  await page.reload()
  await nav.getByRole('button', { name: '录入与管理词汇' }).click()
  await page.getByRole('article').getByText('sample', { exact: true }).waitFor({ state: 'visible' })
  await nav.getByRole('button', { name: '设置与备份' }).click()
  await page.getByRole('button', { name: /^深色 / }).click()
  await page.waitForFunction(() => document.documentElement.classList.contains('dark'))
  await page.reload()
  await page.waitForFunction(() => document.documentElement.classList.contains('dark'))

  // Seed corruption in the new document so the previous document cannot flush over the fixture.
  await page.addInitScript(() => localStorage.setItem('lexicon-state-v1', '{corrupt'))
  await page.reload()
  await page.getByText('未能读取词库，请在设置中检查备份。', { exact: true }).waitFor()
  assert.deepEqual(await page.evaluate(() => [
    localStorage.getItem('lexicon-state-v1'),
    localStorage.getItem('lexicon-unreadable-original'),
  ]), ['{corrupt', '{corrupt'])
  assert.deepEqual(pageErrors, [])
  console.log('Browser-only startup, legacy JSON import, theme persistence and unreadable mirror recovery passed.')
} finally {
  try {
    await browser?.close()
  } finally {
    await server.close()
  }
}
