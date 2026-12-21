import assert from 'node:assert/strict'
import { confirmTwice, frontNotice, checkComposition, editAndWaitForMirror, importAndWaitForMirror, readMirror } from './pageFixture.cjs'
import { installPendingBackup, openSeededLibrary, withBrowser } from './browserFixture.mjs'

await withBrowser(async (page, origin) => {
  page.setDefaultTimeout(5000)
  await page.clock.install()
  await page.goto(origin)
  const guide = page.getByRole('dialog')
  const button = name => guide.getByRole('button', { name, exact: true })
  await button('操作练习').click()
  for (const lesson of ['熟练度', '成员排序']) {
    await button(lesson).click()
    const grip = guide.locator('[data-editor-row-id="guide-stout"] .management-grip')
    const target = guide.locator('[data-editor-row-id="guide-spout"]')
    await grip.hover({ force: true })
    const enabled = lesson === '成员排序'
    assert.equal(await grip.isEnabled(), enabled)
    await grip.dispatchEvent('pointerdown', { pointerType: 'touch', button: 0 })
    await page.clock.fastForward(500)
    const box = await target.boundingBox()
    assert.ok(box)
    await grip.dispatchEvent('pointermove', {
      pointerType: 'touch', clientX: box.x + 25, clientY: box.y + box.height - 5,
    })
    await grip.dispatchEvent('pointerup', { pointerType: 'touch' })
    if (enabled) await guide.getByText('stout 已移动至第二位。').waitFor()
    const first = await guide.locator('[data-editor-row-id]').first().getAttribute('data-editor-row-id')
    assert.equal(first, enabled ? 'guide-spout' : 'guide-stout')
    await button('练习目录').click()
  }
}, { firstRun: true, pageOptions: { reducedMotion: 'reduce', viewport: { width: 390, height: 900 } } })
console.log('A touch hold reorders members only when the lesson enables the grip.')

async function removeFirstMeaning(page, dialog) {
  await dialog.getByRole('button', { name: '移除此条释义' }).first().click()
  const popover = page.locator('[data-slot=popover-content]')
  await confirmTwice(popover.getByRole('button', { name: '确认', exact: true }))
  await popover.waitFor({ state: 'detached' })
}

async function openMemberEditor(page, origin, size = 3, { word, group } = {}) {
  const ids = ['adapt', 'adept', 'adopt']
  while (ids.length < size) ids.push('term' + ids.length)
  const words = Object.fromEntries([...ids, 'adage'].map((id, index) => [id, {
    id, text: id, gloss: index > 3 && index % 2 ? '长释义'.repeat(40) : '例词',
    meanings: [{ pos: 'v.', en: 'example' }], source: 'manual',
    groupId: id === 'adage' ? 'other' : 'g', addedAt: 1,
  }]))
  const groups = {
    g: { id: 'g', wordIds: ids, manual: true, createdAt: 1 },
    other: { id: 'other', wordIds: ['adage'], manual: false, createdAt: 1 },
  }
  Object.assign(words.adapt, word)
  Object.assign(groups.g, group)
  page.setDefaultTimeout(6000)
  await openSeededLibrary(page, origin, { words, groups, stats: {} })
  await page.getByRole('button', { name: '录入与管理词汇' }).click()
  await page.locator('[data-card-id="g"]').getByRole('button', { name: /^编辑 / }).click()
  return page.getByRole('dialog')
}

await withBrowser(async (page, origin) => {
  const dialog = await openMemberEditor(page, origin, 3, {
    group: { name: '甲\r\n乙', notes: '先\r后' },
    word: { phonetic: 'first\nsecond', meanings: [{ pos: 'n.\rv.', en: 'first\r\nsecond' }] },
  })
  const field = name => dialog.getByLabel(name, { exact: true })
  await dialog.locator('[data-editor-row-id="adapt"]').getByRole('button', { name: '编辑词条' }).click()
  const notes = field('笔记')
  await notes.fill('先后')
  assert.ok(await notes.evaluate(node => node === document.activeElement && node.tagName === 'TEXTAREA'))
  await notes.fill('先\n后')
  for (const label of ['组名', '笔记', '编辑 adapt 的音标', 'adapt 第 1 条词性']) {
    await field(label).press('Control+End')
    await field(label).press('x')
  }
  const save = dialog.getByRole('button', { name: '保存修改' })
  const result = await editAndWaitForMirror(page, () => save.click())
  assert.equal(result.groups.g.name, '甲\n乙x')
  assert.equal(result.groups.g.notes, '先\n后x')
  assert.equal(result.words.adapt.phonetic, 'first\nsecondx')
  assert.deepEqual(result.words.adapt.meanings, [{ pos: 'n.\nv.x', en: 'first\r\nsecond' }])
})
console.log('Editing short fields from backups keeps line breaks, the caret and untouched definitions.')

await withBrowser(async (page, origin) => {
  const dialog = await openMemberEditor(page, origin)
  const label = dialog.getByLabel('组名', { exact: true })
  const save = () => editAndWaitForMirror(page, () => dialog.getByRole('button', { name: '保存修改' }).click())
  const manual = 'adapt / adept / adopt'
  await label.fill(manual)
  assert.equal((await save()).groups.g.nameSource, 'manual')
  await page.reload()
  await page.getByRole('button', { name: '录入与管理词汇' }).click()
  await page.locator('[data-card-id="g"]').getByRole('button', { name: /^编辑 / }).click()
  assert.equal(await label.inputValue(), manual)
  await label.fill('')
  const group = (await save()).groups.g
  assert.equal(group.name, undefined)
  assert.equal(group.nameSource, 'auto')
})
console.log('Manual member-list titles survive reload and clearing a name restores automatic titles.')

async function memberOperation(page, dialog, text, title) {
  await dialog.getByRole('button', { name: '管理「' + text + '」的成员操作' }).click()
  const popover = page.locator('[data-slot=popover-content]')
  await popover.getByRole('button', { name: new RegExp('^' + title) }).click()
  await confirmTwice(popover.getByRole('button', { name: title, exact: true }))
  await dialog.locator('[data-editor-row-id="' + text + '"]').waitFor({ state: 'detached' })
}

await withBrowser(async (page, origin) => {
  const dialog = await openMemberEditor(page, origin)
  const notes = dialog.getByLabel('笔记', { exact: true })
  const trigger = dialog.getByRole('button', { name: '管理「adapt」的成员操作' })
  for (const reopen of [false, true]) {
    await memberOperation(page, dialog, 'adapt', '移出本组')
    if (reopen) {
      await dialog.getByRole('button', { name: '取消', exact: true }).click()
      await dialog.waitFor({ state: 'detached' })
      await page.locator('[data-card-id="g"]').getByRole('button', { name: /^编辑 / }).click()
      await notes.fill('保留新编辑器的笔记')
    }
    // Activate the action without moving focus to the toast itself.
    await frontNotice(page).getByRole('button', { name: '撤销' }).evaluate(node => node.click())
    await trigger.waitFor()
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const expected = reopen ? notes : trigger
    assert.equal(await expected.evaluate(node => document.activeElement === node), true, reopen ? 'new draft' : 'original draft')
  }
  assert.equal(await notes.inputValue(), '保留新编辑器的笔记')
}, { pageOptions: { reducedMotion: 'reduce' } })
console.log('A membership undo restores focus only in the editor that removed the word.')

await withBrowser(async (page, origin) => {
  const dialog = await openMemberEditor(page, origin)
  const button = name => dialog.getByRole('button', { name, exact: true })
  const popover = page.locator('[data-slot=popover-content]')
  const group = await dialog.getByRole('heading', { level: 2 }).textContent()
  const title = '从「' + group + '」移出「adapt」？'
  const name = dialog.getByLabel('组名', { exact: true })
  await name.fill('尚未提交的新名称')
  await button('添加成员').click()
  await button('移出「adapt」').click()
  await popover.getByText(title, { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await button('管理成员').click()
  await button('管理「adapt」的成员操作').click()
  await popover.getByRole('button', { name: /^移出本组/ }).click()
  await popover.getByText(title, { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await name.fill('')
  await button('取消').click()
  await page.getByRole('button', { name: '编辑 adage', exact: true }).click()
  await button('添加成员').click()
  await button('添加 adapt').click()
  await dialog.getByRole('heading', { name: '管理「adage」' }).waitFor()
  await button('保存并成组').waitFor()
  assert.equal(await button('移出「adage」').count(), 0)
  await button('移出「adapt」').waitFor()
  await button('管理成员').click()
  await button('管理「adage」的成员操作').click()
  assert.equal(await popover.getByRole('button', { name: /^移出本组/ }).isDisabled(), true)
}, { pageOptions: { reducedMotion: 'reduce' } })
console.log('Both member views identify the same removal and protect the isolated word that started a group.')

await withBrowser(async (page, origin) => {
  const dialog = await openMemberEditor(page, origin)
  const name = dialog.getByLabel('组名', { exact: true })
  const notes = dialog.getByLabel('笔记', { exact: true })
  const submit = dialog.getByRole('button', { name: '保存修改' })
  const members = async () =>
    dialog.locator('[data-editor-row-id]').evaluateAll((rows) => rows.map((row) => row.dataset.editorRowId))
  const grip = dialog.getByRole('button', { name: /拖动「adapt」排序/ })
  for (const field of [name, notes]) assert.equal(await field.evaluate(node => node.tagName), 'INPUT')
  await name.fill('临时组名')
  await notes.fill('临时笔记')
  await grip.press('ArrowDown')
  const saved = await editAndWaitForMirror(page, () => submit.click())
  assert.deepEqual(saved.groups.g.wordIds, ['adept', 'adapt', 'adopt'])
  await page
    .locator('[data-card-id="g"]')
    .getByRole('button', { name: /^编辑 / })
    .click()
  await dialog.locator('[data-editor-row-id="adapt"]').getByRole('button', { name: '编辑词条' }).click()
  await dialog.getByLabel('编辑 adapt 的用法笔记', { exact: true }).fill('保留我的输入')
  const undo = frontNotice(page).locator('button').filter({ hasText: '撤销' })
  const reverted = await editAndWaitForMirror(page, () => undo.click())
  assert.equal(await name.inputValue(), '')
  assert.equal(await notes.inputValue(), '')
  assert.deepEqual(await members(), reverted.groups.g.wordIds)
  const result = await editAndWaitForMirror(page, () => submit.click())
  assert.equal(result.groups.g.name, reverted.groups.g.name)
  assert.equal(result.groups.g.notes ?? '', reverted.groups.g.notes ?? '')
  assert.deepEqual(result.groups.g.wordIds, reverted.groups.g.wordIds)
  assert.equal(result.words.adapt.usageNote, '保留我的输入')
})
console.log('A reopened editor preserves group undo and the new word note in the same save.')

await withBrowser(async (page, origin) => {
  const dialog = await openMemberEditor(page, origin)
  const button = name => dialog.getByRole('button', { name, exact: true })
  await button('取消').click()
  await page.getByRole('button', { name: '新建词组' }).click()
  await dialog.getByRole('radio', { name: '近义组' }).click()
  for (const word of ['adapt', 'adept']) await button('添加 ' + word).click()
  const save = button('创建关系组')
  await page.evaluate(() => {
    const next = crypto.randomUUID.bind(crypto)
    crypto.randomUUID = () => {
      crypto.randomUUID = next
      throw new Error('synthetic group creation failure')
    }
  })
  await save.click()
  await page.getByText('更改未保存', { exact: true }).waitFor()
  const saved = await editAndWaitForMirror(page, () => confirmTwice(save))
  assert.deepEqual(Object.values(saved.synonymSets).map(group => group.wordIds), [['adapt', 'adept']])
  await page.locator('[data-card-kind=synonym]').getByRole('button', { name: /^编辑 / }).click()
  const update = button('保存修改')
  assert.equal(await update.isEnabled(), true)
  const undo = frontNotice(page).getByRole('button', { name: '撤销' })
  const restored = await editAndWaitForMirror(page, () => undo.click())
  assert.deepEqual(restored.synonymSets, {})
  await dialog.getByRole('alert').getByText('关系或单词已不存在').waitFor()
  assert.equal(await update.isDisabled(), true)
  assert.equal(await dialog.getByLabel('组名', { exact: true }).isDisabled(), true)
})
console.log('A failed group save can be retried. Repeated confirmation creates and undoes exactly one group.')

await withBrowser(async (page, origin) => {
  const dialog = await openMemberEditor(page, origin)
  const active = page.locator('.management-editor-dialog')
  const alert = page.getByRole('alertdialog')
  const name = dialog.getByLabel('组名', { exact: true })
  const pointerEvents = locator => locator.evaluate(node => getComputedStyle(node).pointerEvents)
  await name.fill('未保存的组名')
  assert.equal(await pointerEvents(active), 'auto')
  assert.equal(await pointerEvents(page.locator('body')), 'none')
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await alert.waitFor()
  assert.equal(await pointerEvents(active), 'none')
  assert.equal(await pointerEvents(alert), 'auto')
  const viewport = { x: 0, y: 0, ...page.viewportSize() }
  for (const slot of ['dialog-overlay', 'alert-dialog-overlay']) {
    assert.deepEqual(await page.locator(`[data-slot="${slot}"]`).boundingBox(), viewport)
  }
  const resume = alert.getByRole('button', { name: '继续编辑' })
  assert.ok(await resume.evaluate(node => node === document.activeElement))
  await resume.click()
  await alert.waitFor({ state: 'detached' })
  assert.equal(await pointerEvents(active), 'auto')
  await name.fill('继续编辑的组名')
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await alert.getByRole('button', { name: '放弃更改' }).click()
  await active.waitFor({ state: 'detached' })
  await alert.waitFor({ state: 'detached' })
  await page.waitForFunction(() => getComputedStyle(document.body).pointerEvents === 'auto')
  await page.getByRole('button', { name: '设置与备份', exact: true }).click()
})
console.log('Only the top modal accepts pointer events, and closing it restores the prior layer.')

await withBrowser(async (page, origin) => {
  const dialog = await openMemberEditor(page, origin)
  const row = dialog.locator('[data-editor-row-id="adapt"]')
  const gloss = dialog.getByLabel('编辑 adapt 的中文释义', { exact: true })
  await row.getByRole('button', { name: '编辑词条' }).click()
  await gloss.fill('  ')
  await dialog.getByLabel('编辑 adapt 的用法笔记', { exact: true }).fill('待保存的笔记')
  await row.getByRole('button', { name: '收起词条编辑' }).click()
  await row.getByRole('button', { name: '管理「adapt」的成员操作' }).click()
  const menu = page.locator('.member-menu')
  await menu.getByRole('button', { name: /^移出本组/ }).click()
  const detached = await editAndWaitForMirror(page, () => menu.getByRole('button', { name: '移出本组', exact: true }).click())
  await row.waitFor({ state: 'detached' })
  assert.deepEqual(detached.groups.g.wordIds, ['adept', 'adopt'])
  const save = dialog.getByRole('button', { name: '保存修改', exact: true })
  await save.click()
  await page.getByText('中文释义不能为空', { exact: true }).waitFor()
  await dialog.locator('textarea[aria-label="编辑 adapt 的中文释义"]:focus').waitFor()
  const label = dialog.getByText(/「adapt」已移出本组/)
  await label.waitFor()
  assert.ok(await label.evaluate(node => node.getBoundingClientRect().top >= node.closest('ul').getBoundingClientRect().top - 1))
  assert.equal((await readMirror(page)).words.adapt.gloss, '例词')
  assert.equal(await row.count(), 0)
  await gloss.fill('适应')
  const saved = await editAndWaitForMirror(page, () => save.click())
  assert.deepEqual(saved.groups.g.wordIds, ['adept', 'adopt'])
  assert.equal(saved.words.adapt.gloss, '适应')
  assert.equal(saved.words.adapt.usageNote, '待保存的笔记')
}, { pageOptions: { viewport: { width: 320, height: 640 }, reducedMotion: 'reduce' } })
console.log('A detached word can be corrected and saved without joining the group again.')

await withBrowser(async (page, origin) => {
  const dialog = await openMemberEditor(page, origin, 1002)
  const list = dialog.locator('ul[aria-label^="已选单词"]')
  const bounds = await list.evaluate(async node => {
    await document.fonts.ready
    node.scrollTop = node.scrollHeight
    for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame)
    const last = node.lastElementChild
    const number = last.querySelector('.management-grip').nextElementSibling
    const range = document.createRange()
    range.selectNodeContents(number)
    const label = row => row.querySelector('.font-word').getBoundingClientRect()
    return {
      index: number.textContent,
      bottom: last.getBoundingClientRect().bottom - node.getBoundingClientRect().bottom,
      gap: label(last).left - range.getBoundingClientRect().right,
      indent: label(last).left - label(node.firstElementChild).left,
    }
  })
  assert.equal(bounds.index, '1002')
  assert.ok(Math.abs(bounds.bottom) <= 1, 'scrolling to the end must reach the last member in one step')
  assert.ok(bounds.gap >= 7, 'wide ordinals must preserve the gap before the word')
  assert.equal(bounds.indent, 0, 'short and long ordinals share a column')

  await dialog.getByRole('button', { name: '添加成员' }).click()
  const expand = dialog.getByRole('button', { name: '查看全部成员' })
  await expand.waitFor()
  for (const viewport of [{ width: 390, height: 900 }, { width: 1280, height: 720 }]) {
    await page.setViewportSize(viewport)
    await page.waitForFunction(total => {
      const tray = document.querySelector('.member-chips')
      const chips = [...tray.children]
      const visible = chips.filter(chip => chip.offsetTop + chip.offsetHeight <= tray.clientHeight)
      const count = Number(document.querySelector('.member-more')?.textContent)
      return visible.length > 0 && visible.length + count === total &&
        chips.every((chip, index) => chip.inert === (index >= visible.length))
    }, 1002)
    assert.ok(await dialog.locator('.member-chip').count() < 1002, 'offscreen words need no menu in the preview')
  }
  const lastVisible = dialog.locator('.member-chip:not([inert]) > button:first-child').last()
  const moved = await lastVisible.textContent()
  const position = await dialog.locator('.member-chip:not([inert])').count()
  await lastVisible.press('ArrowDown')
  await dialog.locator('.member-more:focus').waitFor()
  await expand.press('Enter')
  await list.locator('[data-editor-row-id="' + moved + '"]').waitFor()
  assert.equal(await list.locator('[data-editor-row-id]').nth(position).getAttribute('data-editor-row-id'), moved)
  await list.locator('[data-editor-row-id="term1001"]').waitFor()
  assert.equal(await list.locator('[data-editor-row-id]').count(), 1002)
}, { pageOptions: { viewport: { width: 390, height: 900 }, reducedMotion: 'reduce' } })
console.log('The picker counts folded words and restores all rows with aligned four-digit ordinals.')

await withBrowser(async (page, origin) => {
  const dialog = await openMemberEditor(page, origin, 6)
  await dialog.getByRole('button', { name: '添加成员' }).click()
  const last = dialog.getByRole('button', { name: '编辑「term5」' })
  await dialog.locator('.member-search input:focus').waitFor()
  await last.focus()
  await page.setViewportSize({ width: 320, height: 640 })
  await dialog.locator('.member-more:focus').waitFor()
  await page.setViewportSize({ width: 1280, height: 920 })
  await dialog.locator('.member-more').waitFor({ state: 'detached' })
  assert.equal(await last.evaluate(node => document.activeElement === node), true)
}, { pageOptions: { viewport: { width: 1280, height: 920 }, reducedMotion: 'reduce' } })
console.log('Folding and unfolding the active member keeps keyboard focus in the preview.')

await withBrowser(async (page, origin) => {
  const dialog = await openMemberEditor(page, origin)
  const button = name => dialog.getByRole('button', { name, exact: true })
  const search = dialog.getByRole('textbox', { name: '搜索可添加的单词' })
  const option = button('添加 adage')
  // A quick keyboard selection may arrive before the next paint.
  await button('添加成员').evaluate(node => {
    const frame = window.requestAnimationFrame
    const pending = []
    window.requestAnimationFrame = task => pending.push(task)
    try { node.click() } finally { window.requestAnimationFrame = frame }
    window.flushPickerFrame = () => pending.forEach(task => task(performance.now()))
  })
  await search.fill('dag')
  await search.press('ArrowDown')
  await page.evaluate(() => window.flushPickerFrame())
  assert.equal(await dialog.locator('.member-candidates[data-keyboard]').count(), 1)
  assert.equal(await option.evaluate(node => node === document.activeElement), true)
  await option.press('ArrowUp')
  await button('管理成员').click()
  assert.equal(await search.count(), 0)
  await button('添加成员').click()
  await dialog.locator('.member-search input:focus').waitFor()
  assert.equal(await search.inputValue(), 'dag')
  assert.equal(await option.count(), 1)
  assert.equal(await dialog.locator('.member-candidates[data-keyboard]').count(), 0)
  await search.press('Enter')
  await button('移出「adage」').waitFor()
  assert.equal(await option.count(), 0)
  await button('移出「adage」').click()
  await option.waitFor()
  assert.equal(await search.inputValue(), 'dag')
  assert.equal(await search.evaluate(node => node === document.activeElement), true)
})
console.log('The picker retains its query across inspection and updates results after additions and removals.')

await withBrowser(async (page, origin) => {
  const dialog = await openMemberEditor(page, origin)
  const rows = () => dialog.locator('[data-editor-row-id]').evaluateAll(items => items.map(item => item.dataset.editorRowId))
  const grip = dialog.locator('[data-editor-row-id="adapt"] .management-grip')
  const over = dialog.locator('[data-editor-row-id="adept"]')
  await grip.hover()
  for (const end of ['pointercancel', 'pointerup']) {
    await grip.dispatchEvent('pointerdown', { pointerType: 'touch', button: 0 })
    await dialog.locator('.management-grip[data-armed=true]').waitFor()
    const box = await over.boundingBox()
    assert.ok(box)
    for (const y of [5, 6, box.height - 5, box.height - 4]) {
      await grip.dispatchEvent('pointermove', { pointerType: 'touch', clientX: box.x + 25, clientY: box.y + y })
    }
    await grip.dispatchEvent(end, { pointerType: 'touch' })
    await dialog.locator('.management-grip[data-armed=true]').waitFor({ state: 'hidden' })
    assert.deepEqual(await rows(), end === 'pointercancel' ? ['adapt', 'adept', 'adopt'] : ['adept', 'adapt', 'adopt'])
  }
  await grip.press('ArrowUp')
  assert.deepEqual(await rows(), ['adapt', 'adept', 'adopt'])
  const trigger = dialog.getByRole('button', { name: '管理「adapt」的成员操作' })
  const menu = page.locator('.member-menu')
  await trigger.click()
  for (const title of ['移出本组', '删除单词']) {
    await menu.getByRole('button', { name: new RegExp('^' + title) }).click()
    await menu.getByRole('button', { name: title, exact: true }).waitFor()
    await menu.getByRole('button', { name: '取消', exact: true }).click()
  }
  await menu.getByRole('button', { name: /^移出本组/ }).click()
  await menu.getByRole('button', { name: '取消', exact: true }).press('Escape')
  await menu.waitFor({ state: 'detached' })
  await trigger.click()
  await menu.getByRole('button', { name: /^删除单词/ }).waitFor()
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'detached' })
  assert.deepEqual(await rows(), ['adapt', 'adept', 'adopt'])
  const row = dialog.locator('[data-editor-row-id="adapt"]')
  const gripPath = await grip.locator('svg > :first-child').elementHandle()
  const arrow = row.locator('button[aria-controls="word-fields-adapt"] svg')
  const collapsed = await arrow.getAttribute('class')
  await row.getByRole('button', { name: '编辑词条' }).click()
  assert.notEqual(await arrow.getAttribute('class'), collapsed)
  assert.ok(await gripPath.evaluate(path => path.isConnected), 'unchanged SVG artwork should survive a field edit')
  await gripPath.dispose()
  await removeFirstMeaning(page, dialog)
  const meaningUndo = page.locator('[data-sonner-toast]').filter({ hasText: '已移除这条释义' })
  await meaningUndo.waitFor()
  await row.getByRole('button', { name: '收起词条编辑' }).click()
  await memberOperation(page, dialog, 'adapt', '删除单词')
  await frontNotice(page).filter({ hasText: '已删除「adapt」' }).waitFor()
  assert.equal(await page.locator('[data-sonner-toast]').filter({ hasText: '已删除「adapt」' }).count(), 1)
  await meaningUndo.waitFor({ state: 'detached', timeout: 2500 })
  await memberOperation(page, dialog, 'adept', '移出本组')
  // Wait for the second message, so the preceding toast cannot slip behind it mid-hover.
  await frontNotice(page).filter({ hasText: '移出「adept」' }).hover()
  const recovered = await editAndWaitForMirror(page, () =>
    page.locator('[data-sonner-toast]').filter({ hasText: '已删除「adapt」' }).getByRole('button', { name: '撤销' }).click())
  await page.getByText('已恢复为独立单词', { exact: true }).waitFor()
  const { groupId } = recovered.words.adapt
  assert.notEqual(groupId, 'g')
  assert.deepEqual(recovered.groups[groupId].wordIds, ['adapt'])
  assert.deepEqual(await rows(), ['adopt'])
  assert.ok(await dialog.getByRole('button', { name: '保存词条' }).isEnabled())
})
console.log('Touch cancellation, touch release and keyboard ordering passed. A conflicting delete undo recovers the word independently without rejoining the open group draft.')

await withBrowser(async (page, origin) => {
  const word = {
    id: 'bank', groupId: 'g', text: 'bank', gloss: '银行', source: 'manual', addedAt: 1,
    meanings: [{ pos: 'n.', en: 'financial institution' }, { pos: 'n.', en: 'river bank' }],
  }
  const group = { id: 'g', wordIds: ['bank'], manual: true, createdAt: 1 }
  page.setDefaultTimeout(6000)
  await openSeededLibrary(page, origin, { words: { bank: word }, groups: { g: group }, stats: {} })
  await page.getByRole('button', { name: '录入与管理词汇' }).click()
  const edit = page.locator('[data-card-id=bank]').getByRole('button', { name: /^编辑 / })
  await edit.click()
  const dialog = page.getByRole('dialog')
  const english = dialog.getByRole('textbox', { name: /条英文释义$/ })
  await removeFirstMeaning(page, dialog)
  assert.equal(await english.first().inputValue(), 'river bank')
  await english.first().fill('edge of a river')
  await dialog.getByRole('button', { name: '添加词典释义' }).click()
  await english.nth(1).fill('a row')
  const removed = page.locator('[data-sonner-toast]').filter({ hasText: '已移除这条释义' })
  await removed.getByRole('button', { name: '撤销' }).click()
  const expected = ['financial institution', 'edge of a river', 'a row']
  assert.deepEqual(await english.evaluateAll(fields => fields.map(field => field.value)), expected)
  const save = dialog.getByRole('button', { name: '保存词条' })
  const first = await editAndWaitForMirror(page, () => save.click())
  await dialog.waitFor({ state: 'detached' })
  const meanings = first.words.bank.meanings
  assert.deepEqual(meanings.map(meaning => meaning.en), expected)

  // Save has its own, durable undo. The previous draft actions must go away with that editor.
  await edit.click()
  await removeFirstMeaning(page, dialog)
  await removed.waitFor()
  const reduced = await editAndWaitForMirror(page, () => save.click())
  assert.deepEqual(reduced.words.bank.meanings, meanings.slice(1))
  await dialog.waitFor({ state: 'detached' })
  await removed.waitFor({ state: 'detached', timeout: 2500 })
  const saved = frontNotice(page).filter({ hasText: '词条已保存' })
  const restored = await editAndWaitForMirror(page, () => saved.getByRole('button', { name: '撤销' }).click())
  assert.deepEqual(restored.words.bank.meanings, meanings)

  // Replacing the whole library removes both edit and locate actions, leaving unrelated notices alone.
  const entry = page.getByRole('textbox', { name: '录入英文单词', exact: true })
  await entry.fill('bank')
  await entry.press('Enter')
  const locate = page.locator('[data-sonner-toast]').filter({ hasText: '「bank」已在词库中' })
  await locate.waitFor()
  const undo = page.locator('[data-sonner-toast]').filter({ hasText: '词条已保存' })
  await undo.waitFor()
  await page.getByRole('button', { name: '设置与备份' }).click()
  await page.getByRole('button', { name: '清空全部数据' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: '全部清空' }).click()
  await page.getByText('词库已清空', { exact: true }).waitFor()
  await locate.waitFor({ state: 'detached', timeout: 2500 })
  await undo.waitFor({ state: 'detached', timeout: 2500 })
})
console.log('Undo restores only the removed definition, preserving later changes and additions.')

async function checkDropLabels(page, target, transfer) {
  // A wide desktop can give an individual lane less room than a tablet.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  for (const width of [1920, 1440, 820, 601, 390]) {
    await page.setViewportSize({ width, height: 1000 })
    await target.scrollIntoViewIfNeeded()
    const box = await target.boundingBox()
    assert.ok(box)
    for (const fraction of [.5, .9, .1]) {
      await target.dispatchEvent('dragover', {
        dataTransfer: transfer, clientX: box.x + box.width * fraction, clientY: box.y + 30,
      })
      const lanes = target.locator('[data-drop-zone]')
      assert.equal(await lanes.count(), 3)
      const clipped = await lanes.evaluateAll(zones => zones.flatMap(zone => {
        const area = zone.getBoundingClientRect()
        const label = zone.querySelector('.drop-zone-label').getBoundingClientRect()
        return label.left < area.left - .5 || label.right > area.right + .5 ||
          label.top < area.top - .5 || label.bottom > area.bottom + .5 ? [zone.dataset.dropZone] : []
      }))
      assert.deepEqual(clipped, [], `clipped drop zone at ${width}px, pointer ${fraction}`)
    }
  }
}

async function dragTo(source, selector, fraction, outcome = 'drop') {
  return source.evaluate((word, { selector, fraction, outcome }) => {
    const target = document.querySelector(selector)
    const dataTransfer = new DataTransfer()
    const send = (element, type) => {
      const { left, top, width } = element.getBoundingClientRect()
      element.dispatchEvent(new DragEvent(type, {
        bubbles: true, cancelable: true, dataTransfer, clientX: left + width * fraction, clientY: top + 16,
      }))
    }
    send(word, 'dragstart')
    send(target, 'dragenter')
    const preview = !!target.querySelector('[data-drop-overlay]')
    send(outcome === 'leave' ? word.closest('[data-card-id]') : target, 'dragover')
    if (outcome !== 'cancel') send(target, 'drop')
    if (outcome === 'leave') send(document.body, 'drop')
    send(word, 'dragend')
    return preview
  }, { selector, fraction, outcome })
}

await withBrowser(async (page, origin) => {
  const dialog = await openMemberEditor(page, origin, 8)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  const card = page.locator('[data-card-id=g]')
  const summary = card.locator('[data-management-word=term5]')
  const expanded = summary.getByRole('button', { name: '收起释义' })
  await summary.getByRole('button', { name: '展开释义' }).click()
  await expanded.waitFor()
  assert.equal(await dragTo(card.locator('[data-drag-word=adapt]'), '[data-card-id=adage]', .6, 'leave'), true)
  await expanded.waitFor()
  await summary.getByRole('img', { name: /熟练度 0\/5/ }).waitFor()

  await card.getByRole('button', { name: /^编辑 / }).click()
  await dialog.getByRole('button', { name: /调整 term5 的熟练度/ }).click()
  const slider = page.getByRole('slider', { name: 'term5 的熟练度', exact: true })
  assert.equal(await slider.getAttribute('aria-valuetext'), '0 级，未学习')
  await slider.press('End')
  assert.equal(await slider.getAttribute('aria-valuetext'), '5 级，牢固掌握')
  await page.keyboard.press('Escape')
  await dialog.getByRole('button', { name: '保存修改', exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
  await summary.getByRole('img', { name: /熟练度 5\/5/ }).waitFor()
  await expanded.waitFor()
})
console.log('A drag preview preserves expanded definitions and a mastery edit updates the visible member.')

async function checkImmediateDrag(page, source) {
  // Dragenter can arrive before the next paint. A drop with no matching preview
  // may restore focus, but it must never apply a plan for another target.
  const entry = page.getByRole('textbox', { name: '录入英文单词', exact: true })
  await source.waitFor()
  await entry.evaluate(input => input.blur())
  const outcome = await dragTo(source, '[data-card-id=apple]', .5, 'leave')
  assert.equal(outcome, true, 'the first dragenter should show a preview')
  await page.waitForFunction(input => input === document.activeElement, await entry.elementHandle(), { timeout: 1500 })
  assert.equal(await page.locator('[data-card-id=pair] [data-drag-word=adapt]').count(), 1)
  assert.equal(await page.locator('[data-drop-overlay], .is-dragging, .detach-hint').count(), 0)
}

async function verifyDragCancellation(duringBackup) {
  await withBrowser(async (page, origin) => {
    const ids = ['adapt', 'adept', 'apple']
    const words = Object.fromEntries(ids.map((id, i) => [id, {
      id, text: id, gloss: '义项' + i, meanings: [], groupId: i < 2 ? 'pair' : id, source: 'manual', addedAt: i + 1,
    }]))
    const fixture = {
      words, stats: {},
      groups: {
        pair: { id: 'pair', wordIds: ids.slice(0, 2), manual: true, createdAt: 1 },
        apple: { id: 'apple', wordIds: ['apple'], manual: false, createdAt: 1 },
      },
    }
    const beginImport = duringBackup ? await installPendingBackup(page) : null
    page.setDefaultTimeout(6000)
    await openSeededLibrary(page, origin, fixture)
    const button = name => page.getByRole('button', { name, exact: true })
    const manage = button('录入与管理词汇')
    const release = beginImport && await beginImport(fixture)
    await manage.click()
    const source = page.locator('[data-drag-word=adapt]')
    const target = page.locator('[data-card-id=apple]')
    if (!release) await checkImmediateDrag(page, source)
    const pending = await page.evaluateHandle(() => new DataTransfer())
    await source.dispatchEvent('dragstart', { dataTransfer: pending })
    const box = await target.boundingBox()
    assert.ok(box)
    await target.dispatchEvent('dragover', {
      dataTransfer: pending, clientX: box.x + box.width / 2, clientY: box.y + 15,
    })
    await page.locator('[data-drop-overlay]').waitFor()
    if (release) {
      assert.equal(await release(), true)
    } else {
      await checkDropLabels(page, target, pending)
      await button('设置与备份').click()
      await importAndWaitForMirror(page, 'same-pair.json', fixture)
      await manage.click()
    }
    await source.waitFor()
    await page.locator('body').dispatchEvent('drop', { dataTransfer: pending, clientX: 1, clientY: 1 })
    await pending.dispose()
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal(await page.locator('[data-card-id=pair] [data-drag-word=adapt]').count(), 1)
    assert.equal(await page.locator('[data-drop-overlay], .is-dragging, .detach-hint').count(), 0)
  })
}
await verifyDragCancellation(false)
await verifyDragCancellation(true)
console.log('A drag cannot detach a member after navigation or a pending replacement with identical IDs.')

await withBrowser(async (page, origin) => {
  function library(count) {
    const words = {}, groups = {}
    for (let i = 0; i < count; i++) {
      const id = 'id' + i
      words[id] = {
        id, text: 'test' + String(i).padStart(3, '0'), gloss: i === 60 ? '测验' + '例'.repeat(170) + 'TaRgEt' : '测验', meanings: [],
        groupId: id, source: 'manual', addedAt: 1000 - i,
      }
      groups[id] = { id, wordIds: [id], manual: false, createdAt: i }
    }
    return { words, groups, stats: {} }
  }
  page.setDefaultTimeout(5000)
  await openSeededLibrary(page, origin, library(61))
  const button = name => page.getByRole('button', { name, exact: true })
  const dialog = page.getByRole('dialog', { name: '搜索词库' })
  const results = dialog.locator('[data-search-result]')
  await button('录入与管理词汇').click()
  await button('下一页').click()
  assert.equal(await page.locator('[data-card-id]').count(), 1)
  await button('搜索词库').click()
  await dialog.getByRole('textbox').fill('测验')
  await results.first().waitFor()
  assert.equal(await results.count(), 60)
  await dialog.getByRole('button', { name: '下一页' }).click()
  assert.equal(await results.count(), 1)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  await button('设置与备份').click()
  await importAndWaitForMirror(page, 'smaller.json', library(2))
  await button('录入与管理词汇').click()
  await button('搜索词库').click()
  await dialog.getByText('找到 2 个单词').waitFor()
  assert.equal(await results.count(), 2, 'reopening a saved search after a smaller import must show its matches')
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  await button('设置与备份').click()
  await importAndWaitForMirror(page, 'larger.json', library(61))
  await button('录入与管理词汇').click()
  const cardCount = await page.locator('[data-card-id]').count()
  await button('搜索词库').click()
  await dialog.getByText('找到 61 个单词').waitFor()
  assert.deepEqual({ cards: cardCount, matches: await results.count() }, { cards: 60, matches: 60 })
  const query = dialog.getByRole('textbox')
  await query.fill('  tArGET  ')
  await dialog.getByText('找到 1 个单词').waitFor()
  assert.deepEqual(await results.locator('mark').allTextContents(), ['TaRgEt'])
  await checkComposition(query)
  await checkComposition(query, 'ArrowDown')
  await query.press('ArrowDown')
  assert.ok(await results.first().evaluate(item => document.activeElement === item))
  await page.keyboard.press('ArrowUp')
  assert.ok(await query.evaluate(item => document.activeElement === item))
  // Select the new match immediately, while the normal debounce is still pending.
  await query.fill('test000')
  await query.press('Enter')
  await dialog.waitFor({ state: 'detached' })
  await page.locator('[data-management-word=id0][data-located]').waitFor()
})
console.log('A saved search uses a valid page as the matching set shrinks and grows.')

await withBrowser(async (page, origin) => {
  const words = {}, groups = {}
  for (let i = 0; i < 63; i++) {
    const id = 'w' + i
    const groupId = i < 2 ? 'pair' : id
    words[id] = { id, text: 'word' + i, gloss: '例词', meanings: [], groupId, source: 'manual', addedAt: i }
    groups[groupId] ??= { id: groupId, wordIds: [], manual: false, createdAt: i }
    groups[groupId].wordIds.push(id)
  }
  const synonymSets = { pair: { id: 'pair', wordIds: ['w0', 'w1'], notes: '', name: '同义例词', createdAt: 0 } }
  page.setDefaultTimeout(6000)
  await openSeededLibrary(page, origin, { words, groups, synonymSets, stats: {} })
  const button = name => page.getByRole('button', { name, exact: true })
  await button('录入与管理词汇').click()
  const filters = page.getByRole('group', { name: '筛选词库' })
  const selected = () => filters.locator('[aria-pressed=true]').allTextContents()
  const choose = name => filters.getByRole('button', { name, exact: true }).click()
  await choose('形近组')
  assert.deepEqual(await selected(), ['形近组'])
  await choose('形近组')
  assert.deepEqual(await selected(), ['全部'])
  for (const name of ['自定义组', '近义组', '形近组', '独立单词']) await choose(name)
  assert.deepEqual(await selected(), ['全部'])
  await choose('形近组')
  await choose('近义组')
  assert.deepEqual(await selected(), ['形近组', '近义组'])
  assert.equal(await page.locator('[data-card-id=pair]').count(), 2)
  await button('列表视图').click()
  const sort = page.getByRole('combobox', { name: '排序方式' })
  await sort.click()
  await page.getByRole('option', { name: 'Z → A' }).click()
  assert.deepEqual(await page.locator('[data-management-word]').evaluateAll(
    items => items.map(item => item.dataset.managementWord)), ['w1', 'w0'])
  const dialog = page.getByRole('dialog')
  await button('编辑 word0').click()
  await dialog.locator('[data-editor-row-id=w0]').getByRole('button', { name: '收起词条编辑' }).waitFor()
  await dialog.locator('[data-editor-row-id=w1]').getByRole('button', { name: '编辑词条' }).waitFor()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.evaluate(() => {
    const intoView = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = function (options) {
      if (this.matches('[data-located]')) window.locateBehavior = options.behavior
      return intoView.call(this, options)
    }
    const scroll = window.scrollTo
    window.scrollTo = function (...args) {
      if (args[0]?.top === 0) window.pageBehavior = args[0].behavior
      return scroll.apply(this, args)
    }
  })
  await page.locator('[data-management-word=w0]').getByRole('button', { name: /同义例词/ }).click()
  await page.locator('[data-card-kind=synonym][data-card-id=pair] [data-management-word=w0][data-located]').waitFor()
  assert.equal(await page.locator('[data-located]').count(), 1)
  assert.deepEqual(await selected(), ['全部'])
  assert.match(await sort.textContent(), /晚 → 早/)
  assert.equal(await button('上一页').isEnabled(), true)
  await page.waitForFunction(() => window.locateBehavior === 'instant')
  const card = page.locator('[data-card-kind=synonym][data-card-id=pair]')
  await card.getByRole('button', { name: /^编辑 / }).click()
  await dialog.locator('[data-editor-row-id=w0]').getByRole('button', { name: '编辑词条' }).waitFor()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await button('上一页').click()
  assert.equal(await page.evaluate(() => window.pageBehavior), 'smooth')
  // An already active All filter still returns to the first page.
  await button('下一页').click()
  assert.equal(await button('上一页').isEnabled(), true)
  await choose('全部')
  assert.deepEqual(await selected(), ['全部'])
  assert.equal(await button('上一页').isEnabled(), false)
  assert.equal(await page.evaluate(() => window.pageBehavior), 'instant')
  console.log('Filter toggles, shared membership, list order and locating the requested card across pages passed.')
})

await withBrowser(async (page, origin) => {
  const words = {}, groups = {}, synonymSets = {}
  for (let i = 0; i < 122; i++) {
    const id = 'w' + i
    words[id] = { id, text: 'word' + i, gloss: '词义' + i, meanings: [], groupId: id, source: 'manual', addedAt: i }
    groups[id] = { id, wordIds: [id], manual: false, createdAt: i }
    if (i > 1 && i % 2 === 1) {
      synonymSets[id] = { id, wordIds: ['w' + (i - 1), id], notes: '', name: '词组' + i, createdAt: i }
    }
  }
  page.setDefaultTimeout(6000)
  // Unrelated interactions must leave the third row alone. Measure actual reads without a timing threshold.
  await page.addInitScript(() => {
    const freeze = Object.freeze
    Object.freeze = value => {
      if (value?.id === 'w119' && value.text === 'word119' && window.glossReads === undefined) {
        const gloss = value.gloss
        window.glossReads = 0
        Object.defineProperty(value, 'gloss', { get() { window.glossReads++; return gloss } })
      }
      if (value?.kind === 'synonym' && value.id === 'w119' && typeof value.name === 'string') {
        const name = value.name
        window.linkReads = 0
        Object.defineProperty(value, 'name', { get() { window.linkReads++; return name } })
        Object.freeze = freeze
      }
      return freeze(value)
    }
  })
  await openSeededLibrary(page, origin, { words, groups, synonymSets, stats: {} })
  const button = name => page.getByRole('button', { name, exact: true })
  const filters = page.getByRole('group', { name: '筛选词库' })
  const choose = name => filters.getByRole('button', { name, exact: true }).click()
  const selected = () => filters.locator('[aria-pressed=true]').allTextContents()
  const members = () => page.locator('[data-management-word]').evaluateAll(
    nodes => nodes.map(node => node.dataset.managementWord).sort())
  const source = page.locator('[data-drag-word=w0]')

  await button('录入与管理词汇').click()
  await button('列表视图').click()
  await page.locator('[data-list-drop-target=w119]').waitFor()
  const reads = await page.evaluate(() => window.glossReads)
  assert.ok(reads > 0)
  await button('搜索词库').click()
  const search = page.getByRole('dialog')
  await search.waitFor()
  await page.keyboard.press('Escape')
  await search.waitFor({ state: 'detached' })
  assert.equal(await page.evaluate(() => window.glossReads), reads, 'empty search should not rebuild list rows')
  await button('综合抽查').click()
  await button('开始抽查').waitFor()
  await button('录入与管理词汇').click()
  await page.locator('[data-list-drop-target=w119]').waitFor()
  assert.equal(await page.evaluate(() => window.glossReads), reads, 'switching tabs should keep unchanged rows')

  const linkReads = await page.evaluate(() => window.linkReads)
  assert.ok(linkReads > 0)
  const drag = page.locator('[data-drag-word=w121]')
  assert.equal(await dragTo(drag, '[data-list-drop-target=w120]', .9, 'cancel'), true)
  assert.equal(await page.evaluate(() => window.glossReads), reads)
  assert.equal(await page.evaluate(() => window.linkReads), linkReads, 'dragging should not rebuild unrelated group links')
  await button('瀑布流视图').click()
  await choose('独立单词')
  assert.deepEqual(await members(), ['w0', 'w1'])
  assert.equal(await dragTo(source, '[data-card-id=w1]', .5), true)
  await button('上一页').waitFor()
  assert.equal(await button('上一页').isEnabled(), true)
  assert.deepEqual(await selected(), ['近义组', '独立单词'])
  assert.deepEqual(await members(), ['w0', 'w1'])
  assert.equal(await page.locator('[data-card-kind=synonym]').count(), 1)
  await button('撤销').click()
  await page.locator('[data-card-id=w1]').waitFor()
  await choose('近义组')
  await button('列表视图').click()
  assert.deepEqual(await selected(), ['独立单词'])
  assert.equal(await dragTo(source, '[data-list-drop-target=w1]', .9), true)
  await filters.getByRole('button', { name: '自定义组', pressed: true }).waitFor()
  assert.deepEqual(await selected(), ['自定义组', '独立单词'])
  assert.deepEqual(await members(), ['w0', 'w1'])
  await button('瀑布流视图').click()
  await page.locator('[data-card-kind=custom]').waitFor()
  assert.deepEqual(await members(), ['w0', 'w1'])
  console.log('A filtered drop reveals the new group, resolves its page, and retains both members in list view.')
})

await withBrowser(async (page, origin) => {
  const library = text => ({
    words: { a: { id: 'a', text, gloss: '释义', groupId: 'g', source: 'manual', meanings: [], addedAt: 1 } },
    groups: { g: { id: 'g', wordIds: ['a'], manual: false, createdAt: 1 } }, stats: {},
  })
  page.setDefaultTimeout(5000)
  await openSeededLibrary(page, origin, library('previous'))
  const button = name => page.getByRole('button', { name, exact: true })
  await button('录入与管理词汇').click()
  await button('搜索词库').click()
  const search = page.getByRole('textbox', { name: '搜索关键词' })
  await search.fill('previous')
  await search.press('Enter')
  const located = page.locator('[data-management-word=a][data-located]')
  await located.waitFor()
  await button('设置与备份').click()
  await importAndWaitForMirror(page, 'new.json', library('replacement'))
  await button('录入与管理词汇').click()
  await page.locator('[data-management-word=a]').getByText('replacement').waitFor()
  assert.equal(await located.count(), 0, 'a reused word ID must not acquire the previous library’s highlight')
  await button('搜索词库').click()
  assert.equal(await search.inputValue(), 'previous', 'the search text is a user preference')
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  await button('今日学习').click()
  await button('在词库中查看').click()
  await located.getByText('replacement').waitFor()
}, { pageOptions: { reducedMotion: 'reduce' } })
console.log('Replacing the library discards pending locations and preserves the search field.')

await withBrowser(async (page, origin) => {
  const dialog = await openMemberEditor(page, origin)
  const grip = dialog.getByRole('button', { name: /拖动「adapt」排序/ })
  const edit = dialog.locator('[data-editor-row-id="adapt"]').getByRole('button', { name: '编辑词条' })
  const english = dialog.getByLabel('adapt 第 1 条英文释义')
  const submit = dialog.getByRole('button', { name: '保存修改' })
  await grip.press('ArrowDown')
  await edit.click()
  await english.fill('first change')
  await editAndWaitForMirror(page, () => submit.click())
  await page.locator('[data-card-id="g"]').getByRole('button', { name: /^编辑 / }).click()
  await grip.press('ArrowDown')
  await edit.click()
  await english.fill('my revision')
  await dialog.getByLabel('笔记', { exact:true }).fill('独立笔记')
  const undo = frontNotice(page).locator('button').filter({ hasText: '撤销' })
  const external = await editAndWaitForMirror(page, () => undo.click())
  assert.equal(external.words.adapt.meanings[0].en, 'example')
  await submit.click()
  const prompt = page.getByRole('alertdialog')
  await prompt.getByText('成员或顺序有变动').waitFor()
  await prompt.getByText('adept → adopt → adapt').waitFor()
  await prompt.getByText('adapt → adept → adopt').waitFor()
  await prompt.getByRole('button', { name:'使用词库版本' }).click()
  await submit.click()
  await prompt.getByText(/词典释义有变动/).waitFor()
  await prompt.getByText(/my revision/).waitFor()
  await prompt.getByText(/example/).waitFor()
  await page.keyboard.press('Escape')
  await prompt.waitFor({state:'hidden'})
  assert.equal(await english.inputValue(), 'my revision')
  await submit.click()
  await prompt.getByRole('button', { name:'保留我的修改' }).click()
  assert.deepEqual((await readMirror(page)).words, external.words)
  const saved = await editAndWaitForMirror(page, () => submit.click())
  assert.equal(saved.words.adapt.meanings[0].en, 'my revision')
  assert.deepEqual(saved.groups.g.wordIds, external.groups.g.wordIds)
  assert.equal(saved.groups.g.notes, '独立笔记')
}, { pageOptions: { reducedMotion: 'reduce' } })
console.log('Membership and meaning conflicts resolve independently. Only a later explicit save writes the draft.')
