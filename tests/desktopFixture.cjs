const { randomUUID } = require('node:crypto')
const fs = require('node:fs/promises')
const assert = require('node:assert/strict')
const path = require('node:path')
const { out } = require('./pageFixture.cjs')

const root = path.resolve(__dirname, '..')
// Block external hostname resolution even before the first window has loaded.
const offline = ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND']

async function collectPageErrors(page, errors) {
  const start = errors.length
  page.on('pageerror', error => errors.push(error.message))
  // The first window can execute application code before firstWindow() resolves.
  // Events received during this read may also appear in the Playwright buffer.
  const buffered = (await page.pageErrors()).map(error => error.message)
  for (const message of errors.slice(start)) {
    const overlap = buffered.lastIndexOf(message)
    if (overlap !== -1) buffered.splice(overlap, 1)
  }
  errors.splice(start, 0, ...buffered)
}

/** A suite owns one synthetic profile across restarts. Parallel runs never share it. */
function desktopFixture(suite, {
  continuousFrames = false,
  isolatePointer = continuousFrames,
  reportName = suite,
} = {}) {
  const report = { checks: [], errors: [] }
  let active
  const profile = path.join(out, suite + '-profile-' + randomUUID())

  async function launchDesktop() {
    if (active) throw new Error('Close the previous window before restarting this profile')
    await fs.mkdir(out, { recursive: true })
    const executablePath = process.env.LEXICON_EXE || undefined
    const app = await require('playwright')._electron.launch({
      executablePath,
      args: executablePath ? offline : [...offline, root],
      env: { ...process.env, LEXICON_TEST_DATA: profile },
    })
    try {
      await app.evaluate(async ({ app, session }) => {
        await app.whenReady()
        // The daily feed starts on every launch. An empty response exercises the local fallback
        // without hiding real console errors in the appearance tests.
        const { protocol, webRequest } = session.defaultSession
        protocol.handle('https', request => request.url === 'https://wordoftheday.freeapi.me/'
          ? Response.json({}, { headers: { 'access-control-allow-origin': '*' } })
          : Response.error())
        webRequest.onBeforeRequest({
          urls: ['http://*/*', 'lexicon://app/fwd*', 'lexicon://app/youdao/*'],
        }, (_details, respond) => respond({ cancel: true }))
      })
      const page = await app.firstWindow()
      await collectPageErrors(page, report.errors)
      const offscreen = isolatePointer && process.platform === 'win32'
      if (continuousFrames || offscreen) {
        await app.evaluate(({ BrowserWindow, screen }, options) => {
          for (const win of BrowserWindow.getAllWindows()) {
            if (options.continuousFrames) win.webContents.setBackgroundThrottling(false)
            // Native mouse moves can interrupt hover timers or cancel a drag before dragstart.
            if (options.offscreen) {
              const left = Math.min(...screen.getAllDisplays().map(display => display.bounds.x))
              win.setPosition(left - win.getSize()[0] - 32, 0)
            }
          }
        }, { continuousFrames, offscreen })
      }
      active = app
      return { app, page }
    } catch (error) {
      await app.close().catch(console.error)
      throw error
    }
  }

  async function closeDesktop() {
    // Retain the handle for failure cleanup until Electron actually closes.
    await active?.close()
    active = undefined
  }

  async function run(exercise, onFailure) {
    try {
      await exercise()
      assert.deepEqual(report.errors, [])
      await closeDesktop()
      // A renderer error during shutdown belongs to this run too.
      assert.deepEqual(report.errors, [])
      report.passed = true
    } catch (error) {
      process.exitCode = 1
      report.passed = false
      report.failure = error?.stack ?? String(error)
      console.error(error)
      if (active) {
        try { await onFailure?.() } catch (captureError) { console.error(captureError) }
        // A dirty editor can block a failing suite on a native confirmation.
        await active.evaluate(({ BrowserWindow }) => {
          for (const window of BrowserWindow.getAllWindows()) window.destroy()
        }).catch(console.error)
        await closeDesktop().catch(console.error)
        active = undefined
      }
    }
    const json = JSON.stringify(report, null, 2)
    await fs.writeFile(path.join(out, reportName + '-report.json'), json)
    console.log(json)
  }

  return { profile, report, launchDesktop, closeDesktop, run }
}

module.exports = { desktopFixture }
