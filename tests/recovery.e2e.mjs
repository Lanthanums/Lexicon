import assert from 'node:assert/strict'
import { withBrowser } from './browserFixture.mjs'

await withBrowser(async (page, origin) => {
  await page.addInitScript(() => {
    localStorage.setItem('lexicon-guide-v3', 'complete')
    window.writes = 0
    window.lexicon = {
      loadSnapshot: async () => null,
      saveSnapshot: async () => {},
      hasBeforeImport: async () => true,
      loadBeforeImport: () => new Promise(resolve => { window.finishRead = resolve }),
      saveBeforeImport: async () => { window.writes++ },
      setTheme: async () => {},
    }
  })
  await page.goto(origin)
  await page.getByRole('navigation').getByRole('button', { name: '设置与备份' }).click()
  await page.getByRole('button', { name: '恢复导入前副本', exact: true }).click()
  await page.getByRole('button', { name: '确认恢复', exact: true }).click()
  await page.waitForFunction(() => typeof window.finishRead === 'function')

  await page.locator('input[type=file]').setInputFiles({
    name: 'conflict.json', mimeType: 'application/json', buffer: Buffer.from('{"words":{},"groups":{},"stats":{}}'),
  })
  await page.getByRole('button', { name: '确认导入', exact: true }).click()
  await page.getByText('正在处理另一项词库操作，请稍后重试', { exact: true }).waitFor({ timeout: 5000 })
  assert.equal(await page.evaluate(() => window.writes), 0)

  // An ordinary edit lands while disk is still reading the requested recovery copy.
  const toggle = page.getByRole('switch', { name: '自动分组建议开关' })
  await toggle.click()
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('lexicon-state-v1'))?.learning.enabled === false)
  await page.evaluate(() => window.finishRead(JSON.stringify({ words: {}, groups: {}, stats: {} })))
  const outcome = page.getByText(/^(词库已恢复|备份期间词库发生变化，请重新恢复)$/).last()
  await outcome.waitFor({ timeout: 5000 })
  assert.equal(await outcome.innerText(), '备份期间词库发生变化，请重新恢复')
  assert.equal(await toggle.isChecked(), false)
  assert.equal(await page.evaluate(() => window.writes), 0)
  assert.equal(await page.evaluate(() => localStorage.getItem('lexicon-before-import')), null)
})
console.log('An edit during recovery reads is kept, and the original recovery copy remains intact.')
