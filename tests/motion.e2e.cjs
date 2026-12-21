const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { desktopFixture } = require('./desktopFixture.cjs')
const { importAndWaitForMirror, out, readMirror, skipGuide } = require('./pageFixture.cjs')

const { report, run, launchDesktop } = desktopFixture('surface-motion', {
  continuousFrames: true, reportName: 'motion',
})
report.samples = []

const search = { selector: '[data-slot="dialog-content"]', anchor: 'top' }
const confirmation = { selector: '[data-slot="alert-dialog-content"]', anchor: 'center' }
const mastery = { selector: '.management-mastery-popover', anchor: 'trigger' }

// Start before the click, including the first visible frame. Keep each recorder inside its own page handle.
function record(selector) {
  const frames = []
  let next
  function sample() {
    const node = document.querySelector(selector)
    if (node) {
      const style = getComputedStyle(node)
      const box = node.getBoundingClientRect()
      frames.push({
        state: node.dataset.state, opacity: Number(style.opacity), visibility: style.visibility,
        x: box.x, y: box.y, w: box.width, h: box.height, viewport: [innerWidth, innerHeight],
      })
    }
    next = requestAnimationFrame(sample)
  }
  sample()
  return {
    opened() {
      const last = frames.at(-1)
      if (last?.state !== 'open' || last.opacity < .99 || last.visibility === 'hidden') return false
      const node = document.querySelector(selector)
      return node && !node.getAnimations().some(animation => animation.playState === 'running')
    },
    stop() {
      cancelAnimationFrame(next)
      return frames
    },
  }
}

function checkFrames(frames, anchor, state, label) {
  const visible = frames.filter(frame => frame.visibility !== 'hidden' && frame.opacity >= .02)
  assert.ok(visible.some(frame => frame.state === state), label + ' sampled a visible ' + state + ' frame')
  for (const { x, y, w, h, viewport: [width, height] } of visible) {
    assert.ok(x >= -1 && y >= -1 && x + w <= width + 1 && y + h <= height + 1,
      label + ' visible frame stays on screen')
    if (anchor === 'trigger') continue
    assert.ok(Math.abs(x + w / 2 - width / 2) < 1.5, label + ' centered x during motion')
    if (anchor === 'top') assert.ok(Math.abs(y - height * .12) < 1.5, label + ' anchored top during motion')
    else assert.ok(Math.abs(y + h / 2 - height / 2) < 1.5, label + ' centered y during motion')
  }
}

async function measure({ selector, anchor }, state, trigger, label) {
  const page = trigger.page()
  const recorder = await page.evaluateHandle(record, selector)
  let frames
  try {
    await trigger.click()
    if (state === 'open') await page.waitForFunction(rec => rec.opened(), recorder, { timeout: 5000 })
    else await page.locator(selector).waitFor({ state: 'detached', timeout: 5000 })
  } finally {
    try {
      frames = await recorder.evaluate(rec => rec.stop())
      report.samples.push({ label, frames: frames.length })
      await fs.writeFile(path.join(out, 'motion-frames-' + label + '.json'), JSON.stringify(frames, null, 2))
    } finally {
      await recorder.dispose()
    }
  }
  checkFrames(frames, anchor, state, label)
}

run(async () => {
  const { page } = await launchDesktop()
  const nav = name => page.getByRole('navigation').getByRole('button', { name, exact: true }).click()
  const button = name => page.getByRole('button', { name, exact: true })
  const dialogButton = name => page.getByRole('dialog').getByRole('button', { name, exact: true })
  const confirmButton = name => page.getByRole('alertdialog').getByRole('button', { name, exact: true })
  await page.locator('nav').waitFor()
  await skipGuide(page)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await nav('录入与管理词汇')
    await button('搜索词库').waitFor()
    for (let i = 0; i < 3; i++) {
      await measure(search, 'open', button('搜索词库'), 'search-open-' + width + '-' + i)
      await measure(search, 'closed', dialogButton('关闭'), 'search-close-' + width + '-' + i)
      assert.equal(await page.getByRole('dialog').count(), 0)
    }
    await nav('设置与备份')
    await measure(confirmation, 'open', button('清空全部数据'), 'confirm-open-' + width)
    await measure(confirmation, 'closed', confirmButton('取消'), 'confirm-close-' + width)
  }
  report.checks.push('Repeated real search and destructive-confirmation open/close samples at 1440/390 show no displaced visible frame; centering survives every fade frame and closing portals unmount')

  const state = await readMirror(page, { flush: true })
  state.words.example = {
    id: 'example', text: 'example', gloss: '合成动画测试', meanings: [], source: 'manual', groupId: 'example', addedAt: 1,
  }
  state.groups.example = { id: 'example', wordIds: ['example'], manual: false, createdAt: 1 }
  await importAndWaitForMirror(page, 'synthetic-motion-surfaces.json', state)
  await nav('录入与管理词汇')
  await button('编辑 example').click()
  await measure(mastery, 'open', button(/^调整 example 的熟练度/), 'mastery-open')
  const slider = page.getByRole('slider')
  await slider.focus()
  const before = Number(await slider.getAttribute('aria-valuenow'))
  await slider.press('ArrowRight')
  assert.ok(Number(await slider.getAttribute('aria-valuenow')) > before)
  await button('完成').click()
  await dialogButton('取消').click()
  await confirmButton('放弃更改').click()
  report.checks.push('Mastery popover positions before visible frames and its slider updates immediately; normal personal-editor unsaved-change protection remains enabled')

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await nav('综合抽查')
  assert.equal(await page.locator('[data-page]:not([hidden])').evaluate(el => getComputedStyle(el).transform), 'none')
  await nav('录入与管理词汇')
  await button('搜索词库').click()
  const duration = await page.getByRole('dialog').evaluate(el => getComputedStyle(el).animationDuration)
  assert.ok(parseFloat(duration) < .01)
  await dialogButton('关闭').click()
  report.checks.push('Reduced motion shortens modal motion and page changes do not introduce transformed containing blocks')
})
