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
  // Sample the real marker at insertion so a slow runner cannot miss its slide.
  await page.emulateMedia({reducedMotion:'no-preference'})
  await page.locator('nav').waitFor()
  await page.evaluate(() => {
    window.markerSlides = []
    new MutationObserver(() => {
      const line = document.querySelector('.nav-marker')
      if (line && !line.dataset.sampled) {
        line.dataset.sampled = 'true'
        window.markerSlides.push(line.getAnimations().some(a => a.effect.getTiming().duration > 0))
      }
    }).observe(document.querySelector('nav'), {subtree:true,childList:true})
  })
  await nav.getByRole('button', { name: '录入与管理词汇' }).click()
  await page.getByRole('article').getByText('sample', { exact: true }).waitFor({ state: 'visible' })
  await nav.getByRole('button', { name: '设置与备份' }).click()
  assert.equal(await page.evaluate(() => window.markerSlides.at(-1)), true)
  await page.emulateMedia({reducedMotion:'reduce'})
  await nav.getByRole('button', { name: '录入与管理词汇' }).click()
  await page.getByRole('article').getByText('sample', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => window.markerSlides.at(-1)), false)
  // Test native selection, including a portal. The editable exceptions must
  // still support select-all and replacement by keyboard.
  async function checkStaticText(locator) {
    await locator.dblclick()
    assert.equal(await page.evaluate(() => window.getSelection()?.toString()), '')
  }
  await checkStaticText(page.locator('h1[data-app-version]'))
  await checkStaticText(page.getByRole('article').getByText('sample', { exact: true }))
  const entry = page.getByRole('textbox', {name:'录入英文单词', exact:true})
  await entry.fill('first')
  await entry.press('Control+a')
  await entry.press('z')
  assert.equal(await entry.inputValue(), 'z')
  await entry.fill('')
  await page.locator('[data-guide="new-shape"]').click()
  const dialog = page.getByRole('dialog')
  await checkStaticText(dialog.getByRole('heading').first())
  const notes = dialog.getByPlaceholder('添加笔记')
  await notes.fill('draft')
  await notes.press('Control+a')
  assert.deepEqual(await notes.evaluate(node => [node.selectionStart,node.selectionEnd]), [0,5])
  await notes.fill('')
  await dialog.getByRole('button',{name:'取消',exact:true}).click()
  if (await page.getByRole('alertdialog').count()) await page.getByRole('button',{name:'放弃更改'}).click()
  await dialog.waitFor({state:'detached'})
  for (const query of ['sam','样例']) {
    await page.getByRole('button', { name: '搜索词库' }).click()
    const input = page.getByRole('textbox', { name: '搜索关键词' })
    if (query === '样例') assert.equal(await input.inputValue(), 'sam')
    await input.fill(query)
    await page.locator('[data-search-result]').waitFor()
    await input.press('Escape')
    await page.getByRole('dialog').waitFor({state:'detached'})
  }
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
  console.log('Browser-only startup, navigation motion, retained search, legacy JSON import, theme persistence and unreadable mirror recovery passed.')
} finally {
  try {
    await browser?.close()
  } finally {
    await server.close()
  }
}
