const assert = require('node:assert/strict')
const path = require('node:path')

const out = path.resolve(process.env.LEXICON_ARTIFACT_DIR || path.join(__dirname, '..', 'verification'))
const completedGuide = Object.freeze({ name: 'lexicon-guide-v3', value: 'complete' })
const mirrorKey = 'lexicon-state-v1'

/** Electron has already loaded the application. Only a fresh profile needs a reload. */
async function skipGuide(page) {
  const changed = await page.evaluate(({ name, value }) => {
    if (localStorage.getItem(name)) return false
    localStorage.setItem(name, value)
    return true
  }, completedGuide)
  if (changed) await page.reload()
}

/** QuickMenu moves focus on the next frame. A visible item can still miss a key. */
async function openQuickMenuForKeyboard(page) {
  await page.getByRole('button', { name: '更多操作', exact: true }).click()
  const first = page.getByRole('menuitem', { name: '外观', exact: true })
  await first.and(page.locator(':focus')).waitFor()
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

// Deliver both clicks to the same render, before React replaces or closes its controls.
function confirmTwice(button) {
  return button.evaluate(node => {
    node.click()
    node.click()
  })
}

// Sonner prepends new notices and keeps collapsed or exiting entries in the DOM.
// Only the front, live notice should satisfy an assertion about the latest action.
function frontNotice(page) {
  return page.locator('[data-sonner-toast][data-front=true][data-removed=false]')
}

function readRawMirror(page, { flush = false } = {}) {
  return page.evaluate(({ key, flush }) => {
    if (flush) globalThis.dispatchEvent(new Event('pagehide'))
    return localStorage.getItem(key)
  }, { key: mirrorKey, flush })
}

async function readMirror(page, options) {
  return JSON.parse(await readRawMirror(page, options))
}

/** Settle startup and earlier edits before timing the next save. Leave the edit itself to autosave. */
async function editAndWaitForMirror(page, edit) {
  const baseline = await readMirror(page, { flush: true })
  assert.ok(baseline?.snapshotAt > 0, 'A mounted workspace must have a saved baseline')
  await edit()
  const { snapshotRevision = 0 } = baseline
  const atLimit = snapshotRevision === Number.MAX_SAFE_INTEGER ? JSON.stringify(baseline) : undefined
  const saved = await page.waitForFunction(({ key, snapshotRevision, atLimit }) => {
    const next = JSON.parse(localStorage.getItem(key))
    if (!next) return false
    if (atLimit) return next.snapshotRevision === snapshotRevision && JSON.stringify(next) !== atLimit && next
    return next.snapshotRevision > snapshotRevision && next
  }, { key: mirrorKey, snapshotRevision, atLimit })
  // Read the exact publication that passed the check, even if a second save has already landed.
  try { return await saved.jsonValue() } finally { await saved.dispose() }
}

/** Call after the action or late response has settled. Flush pending edits even if autosave is delayed. */
async function checkMirrorUnchanged(page, expected) {
  assert.deepEqual(await readMirror(page, { flush: true }), expected)
}

/** Startup, workers and IPC may publish intermediate versions. Test the state and bytes from one read. */
async function waitForSnapshot(page, source, ready, { timeout = 30_000, expected = 'the expected revision', damagedOriginal } = {}) {
  assert.ok(source === 'mirror' || source === 'disk', 'Unknown snapshot source: ' + source)
  const deadline = performance.now() + timeout
  do {
    const raw = source === 'disk'
      ? await page.evaluate(() => globalThis.lexicon.loadSnapshot())
      : await readRawMirror(page)
    if (raw && raw !== damagedOriginal) {
      const state = JSON.parse(raw)
      if (await ready(state, raw)) return { state, raw }
    }
    await new Promise(resolve => setTimeout(resolve, 150))
  } while (performance.now() < deadline)
  throw new Error(source + ' snapshot did not reach ' + expected)
}

/** Import a small fixture and wait until its new snapshot is visible in the browser mirror. */
async function importAndWaitForMirror(page, name, fixture, { includeServices = false } = {}) {
  const raw = typeof fixture === 'string' ? fixture : JSON.stringify(fixture)
  const { words, learning } = typeof fixture === 'string' ? JSON.parse(raw) : fixture
  await page.locator('input[type=file]').setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(raw) })
  const confirm = page.getByRole('alertdialog').getByRole('button', { name: '确认导入', exact: true })
  await confirm.waitFor()
  const services = page.getByRole('alertdialog').getByRole('switch')
  assert.equal(await services.isChecked(), false)
  if (includeServices) await services.click()
  const copy = await editAndWaitForMirror(page, () => confirm.click())
  assert.equal(Object.keys(copy.words).length, Object.keys(words).length)
  if (learning?.addCount !== undefined) assert.equal(copy.learning.addCount, learning.addCount)
  for (const [id, word] of Object.entries(words)) {
    assert.equal(copy.words[id]?.text, word.text)
    assert.equal(copy.words[id]?.gloss, word.gloss)
  }
  return copy
}

/** Check the reservation after layout and CSS motion. Never wait for a faulty height to correct itself. */
async function checkManagementToolbar(page, compact = false) {
  await page.evaluate(() => globalThis.document.fonts.ready)
  await page.waitForFunction(compact => {
    const { document } = globalThis
    const header = document.querySelector('.masthead')
    const frame = document.querySelector('.management-sticky')
    return frame?.clientHeight && document.documentElement.hasAttribute('data-compact') === compact &&
      ![header, frame].some(node => node.getAnimations({ subtree: true }).some(animation =>
        animation.playState === 'running' && Number.isFinite(animation.effect.getComputedTiming().endTime)))
  }, compact, { timeout: 5000 })
  const bounds = await page.evaluate(async () => {
    const { document } = globalThis
    // Allow the final size notification, a stable paint and the reservation update.
    for (let i = 0; i < 4; i++) await new Promise(resolve => globalThis.requestAnimationFrame(resolve))
    const box = node => node.getBoundingClientRect().toJSON()
    const bar = document.querySelector('.management-sticky-inner')
    return {
      header: box(document.querySelector('.masthead')), controls: box(bar), reserved: box(bar.parentElement).height,
      compact: document.documentElement.hasAttribute('data-compact'),
    }
  })
  const { header, controls, reserved } = bounds
  assert.equal(bounds.compact, compact)
  assert.equal(header.y, 0)
  // Fractional Windows display scaling rounds to the nearest physical pixel.
  assert.ok(Math.abs(header.height - (compact ? 40 : 56)) < 1, JSON.stringify(bounds))
  assert.ok(Math.abs(controls.y - header.bottom) < 1, JSON.stringify(bounds))
  if (!compact) assert.ok(Math.abs(reserved - controls.height) < 1, JSON.stringify(bounds))
  return controls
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
  checkManagementToolbar, confirmTwice, dragMemberAfter, frontNotice,
  checkComposition, checkOffline, checkStartup, completedGuide, openQuickMenuForKeyboard, out, skipGuide,
  readRawMirror, readMirror, editAndWaitForMirror, checkMirrorUnchanged, importAndWaitForMirror, waitForSnapshot,
}
