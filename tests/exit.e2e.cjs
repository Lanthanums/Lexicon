const { desktopFixture } = require('./desktopFixture.cjs')
const { skipGuide, waitForSnapshot, readRawMirror } = require('./pageFixture.cjs')
const fs = require('node:fs/promises')
const path = require('node:path')
const assert = require('node:assert/strict')

const { report, run, launchDesktop, closeDesktop, profile } = desktopFixture('exit', { isolatePointer: true })
const latest = path.join(profile, 'backups', 'latest.json')
const exported = path.join(profile, 'exit-export.json')
let app, page, toggle

async function launch() {
  ;({ app, page } = await launchDesktop())
  await page.getByRole('navigation').waitFor()
  await skipGuide(page)
  await page.getByRole('button', { name: '设置与备份', exact: true }).click()
  toggle = page.getByRole('switch', { name: '自动分组建议开关' })
  await toggle.waitFor()
  await waitForSnapshot(page, 'disk', s => s.snapshotRevision > 0)
}

async function failSaves({ mirror = true } = {}) {
  await app.evaluate(({ dialog, session }, { latest, exported }) => {
    const disk = process.getBuiltinModule('node:fs/promises')
    const rename = disk.rename
    const probe = globalThis.exitProbe = { writes: 0, prompts: 0, failed: true }
    disk.rename = async (from, to) => {
      if (to === latest) {
        probe.writes++
        if (probe.delay) await probe.delay.promise
        if (probe.failed) throw Object.assign(Error('Synthetic disk full'), { code:'ENOSPC' })
      }
      return rename(from, to)
    }
    session.defaultSession.on('will-download', (_event, item) => {
      item.setSavePath(exported)
      item.once('done', (_event, result) => { probe.downloaded = result })
    })
    dialog.showMessageBox = async (_win, options) => {
      probe.prompts++
      const { buttons, cancelId, defaultId, detail, message } = options
      probe.prompt?.resolve({ buttons, cancelId, defaultId, detail, message })
      return probe.answer.promise
    }
  }, { latest, exported })
  if (mirror) await page.evaluate(() => {
    const set = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === 'lexicon-state-v1' && !window.allowWrite) throw new DOMException('Synthetic quota', 'QuotaExceededError')
      return set.call(this, key, value)
    }
  })
}

async function requestClose() {
  return app.evaluate(async ({ BrowserWindow }) => {
    const probe = globalThis.exitProbe
    const window = BrowserWindow.getAllWindows()[0]
    probe.prompt = Promise.withResolvers()
    probe.answer = Promise.withResolvers()
    const timer = setTimeout(() => probe.prompt.reject(Error('Missing exit decision')), 6000)
    try {
      window.close()
      window.close()
      return await probe.prompt.promise
    } finally { clearTimeout(timer) }
  })
}

async function choose(prompt, label) {
  const index = prompt.buttons.indexOf(label)
  assert.ok(index >= 0, label)
  await app.evaluate((_, response) => globalThis.exitProbe.answer.resolve({response}), index)
}

run(async () => {
  await launch()
  const baseline = await waitForSnapshot(page, 'disk', s => s.learning.enabled)
  await failSaves()
  await toggle.click()
  await page.getByText('词库未能保存，请立即导出备份', { exact:true }).waitFor()
  const cancel = await requestClose()
  assert.equal(cancel.buttons[cancel.cancelId], '继续使用')
  assert.equal(cancel.buttons[cancel.defaultId], '重试保存')
  assert.match(cancel.message, /未能保存/)
  assert.equal(await app.evaluate(() => globalThis.exitProbe.prompts), 1)
  await choose(cancel, '继续使用')
  assert.equal(await toggle.isChecked(), false)
  assert.equal(await readRawMirror(page), baseline.raw)
  assert.equal(await fs.readFile(latest, 'utf8'), baseline.raw)
  report.checks.push('Failure on both stores blocks duplicate close requests and cancel keeps the edit')

  const backup = await requestClose()
  await choose(backup, '导出普通备份')
  const state = await app.evaluate(async () => {
    const probe = globalThis.exitProbe
    for (let i = 0; i < 100 && !probe.downloaded; i++) await new Promise(resolve => setTimeout(resolve, 50))
    return probe.downloaded
  })
  assert.equal(state, 'completed')
  const saved = JSON.parse(await fs.readFile(exported, 'utf8'))
  assert.equal(saved.learning.enabled, false)
  assert.deepEqual(Object.keys(saved.settings), ['threshold'])
  assert.equal(page.isClosed(), false)
  report.checks.push('Emergency export saves the pending edits without services and leaves the window open')

  const retry = await requestClose()
  await app.evaluate(() => { globalThis.exitProbe.failed = false })
  await page.evaluate(() => { window.allowWrite = true })
  const closed = page.waitForEvent('close', {timeout:6000})
  await choose(retry, '重试保存')
  await closed
  await closeDesktop()
  await launch()
  assert.equal(await toggle.isChecked(), false)
  await waitForSnapshot(page, 'disk', s => !s.learning.enabled)
  report.checks.push('A successful retry exits and opens the saved edits on relaunch')

  await failSaves()
  await toggle.click()
  const discard = await requestClose()
  const confirmed = page.waitForEvent('close', {timeout:6000})
  await choose(discard, '放弃未保存的修改并退出')
  await confirmed
  await closeDesktop()
  await launch()
  assert.equal(await toggle.isChecked(), false)
  report.checks.push('Explicit discard when neither copy saved retains the prior revision')

  await failSaves({ mirror:false })
  await toggle.click()
  const partial = await requestClose()
  assert.match(partial.detail, /浏览器副本/)
  const partialExit = page.waitForEvent('close', {timeout:6000})
  await choose(partial, '使用浏览器副本退出')
  await partialExit
  await closeDesktop()
  await launch()
  assert.equal(await toggle.isChecked(), true)
  await waitForSnapshot(page, 'disk', s => s.learning.enabled)
  report.checks.push('When only the mirror saved, the warning identifies it and the next launch restores it')

  await failSaves({ mirror:false })
  await app.evaluate(() => {
    globalThis.exitProbe.failed = false
    globalThis.exitProbe.delay = Promise.withResolvers()
  })
  await toggle.click()
  await waitForSnapshot(page, 'mirror', s => !s.learning.enabled)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
  await toggle.click()
  const flushed = page.waitForEvent('close', {timeout:6000})
  await app.evaluate(() => globalThis.exitProbe.delay.resolve())
  await flushed
  await closeDesktop()
  await launch()
  assert.equal(await toggle.isChecked(), true)
  report.checks.push('Closing waits for an in-flight save and rechecks edits made before it completes')
})
