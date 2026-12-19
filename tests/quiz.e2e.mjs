import assert from 'node:assert/strict'
import { withBrowser } from './browserFixture.mjs'

await withBrowser(async (page, origin) => {
  await page.addInitScript(() => {
    const ids = ['adapt', 'adept', 'adopt', 'apple', 'baker']
    const words = Object.fromEntries(ids.map((id, i) => [id, {
      id, text: id, gloss: '词义' + (i + 1), meanings: [], groupId: id, source: 'manual', addedAt: i,
    }]))
    const groups = Object.fromEntries(ids.map(id => [id, { id, wordIds: [id], manual: false, createdAt: 1 }]))
    const customSets = { test: { id: 'test', name: '自选范围', wordIds: ids.slice(0, 2), notes: '', createdAt: 4 } }
    const synonymSets = { s: { id: 's', name: '近义范围', wordIds: ids, notes: '', createdAt: 3 } }
    localStorage.setItem('lexicon-guide-v3', 'complete')
    localStorage.setItem('lexicon-state-v1', JSON.stringify({ words, groups, customSets, synonymSets, stats: {} }))
  })
  page.setDefaultTimeout(6000)
  await page.goto(origin)
  const button = name => page.getByRole('button', { name, exact: true })
  const quiz = button('综合抽查')
  const scope = page.locator('#quiz-scope')
  await quiz.click()
  await scope.click()
  await page.getByRole('option', { name: /自选范围/ }).click()
  assert.match(await scope.innerText(), /自选范围/)
  await button('录入与管理词汇').click()
  await page.locator('[data-card-id="test"]').getByRole('button', { name: /^编辑 / }).click()
  await button('解散关系组').click()
  await page.locator('[data-slot=popover-content]').getByRole('button', { name: '解散关系组' }).click()
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  await quiz.click()
  assert.match(await scope.innerText(), /全部单词（5）/)
  assert.ok(await button('开始抽查').isEnabled())
})
console.log('Dissolving the selected custom group resets the retained quiz setup to all words.')
