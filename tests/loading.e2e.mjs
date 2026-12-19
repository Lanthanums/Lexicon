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
    await page.goto(origin)
    await page.getByRole('heading', { name: '无法打开学习空间' }).waitFor()
    assert.equal(await page.getByRole('navigation').count(), 0)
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
