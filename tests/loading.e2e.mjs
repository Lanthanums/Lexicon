import assert from 'node:assert/strict'
import { withBrowser } from './browserFixture.mjs'

const mirror = JSON.stringify({
  words: { w: { id: 'w', text: 'calm', gloss: '平静', groupId: 'g', source: 'manual', addedAt: 1, meanings: [] } },
  groups: { g: { id: 'g', wordIds: ['w'], manual: false, createdAt: 1 } },
  stats: {}, snapshotAt: 99,
})

for (const chunk of ['App', 'librarySnapshots']) {
  await withBrowser(async (page, origin) => {
    page.setDefaultTimeout(5000)
    const path = `**/assets/${chunk}-*.js`
    await page.route(path, route => route.abort())
    await page.addInitScript(raw => {
      if (!sessionStorage.getItem('seeded')) {
        localStorage.setItem('lexicon-state-v1', raw)
        sessionStorage.setItem('seeded', '1')
      }
    }, mirror)
    await page.goto(origin + '/?profile=1')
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
