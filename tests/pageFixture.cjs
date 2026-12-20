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

async function checkStartup(page, enabled) {
  if (enabled) await page.waitForFunction(() => performance.getEntriesByName('startup:second-frame').length > 0)
  const stages = await page.evaluate(() => performance.getEntriesByType('mark')
    .filter(mark => mark.name.startsWith('startup:')).map(mark => mark.name.slice('startup:'.length)))
  assert.deepEqual(stages, enabled
    ? ['modules', 'shell', 'read', 'loaded', 'decoded', 'app', 'today', 'second-frame']
    : [])
}

/** Exercise both transport boundaries and a real, bundled shard in the running app. */
async function checkOffline(page) {
  const routes = await page.evaluate(async () => {
    const remote = ['https://example.invalid/daily', '/fwd?url=invalid', '/youdao/test']
    const blocked = await Promise.all(remote.map(url => fetch(url).then(() => false, () => true)))
    const shard = await (await fetch('/wordnet/a.json')).json()
    return { blocked, local: Object.keys(shard.lookup).length > 0 }
  })
  assert.deepEqual(routes, { blocked: [true, true, true], local: true })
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

// Sonner prepends new notices and keeps collapsed or exiting entries in the DOM.
// Only the front, live notice should satisfy an assertion about the latest action.
function frontNotice(page) {
  return page.locator('[data-sonner-toast][data-front=true][data-removed=false]')
}

function readMirror(page) {
  return page.evaluate(() => JSON.parse(localStorage.getItem('lexicon-state-v1')))
}

/** Use after the initial save when an interaction must advance the persisted version. */
async function editAndWaitForMirror(page, edit) {
  const { snapshotAt } = await readMirror(page)
  await edit()
  await page.waitForFunction(before => JSON.parse(localStorage.getItem('lexicon-state-v1'))?.snapshotAt > before, snapshotAt)
  return readMirror(page)
}

/** Call after the action or late response has settled. Flush pending edits even if autosave is delayed. */
async function checkMirrorUnchanged(page, expected) {
  await page.evaluate(() => globalThis.dispatchEvent(new Event('pagehide')))
  assert.deepEqual(await readMirror(page), expected)
}

/** Await each IPC result before testing it. Playwright can treat a pending promise as a truthy predicate. */
async function waitForDiskSnapshot(page, ready, expected = 'the expected revision') {
  const deadline = performance.now() + 30000
  do {
    const raw = await page.evaluate(() => globalThis.lexicon.loadSnapshot())
    if (raw) {
      const state = JSON.parse(raw)
      if (ready(state, raw)) return state
    }
    await new Promise(resolve => setTimeout(resolve, 150))
  } while (performance.now() < deadline)
  throw new Error('Disk snapshot did not reach ' + expected)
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

async function dragMemberAfter(page, grip, target) {
  const start = await grip.boundingBox()
  const end = await target.boundingBox()
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2)
  await page.mouse.down()
  try {
    await page.mouse.move(end.x + 40, end.y + end.height - 5, { steps: 8 })
  } finally {
    await page.mouse.up()
  }
}

module.exports = {
  dragMemberAfter, frontNotice,
  checkComposition, checkOffline, checkStartup, completedGuide, out, skipGuide,
  readMirror, editAndWaitForMirror, checkMirrorUnchanged, importAndWaitForMirror, waitForDiskSnapshot,
}
