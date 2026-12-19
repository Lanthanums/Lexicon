const { randomUUID } = require('node:crypto')
const { mkdir } = require('node:fs/promises')
const path = require('node:path')
const { out } = require('./pageFixture.cjs')

const root = path.resolve(__dirname, '..')
// Block external hostname resolution even before the first window has loaded.
const offline = ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND']

/** A suite owns one synthetic profile across restarts. Parallel runs never share it. */
function desktopFixture(suite, { continuousFrames = false } = {}) {
  const profile = path.join(out, suite + '-profile-' + randomUUID())
  async function launchDesktop() {
    await mkdir(out, { recursive: true })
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
      if (continuousFrames) {
        // A native drag can throttle animation to one frame per second on Windows.
        await app.firstWindow()
        await app.evaluate(({ BrowserWindow }) => {
          for (const win of BrowserWindow.getAllWindows()) win.webContents.setBackgroundThrottling(false)
        })
      }
      return app
    } catch (error) {
      await app.close()
      throw error
    }
  }
  return { profile, launchDesktop }
}

module.exports = { desktopFixture }
