const { desktopFixture, out, importBrowserFixture } = require('./desktopFixture.cjs')
const { launchDesktop } = desktopFixture('appearance')
const path = require('node:path')
const fs = require('node:fs/promises')
const assert = require('node:assert/strict')

const report = { checks: [], screenshots: [], errors: [] }
let app, page
const nav = async name => page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name, exact: true }).click()
const check = name => report.checks.push(name)
async function shot(name) {
  await page.locator('[role="status"]').filter({ hasText: '正在打开学习空间' }).waitFor({ state: 'hidden' })
  await page.waitForTimeout(150)
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ path: path.join(out, name + '.png'), fullPage: true, animations: 'disabled' })
  report.screenshots.push(name + '.png')
}
async function dark(expected) {
  await page.waitForFunction(expected => document.documentElement.classList.contains('dark') === expected, expected)
}
async function noOverflow() {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
}
async function checkNativeSurface() {
  const { background, isDark } = await app.evaluate(({ BrowserWindow, nativeTheme }) => ({
    background: BrowserWindow.getAllWindows()[0].getBackgroundColor().toLowerCase(),
    isDark: nativeTheme.shouldUseDarkColors,
  }))
  await dark(isDark)
  const rendered = await page.evaluate(() => {
    const rgb = getComputedStyle(document.body).backgroundColor.match(/\d+/g)
    return '#' + rgb.map(value => Number(value).toString(16).padStart(2, '0')).join('')
  })
  assert.equal(background, rendered)
}

async function checkQuizSetup(theme) {
  const modes = page.getByRole('group', { name: '考查方式' })
  const panel = page.locator('.quiz-start-panel')
  for (const width of [1920, 1280, 820, 390]) {
    await page.setViewportSize({ width, height: 1000 })
    await modes.waitFor()
    const buttons = await modes.getByRole('button').evaluateAll(elements => elements.map(element => {
      const {x, y, width, height} = element.getBoundingClientRect()
      return {x, y, width, height}
    }))
    assert.equal(buttons.length, 6)
    const columns = width >= 640 ? 3 : 2
    const first = buttons[0]
    buttons.forEach((button, i) => {
      assert.ok(Math.abs(button.width - first.width) < 1)
      assert.equal(button.height, first.height)
      assert.equal(button.y, buttons[i - i % columns].y)
      if (i % columns) assert.ok(Math.abs(button.x - buttons[i-1].x - buttons[i-1].width - 16) < 1)
      if (i >= columns) assert.equal(button.y - buttons[i-columns].y, first.height + 16)
    })
    const modeBounds = await modes.boundingBox()
    const panelBounds = await panel.boundingBox()
    const label = await page.locator('#quiz-mode-label').boundingBox()
    assert.equal(modeBounds.y - label.y - label.height, 24)
    if (width >= 1024) {
      const scope = await page.locator('#quiz-scope').boundingBox()
      const count = await page.locator('#quiz-count').boundingBox()
      const start = await panel.locator(':scope > button').boundingBox()
      assert.equal(modeBounds.y, scope.y)
      assert.equal(scope.x, start.x)
      assert.ok(Math.abs(count.x + count.width - start.x - start.width) < 1)
      assert.equal(start.y + start.height, modeBounds.y + modeBounds.height)
      assert.equal(panelBounds.x - modeBounds.x - modeBounds.width, 64)
    } else {
      assert.ok(panelBounds.y - modeBounds.y - modeBounds.height >= 12)
    }
    await noOverflow()
    const note = page.getByRole('heading', { name:'未来 7 天' })
    const empty = page.getByText('还没有复习计划', { exact: true }).locator('..')
    const noteBounds = await note.boundingBox()
    const emptyBounds = await empty.boundingBox()
    assert.ok(emptyBounds.y - noteBounds.y - noteBounds.height >= 15)
  }
  await page.setViewportSize({ width: 1440, height: 1000 })
  await shot('beta2-quiz-layout-' + theme)
}

async function checkSticky(theme) {
  const frame = page.locator('.management-sticky')
  const sticky = page.locator('.management-sticky-inner')
  await sticky.waitFor()
  for (const width of [1440, 820, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.evaluate(() => window.scrollTo(0, 0))
    // After resizing a pinned bar, wait for both CSS motion and the
    // observer's restored reservation before capturing the resting state.
    await page.waitForFunction(() => {
      const bar = document.querySelector('.management-sticky-inner')
      return Math.abs(scrollY)<1 && !document.documentElement.hasAttribute('data-compact') &&
        Math.abs(bar.parentElement.offsetHeight - bar.offsetHeight)<2 && !bar.getAnimations().length
    })
    await page.waitForTimeout(250)
    const before = await sticky.boundingBox()
    await page.evaluate(() => window.scrollTo(0, 670))
    await page.waitForFunction(() => Math.abs(document.querySelector('.management-sticky').getBoundingClientRect().top - 40) < 1 &&
      document.documentElement.hasAttribute('data-compact'))
    await page.waitForTimeout(240)
    const after = await sticky.boundingBox()
    const effect = await sticky.evaluate(element => {
      const glow = getComputedStyle(element, '::before')
      return { filter: glow.backdropFilter, mask: glow.maskImage, pointerEvents: glow.pointerEvents }
    })
    // Pinned controls condense inside a frame that keeps its resting height, so the
    // document height never changes at the pinning point and scrolling stays smooth.
    assert.ok(after.height < before.height, JSON.stringify({width,before,after}))
    assert.ok(Math.abs((await frame.boundingBox()).height - before.height) < 1.5)
    assert.equal(await frame.evaluate(element => getComputedStyle(element).pointerEvents), 'none')
    assert.equal(effect.filter, 'none')
    assert.equal(effect.mask, 'none')
    assert.equal(effect.pointerEvents, 'none')
    assert.equal(await sticky.getByRole('textbox', { name: '录入英文单词' }).isVisible(), true)
    await noOverflow()
    if (width === 1440 || width === 390) {
      const name = `beta2-sticky-${theme}-${width}.png`
      await page.screenshot({ path: path.join(out, name), animations: 'disabled' })
      report.screenshots.push(name)
    }
  }
  await page.setViewportSize({ width: 1440, height: 1000 })
}

async function launch() {
  app = await launchDesktop()
  page = await app.firstWindow()
  page.on('pageerror', e => report.errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error') report.errors.push(m.text()) })
  await page.locator('nav[aria-label=主导航]').waitFor()
}
;(async () => {
  await launch()
  await page.evaluate(() => localStorage.setItem('lexicon-guide-v3', 'complete'))
  await page.reload()
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.getByRole('navigation').waitFor()
  await page.emulateMedia({ colorScheme: null })
  await dark(await app.evaluate(({ nativeTheme }) => nativeTheme.shouldUseDarkColors))
  // Reapplying the current mode need not cause a nativeTheme update event.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBackgroundColor('#abcdef'))
  await page.evaluate(() => window.lexicon.setTheme('system'))
  await checkNativeSurface()
  await page.emulateMedia({ colorScheme: 'light' })
  await nav('设置与备份')
  await dark(false)
  assert.equal(await page.getByRole('button', { name: /跟随系统 随设备/ }).getAttribute('aria-pressed'), 'true')
  assert.equal(await page.getByText(/从旧版|迁移助手/).count(), 0)
  assert.equal(await page.evaluate(() => 'migrateLegacy' in window.lexicon), false)
  for (const invalid of ['invalid', 'constructor', null, ['light']]) {
    await assert.rejects(page.evaluate(mode => window.lexicon.setTheme(mode), invalid), /Unknown appearance/)
  }
  assert.equal(await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource), 'system')
  check('Defaults to system appearance; legacy UI and preload capability removed')
  await page.emulateMedia({ colorScheme: 'dark' }); await dark(true)
  check('System colour scheme changes update the open page without reload')
  await page.getByRole('button', { name: /^浅色 / }).click(); await dark(false)
  assert.equal(await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource), 'light')
  await checkNativeSurface()
  await page.emulateMedia({ colorScheme: 'light' })
  await page.emulateMedia({ colorScheme: 'dark' }); await dark(false)
  await shot('11-settings-light')
  const cards = page.locator('.settings-layout > .settings-card')
  const bounds = await cards.evaluateAll(cards => cards.map(card => { const r=card.getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,b:r.bottom} }))
  for (let i=1;i<bounds.length;i++) { assert.equal(bounds[i].x,bounds[0].x); assert.equal(bounds[i].w,bounds[0].w); assert.ok(bounds[i].y>=bounds[i-1].b) }
  await page.getByRole('button', { name: /^深色 / }).click(); await dark(true)
  assert.equal(await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource), 'dark')
  await checkNativeSurface()
  await shot('12-settings-dark')
  await page.reload(); await dark(true)
  check('Manual override persists across reload and synchronizes Electron nativeTheme')
  await nav('设置与备份')
  await page.getByRole('button', { name: /自定义 API/, exact: false }).click()
  await page.getByRole('dialog').waitFor()
  await shot('13-dialog-dark')
  await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click()
  const fixture = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('lexicon-state-v1'))
    const g = {id:'layout-shape',wordIds:[],kind:'confusable',manual:false,createdAt:1}
    const definitions = [
      ['property', '所有物，财产；地产，房地产；房地产股票（或投资）（properties）；〈法律〉所有权，处置权；特性，性质'],
      ['proprietor', '所有者；业主；经营者'], ['propriety', '得体；礼节；合宜'], ['proprietary', '所有权的；专有的；私有的'],
    ]
    s.words = {}; s.groups = { [g.id]: { ...g, wordIds: [] } }; s.stats = {}; s.synonymSets = {}
    definitions.forEach(([text, gloss], i) => {
      const id = 'fixture-' + i
      s.words[id] = { id, text, gloss, meanings: [], source: 'manual', groupId: g.id, addedAt: i + 1 }
      s.groups[g.id].wordIds.push(id)
    })
    return JSON.stringify(s)
  })
  await nav('设置与备份')
  await importBrowserFixture(page, 'layout-fixture.json', fixture)
  await nav('综合抽查')
  await checkQuizSetup('dark')
  await page.getByRole('button', { name: '看中文 · 选英文 再认练习', exact: true }).click()
  await page.getByRole('button', { name: /^开始/  }).click()
  while (!(await page.locator('.quiz-prompt-text').textContent()).includes('房地产')) {
    const prompt = await page.locator('.quiz-prompt-text').textContent()
    const answer = prompt.includes('业主') ? 'proprietor' : prompt.includes('礼节') ? 'propriety' : 'proprietary'
    await page.locator('.quiz-option').filter({ hasText: new RegExp('^[A-D]\\s*' + answer + '$') }).click()
    await page.waitForTimeout(850)
  }
  await shot('17-quiz-long-dark')
  const prompt = await page.locator('.quiz-prompt').boundingBox()
  const response = await page.locator('.quiz-response').boundingBox()
  // One column: the answers sit directly under the prompt at every width.
  assert.ok(response.y >= prompt.y + prompt.height - 1 && Math.abs(response.x - prompt.x) < 1)
  for (const width of [1920, 1280, 820, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await noOverflow()
    await shot('18-quiz-dark-' + width)
  }
  check('Long quiz definitions and options fit 1920 / 1440 / 1280 / 820 / 390 widths')
  await page.setViewportSize({ width: 1440, height: 1000 })
  await nav('设置与备份')
  await page.getByRole('button', { name: /^浅色 / }).click(); await dark(false)
  await nav('综合抽查'); await shot('19-quiz-long-light')
  // Select the wrong answer and verify correction feedback stays visible.
  await page.locator('.quiz-option').filter({ hasText: 'propriety' }).click()
  await page.getByRole('button', { name: /^(下一题（Enter）|查看本轮结果)$/ }).waitFor()
  await shot('20-quiz-feedback-light')
  await page.getByRole('button', { name: '结束本轮', exact: true }).click()
  await page.locator('.quiz-setup').waitFor()
  await nav('设置与备份')
  await importBrowserFixture(page, 'layout-fixture.json', fixture)
  await nav('综合抽查')
  await checkQuizSetup('light')
  check('Six modes form a responsive 3×2 grid, the start panel aligns on desktop, and forecast empty states have breathing room in both themes')
  await nav('设置与备份')
  for (const width of [820, 390]) {
    await page.setViewportSize({ width, height: 900 }); await noOverflow(); await shot('21-settings-light-' + width)
  }
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.getByRole('button', { name: /^深色 / }).click(); await dark(true)
  const management = JSON.parse(fixture)
  for (let i = 0; i < 48; i++) {
    const id = 'isolated-' + i
    management.words[id] = { id, text: 'example ' + i, gloss: '词库示例', meanings: [], source: 'manual', groupId: id, addedAt: i + 10 }
    management.groups[id] = { id, wordIds: [id], manual: false, createdAt: i + 10 }
  }
  await importBrowserFixture(page, 'scroll-fixture.json', management)
  await nav('录入与管理词汇')
  await checkSticky('dark')
  await nav('设置与备份')
  await page.getByRole('button', { name: /^浅色 / }).click(); await dark(false)
  await nav('录入与管理词汇')
  await checkSticky('light')
  check('Sticky entry and library toolbar condense inside a stable frame with a click-through background')
  await nav('设置与备份')
  await page.getByRole('button', { name: /^深色 / }).click(); await dark(true)
  for (const name of ['今日学习', '录入与管理词汇', '综合抽查', '设置与备份']) {
    await nav(name); await noOverflow(); await shot('22-dark-' + name)
  }
  await app.close(); app = null
  await launch(); await dark(true)
  check('All main sections and dialogs render in dark mode; override survives process relaunch')
  assert.equal(report.errors.length, 0, JSON.stringify(report.errors))
  report.passed = true
})().catch(e => { report.passed = false; report.failure = e.stack; console.error(e); process.exitCode = 1 }).finally(async () => {
  if (app) await app.close().catch(() => {})
  await fs.writeFile(path.join(out, 'appearance-report.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
})
