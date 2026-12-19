const { randomUUID } = require('node:crypto')
const { mkdir } = require('node:fs/promises')
const path = require('node:path')
const { out } = require('./pageFixture.cjs')

const root = path.resolve(__dirname, '..')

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

module.exports = { desktopFixture }
