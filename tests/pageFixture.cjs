const assert = require('node:assert/strict')
const path = require('node:path')

const out = path.resolve(process.env.LEXICON_ARTIFACT_DIR || path.join(__dirname, '..', 'verification'))
const completedGuide = Object.freeze({ name: 'lexicon-guide-v3', value: 'complete' })

/** Electron has already loaded the application. Only a fresh profile needs a reload. */
async function skipGuide(page) {
  const changed = await page.evaluate(({ name, value }) => {
    if (localStorage.getItem(name)) return false
    localStorage.setItem(name, value)
    return true
  }, completedGuide)
  if (changed) await page.reload()
}

/** Input methods own these events. The application must leave them unhandled. */
async function checkComposition(locator, key = 'Enter') {
  for (const detail of [{ isComposing: true }, { keyCode: 229 }]) {
    const result = await locator.evaluate((target, { key, detail }) => {
      const event = new globalThis.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...detail })
      target.dispatchEvent(event)
      return { prevented: event.defaultPrevented, code: event.keyCode, composing: event.isComposing }
    }, { key, detail })
    assert.deepEqual(result, { prevented: false, code: detail.keyCode ?? 0, composing: detail.isComposing ?? false })
  }
}

/** Import a small fixture and wait until its new snapshot is visible in the browser mirror. */
async function importAndWaitForMirror(page, name, fixture) {
  const raw = typeof fixture === 'string' ? fixture : JSON.stringify(fixture)
  const { words, learning } = typeof fixture === 'string' ? JSON.parse(raw) : fixture
  const expected = Object.entries(words).map(([id, word]) => [id, word.text, word.gloss])
  // Startup also saves an empty library. Its first write must never satisfy an empty import.
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('lexicon-state-v1'))?.snapshotAt > 0)
  await page.locator('input[type=file]').setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(raw) })
  const confirm = page.getByRole('alertdialog').getByRole('button', { name: '确认导入', exact: true })
  await confirm.waitFor()
  const previousAt = await page.evaluate(() => JSON.parse(localStorage.getItem('lexicon-state-v1')).snapshotAt)
  await confirm.click()
  await page.waitForFunction(({ previousAt, expected, addCount }) => {
    const copy = JSON.parse(localStorage.getItem('lexicon-state-v1'))
    return copy?.snapshotAt > previousAt && Object.keys(copy.words).length === expected.length &&
      (addCount === undefined || copy.learning.addCount === addCount) &&
      expected.every(([id, text, gloss]) => copy.words[id]?.text === text && copy.words[id].gloss === gloss)
  }, { previousAt, expected, addCount: learning?.addCount })
}

module.exports = { checkComposition, completedGuide, importAndWaitForMirror, out, skipGuide }
