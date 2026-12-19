const { randomUUID } = require('node:crypto')
const { mkdir } = require('node:fs/promises')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const out = path.resolve(process.env.LEXICON_ARTIFACT_DIR || path.join(root, 'verification'))

/** A suite owns one synthetic profile across restarts. Parallel runs never share it. */
function desktopFixture(suite, { continuousFrames = false } = {}) {
  const profile = path.join(out, suite + '-profile-' + randomUUID())
  async function launchDesktop() {
    await mkdir(out, { recursive: true })
    const executablePath = process.env.LEXICON_EXE || undefined
    const app = await require('playwright')._electron.launch({
      executablePath,
      args: executablePath ? [] : [root],
      env: { ...process.env, LEXICON_TEST_DATA: profile },
    })
    if (continuousFrames) {
      // Windows may deliver one frame per second during a native drag even in a visible test window.
      // Keep gesture and frame measurements independent of other windows on the test desktop.
      try {
        await app.firstWindow()
        await app.evaluate(({ BrowserWindow }) => {
          for (const win of BrowserWindow.getAllWindows()) win.webContents.setBackgroundThrottling(false)
        })
      } catch (error) {
        await app.close()
        throw error
      }
    }
    return app
  }
  return { profile, launchDesktop }
}

/** Import a small fixture and wait until its new snapshot is visible in the browser mirror. */
async function importBrowserFixture(page, name, fixture) {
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

module.exports = { desktopFixture, importBrowserFixture, out }
