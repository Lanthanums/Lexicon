const { _electron: electron } = require('playwright')
const path = require('node:path')
const assert = require('node:assert/strict')
const root = path.resolve(__dirname, '..')
const out = path.resolve(process.env.LEXICON_ARTIFACT_DIR || path.join(root, 'verification'))
const executablePath = process.env.LEXICON_EXE || undefined

async function run() {
  const app = await electron.launch({
    executablePath,
    args: executablePath ? [] : [root],
    env: { ...process.env, LEXICON_TEST_DATA: path.join(out, 'menu-profile-' + Date.now()) },
  })
  try {
    const page = await app.firstWindow()
    page.setDefaultTimeout(5000)
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.getByRole('button', { name: '退出教学' }).click()
    const trigger = page.getByRole('button', { name: '更多操作' })
    await trigger.click()
    const appearance = page.getByRole('menu', { name: '外观' })
    const settings = page.getByRole('menu', { name: '词库设置' })
    const parent = page.locator('[data-parent="0"]')
    await parent.hover()
    await page.waitForTimeout(60)
    assert.equal(await appearance.count(), 0)
    await appearance.waitFor()
    const a = await parent.boundingBox()
    const b = await appearance.boundingBox()
    const startX = a.x + a.width/2
    const startY = a.y + a.height/2
    // Traverse the second parent on a slow diagonal to the bottom of the first flyout.
    const endX = b.x + b.width
    const endY = b.y + b.height - 28
    const x = (startX + endX)/2
    const y = (startY + endY)/2
    await page.mouse.move(x, y, {steps: 8})
    assert.equal(await page.evaluate(([x,y]) => document.elementFromPoint(x,y).closest('[data-parent]')?.dataset.parent, [x,y]), '1')
    await page.waitForTimeout(360)
    assert.ok(await appearance.isVisible())
    await page.mouse.move(endX-8, endY, { steps: 8 })
    await page.screenshot({ path: path.join(out, 'menu-diagonal.png') })
    await page.mouse.move(startX, startY+44)
    await settings.waitFor()
    await page.mouse.move(400, 560)
    await page.waitForTimeout(80)
    assert.ok(await settings.isVisible())
    await settings.waitFor({state:'detached'})
    await page.keyboard.press('Escape')
    await trigger.click()
    await parent.focus()
    await page.keyboard.press('ArrowLeft')
    await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'menuitemradio')
    assert.ok(await appearance.getByRole('menuitemradio').first().evaluate(el => el === document.activeElement))
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    assert.equal(await page.evaluate(() => localStorage.getItem('lexicon-appearance')), 'light')
    await trigger.click()
    await page.locator('[data-parent="1"]').click()
    await settings.getByText('在线词典').click()
    await page.waitForFunction(() => document.activeElement.id === 'dictionary-title')
    assert.deepEqual(errors, [])
    console.log('Flyout delays, diagonal traversal, keyboard navigation, theme and settings jump passed.')
  } finally {
    await app.close()
  }
}
run().catch(error => {console.error(error); process.exitCode = 1})
