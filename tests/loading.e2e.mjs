import assert from 'node:assert/strict'
import { openSeededLibrary, withBrowser } from './browserFixture.mjs'
import { editAndWaitForMirror, frontNotice, readMirror } from './pageFixture.cjs'

const mirror = JSON.stringify({
  words: { w: { id: 'w', text: 'calm', gloss: '平静', groupId: 'g', source: 'manual', addedAt: 1, meanings: [] } },
  groups: { g: { id: 'g', wordIds: ['w'], manual: false, createdAt: 1 } },
  stats: {}, snapshotAt: 99,
})

for (const chunk of ['App', 'openLibrary', 'librarySnapshots']) {
  await withBrowser(async (page, origin) => {
    page.setDefaultTimeout(5000)
    const path = `**/assets/${chunk}-*.js`
    await page.route(path, route => route.abort())
    await openSeededLibrary(page, origin + '/?profile=1', mirror)
    await page.getByRole('heading', { name: '无法打开学习空间' }).waitFor()
    assert.equal(await page.getByRole('navigation').count(), 0)
    assert.equal(await page.evaluate(() => performance.getEntriesByName('startup:failed').length), 1)
    assert.equal(await page.evaluate(() => performance.getEntriesByName('startup:app').length), 0)
    const snapshot = () => page.evaluate(() => localStorage.getItem('lexicon-state-v1'))
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
    assert.equal(await snapshot(), mirror)
    await page.unroute(path)
    await page.getByRole('button', { name: '重新加载' }).click()
    await page.getByRole('navigation').waitFor()
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('lexicon-state-v1')).snapshotAt > 99)
    assert.deepEqual(JSON.parse(await snapshot()).words, JSON.parse(mirror).words)
  })
}
console.log('Missing startup modules keep storage unchanged and support a manual reload.')

for (const [chunk, tab] of [
  ['Management', '录入与管理词汇'],
  ['Quiz', '综合抽查'],
  ['Settings', '设置与备份'],
  ['ActivityChart', null],
]) {
  await withBrowser(async (page, origin) => {
    page.setDefaultTimeout(5000)
    await page.route(`**/assets/${chunk}-*.js`, route => route.abort())
    await page.goto(origin)
    const nav = page.getByRole('navigation', { name: '主导航' })
    const select = name => nav.getByRole('button', { name, exact: true }).click()
    const draft = page.getByRole('textbox', { name: '录入英文单词' })
    await draft.fill('unfinished')
    if (tab) await select(tab)
    await page.getByRole('alert').filter({ hasText: '暂时无法加载' }).waitFor()
    if (!tab) await page.getByRole('heading', { name: '学习足迹' }).waitFor()
    const other = chunk === 'Settings' ? '综合抽查' : '设置与备份'
    await select(other)
    await page.locator('main [data-page]:visible').waitFor()
    assert.equal(await page.getByRole('alert').filter({ hasText: '暂时无法加载' }).count(), 0)
    await select('今日学习')
    assert.equal(await draft.inputValue(), 'unfinished')
  })
}

for (const chunk of ['GuidedTour', 'GuidePractice', 'Management']) {
  await withBrowser(async (page, origin) => {
    page.setDefaultTimeout(5000)
    await page.route(`**/assets/${chunk}-*.js`, route => route.abort())
    await page.goto(origin)
    const dialog = page.getByRole('dialog')
    if (chunk === 'Management') {
      await dialog.getByRole('button', { name: '开始练习' }).click()
      await dialog.getByRole('button', { name: '选择单词 scout' }).click()
      await dialog.getByRole('button', { name: '形近组', exact: true }).click()
      await dialog.getByText('scout 已加入形近组。').waitFor()
      assert.equal(await dialog.locator('.row-tools').count(), 0)
      await dialog.getByRole('button', { name: '练习目录' }).click()
      await dialog.getByRole('button', { name: '成员排序' }).click()
      await dialog.locator('[data-editor-row-id="guide-stout"] .management-grip').press('ArrowDown')
      await dialog.getByText('stout 已移动至第二位。').waitFor()
      assert.equal(await dialog.locator('.member-tools').count(), 0)
      await dialog.getByRole('button', { name: '退出教学' }).click()
    } else if (chunk !== 'GuidedTour') {
      await dialog.getByRole('button', { name: '开始练习' }).click()
      await dialog.getByRole('alert').filter({ hasText: '示例词库暂时无法加载' }).waitFor()
      assert.equal(await dialog.getByRole('button', { name: '查看演示' }).count(), 0)
      await dialog.getByRole('button', { name: '练习目录' }).click()
      await dialog.getByRole('button', { name: '退出教学' }).click()
    } else {
      await dialog.getByRole('alert').filter({ hasText: '教学暂时无法加载' }).waitFor()
      await dialog.getByRole('button', { name: '关闭' }).click()
      assert.equal(await page.evaluate(() => localStorage.getItem('lexicon-guide-v3')), null)
    }
    await page.getByRole('navigation', { name: '主导航' }).waitFor()
    await page.getByRole('textbox', { name: '录入英文单词' }).fill('available')
  }, { firstRun: true })
}
console.log('Missing workspace modules leave navigation, drafts and unaffected features usable.')

// A mounted page and its window listeners can outlive several library identities.
// Observe the first published snapshot without keeping it alive in the test itself.
async function openTrackedLibrary(page, origin, article) {
  await page.addInitScript(article => {
    if (article) {
      const now = new Date()
      const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, '0')).join('-')
      localStorage.setItem('lexicon-daily-' + day, JSON.stringify({
        wotd: { word: 'today', definition: '今天的释义'.repeat(160) },
        data: { text: 'today', gloss: '今天', meanings: [] },
      }))
    }
    const NativeWorker = window.Worker
    window.Worker = class extends NativeWorker {
      constructor(...args) {
        super(...args)
        this.addEventListener('message', ({ data }) => {
          if (data?.state?.words?.w) window.decoded = new WeakRef(data.state)
        })
      }
    }
    const freeze = Object.freeze
    Object.freeze = value => {
      if (value?.words?.w?.text === 'calm' && value.groups?.g) {
        window.initialRows = [value, value.words, value.words.w].map(row => new WeakRef(row))
        Object.freeze = freeze
      }
      return freeze(value)
    }
  }, article)
  await openSeededLibrary(page, origin, mirror)
  await page.locator('.headword').filter({ hasText: article ? 'today' : 'calm' }).waitFor()
  assert.equal(await page.evaluate(() => window.decoded.deref() === window.initialRows[0].deref()), true)
}

async function assertInitialLibraryReleased(page) {
  const client = await page.context().newCDPSession(page)
  try {
    for (let i = 0; i < 3; i++) await client.send('HeapProfiler.collectGarbage')
    assert.deepEqual(await page.evaluate(() => window.initialRows.map(ref => !!ref.deref())), [false, false, false])
    assert.equal(await page.evaluate(() => !!window.decoded.deref()), false)
  } finally {
    await client.detach()
  }
}

async function checkReleasedLibrary(page, origin, article) {
  await openTrackedLibrary(page, origin, article)
  const button = name => page.getByRole('button', { name, exact: true })
  if (article) {
    await button('综合抽查').click()
    await button('开始抽查').click()
    await page.locator('.quiz-question').waitFor()
  } else {
    await button('录入与管理词汇').click()
    await page.locator('article').first().waitFor()
  }
  await button('设置与备份').click()
  await button('清空全部数据').click()
  await button('全部清空').click()
  await page.waitForFunction(() => !JSON.parse(localStorage.getItem('lexicon-state-v1')).words.w)
  // Publish again and return to the home screen so React can also advance its previous render.
  await page.getByRole('slider', { name: '匹配阈值' }).press('ArrowRight')
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('lexicon-state-v1')).settings.threshold === .71)
  await button('今日学习').click()
  await page.getByRole('textbox', { name: '录入英文单词' }).fill('new entry')
  await assertInitialLibraryReleased(page)
  await page.reload()
  await page.getByRole('navigation').waitFor()
  const restored = await readMirror(page, { flush: true })
  assert.deepEqual(restored.words, {})
  assert.equal(restored.settings.threshold, .71)
}

for (const article of [false, true]) {
  await withBrowser((page, origin) => checkReleasedLibrary(page, origin, article))
}
console.log('Reset releases the previous session after daily study, management and an unfinished quiz.')

await withBrowser(async (page, origin) => {
  // Keep the same dictionary, daily article and library identity throughout these edits.
  await openTrackedLibrary(page, origin, true)
  const button = name => page.getByRole('button', { name, exact: true })
  await button('展开全部').click()
  const draft = page.getByRole('textbox', { name: '录入英文单词' })
  await draft.fill('draft')
  // Leave the quiz mounted without starting a round or retaining questions.
  await button('综合抽查').click()
  await button('开始抽查').waitFor()
  await button('录入与管理词汇').click()
  for (const gloss of ['安静', '镇定', '平静的']) {
    await button('编辑 calm').click()
    await page.getByLabel('编辑 calm 的中文释义', { exact: true }).fill(gloss)
    const saved = await editAndWaitForMirror(page, () => button('保存词条').click())
    assert.equal(saved.words.w.gloss, gloss)
    // A live undo action is entitled to retain the preceding snapshot.
    await frontNotice(page).locator('[data-close-button]').click()
    await page.locator('[data-sonner-toast]').waitFor({ state: 'detached' })
  }
  await button('列表视图').click()
  await button('瀑布流视图').click()
  await button('今日学习').click()
  await page.locator('.headword').filter({ hasText: 'today' }).waitFor()
  assert.equal(await draft.inputValue(), 'draft')
  await button('收起').click()
  await button('展开全部').waitFor()
  await assertInitialLibraryReleased(page)
})
console.log('Mounted quiz setup, article measurement, drag and retry listeners release earlier edits in the same library.')
