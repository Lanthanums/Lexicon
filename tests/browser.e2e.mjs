import assert from 'node:assert/strict'
import { withBrowser } from './browserFixture.mjs'
import { importBrowserFixture } from './desktopFixture.cjs'

async function checkDictionaryPreferences(page) {
  const provider = name => page.locator('.provider-row').filter({ hasText: name })
  const persisted = async () => page.evaluate(() => JSON.parse(localStorage.getItem('lexicon-state-v1')).settings.dictProviders)
  const form = page.getByRole('dialog')
  await page.getByRole('button', { name: '+ 百度翻译', exact: true }).click()
  await form.getByLabel('APP ID', { exact: true }).fill(' fixture ')
  await form.getByLabel('密钥', { exact: true }).fill(' sample ')
  await form.getByRole('button', { name: '保存并启用' }).click()
  await page.getByRole('button', { name: '+ 自定义 API', exact: true }).click()
  await form.getByLabel('名称', { exact: true }).fill(' Example ')
  await form.getByLabel('接口地址模板').fill('https://example.invalid/{word}')
  await form.getByRole('button', { name: '添加', exact: true }).click()
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('lexicon-state-v1')).settings.dictProviders.length === 4)
  const [first, second, custom, last] = await persisted()
  assert.deepEqual([first.id, second.id, second.appId, second.apiKey, custom.label, last.id],
    ['youdao-web', 'baidu', 'fixture', 'sample', 'Example', 'wiktionary'])
  await provider('Example').getByRole('button', { name: /设为首选/ }).click()
  await provider('Example').getByRole('switch').click()
  assert.ok(await provider('网易有道').getByRole('button', { name: /设为首选/ }).isDisabled())
  await provider('Example').getByRole('button', { name: '移除' }).click()
  await provider('百度翻译').getByRole('button', { name: /设为首选/ }).click()
  await provider('百度翻译').getByRole('button', { name: '修改密钥' }).click()
  await form.getByLabel('密钥', { exact: true }).fill(' updated ')
  await form.getByRole('button', { name: '保存并启用' }).click()
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('lexicon-state-v1')).settings.dictProviders[0].apiKey === 'updated')
  assert.deepEqual(await persisted(), [{ ...second, apiKey: 'updated' }, first, last])
}

await withBrowser(async (page, origin) => {
  await page.addInitScript(() => localStorage.setItem('lexicon-guide-v3', 'complete'))
  await page.goto(origin)
  const nav = page.getByRole('navigation', { name: '主导航' })
  await nav.getByRole('button', { name: '设置与备份' }).click()
  assert.equal(await page.getByRole('button', { name: '打开数据文件夹' }).count(), 0)
  assert.equal(await page.evaluate(() => typeof window.lexicon), 'undefined')

  await checkDictionaryPreferences(page)

  const legacy = {
    words: { probe: { id: 'probe', text: 'sample', gloss: '样例', meanings: [], source: 'manual', groupId: 'g', addedAt: 1 } },
    groups: { g: { id: 'g', wordIds: ['probe'], manual: false, createdAt: 1 } },
    stats: { probe: { correct: 3, wrong: 1, level: 2 } },
  }
  await importBrowserFixture(page, 'old-browser-profile.json', legacy)
  await page.reload()
  // Sample the real marker at insertion so a slow runner cannot miss its slide.
  await page.emulateMedia({reducedMotion:'no-preference'})
  await page.locator('nav').waitFor()
  await page.evaluate(() => {
    window.markerSlides = []
    new MutationObserver(() => {
      const line = document.querySelector('.nav-marker')
      if (line && !line.dataset.sampled) {
        line.dataset.sampled = 'true'
        window.markerSlides.push(line.getAnimations().some(a => a.effect.getTiming().duration > 0))
      }
    }).observe(document.querySelector('nav'), {subtree:true,childList:true})
  })
  await nav.getByRole('button', { name: '录入与管理词汇' }).click()
  await page.getByRole('article').getByText('sample', { exact: true }).waitFor({ state: 'visible' })
  await nav.getByRole('button', { name: '设置与备份' }).click()
  assert.equal(await page.evaluate(() => window.markerSlides.at(-1)), true)
  await page.emulateMedia({reducedMotion:'reduce'})
  await nav.getByRole('button', { name: '录入与管理词汇' }).click()
  await page.getByRole('article').getByText('sample', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => window.markerSlides.at(-1)), false)
  // Test native selection, including a portal. The editable exceptions must
  // still support select-all and replacement by keyboard.
  async function checkStaticText(locator) {
    await locator.dblclick()
    assert.equal(await page.evaluate(() => window.getSelection()?.toString()), '')
  }
  await checkStaticText(page.locator('h1[data-app-version]'))
  await checkStaticText(page.getByRole('article').getByText('sample', { exact: true }))
  const entry = page.getByRole('textbox', {name:'录入英文单词', exact:true})
  await entry.fill('first')
  await entry.press('Control+a')
  await entry.press('z')
  assert.equal(await entry.inputValue(), 'z')
  await entry.fill('')
  await page.getByRole('button',{name:'新建词组'}).click()
  const dialog = page.getByRole('dialog')
  await checkStaticText(dialog.getByRole('heading').first())
  const notes = dialog.getByPlaceholder('笔记',{exact:true})
  await notes.fill('draft')
  await notes.press('Control+a')
  assert.deepEqual(await notes.evaluate(node => [node.selectionStart,node.selectionEnd]), [0,5])
  await notes.fill('')
  await dialog.getByRole('button',{name:'取消',exact:true}).click()
  if (await page.getByRole('alertdialog').count()) await page.getByRole('button',{name:'放弃更改'}).click()
  await dialog.waitFor({state:'detached'})
  const searchButton = page.getByRole('button', { name: '搜索词库' })
  // Restoring input focus after a notice must not cancel another control's hover.
  await entry.blur()
  await searchButton.hover()
  await entry.focus()
  const hint = page.getByRole('tooltip', { name: '搜索词库' })
  await hint.waitFor()
  await page.keyboard.press('Escape')
  await hint.waitFor({ state: 'detached' })
  for (const query of ['sam','样例']) {
    await page.getByRole('button', { name: '搜索词库' }).click()
    const input = page.getByRole('textbox', { name: '搜索关键词' })
    if (query === '样例') assert.equal(await input.inputValue(), 'sam')
    await input.fill(query)
    const result = page.locator('[data-search-result]')
    await result.waitFor()
    assert.equal(await result.locator('mark').textContent(), query)
    await input.press('ArrowDown')
    assert.deepEqual(await result.evaluate(n => [
      n === document.activeElement, getComputedStyle(n).boxShadow, getComputedStyle(n).outlineStyle,
    ]), [true, 'none', 'none'])
    await page.keyboard.press(query === 'sam' ? 'Escape' : 'Enter')
    await page.getByRole('dialog').waitFor({state:'detached'})
  }
  const located = page.locator('[data-located] .word-headword')
  await located.waitFor()
  assert.equal(await located.textContent(), 'sample')
  assert.ok(await located.evaluate(n =>
    getComputedStyle(n).backgroundColor !== 'rgba(0, 0, 0, 0)' &&
    n.getBoundingClientRect().width < n.closest('[data-management-word]').clientWidth))
  await located.waitFor({state: 'detached'})
  await nav.getByRole('button', { name: '设置与备份' }).click()
  // Use an isolated library so moving a word leaves a real source group behind.
  const fixture = {words: {}, groups: {}, stats: {}}
  const samples = ['adapt','adept','adopt','apple','beach','clock','door','entry','floor','grape','home','ice']
  for (let i = 0; i < 65; i++) samples.push('lookup' + String.fromCharCode(97 + Math.floor(i/26), 97 + i%26))
  for (const [i, text] of samples.entries()) {
    const groupId = i < 3 ? 'source' : text
    fixture.words[text] = { id: text, text, groupId, gloss: text === 'apple' ? '苹果' : text,
      phonetic: text === 'adapt' ? '/əˈdæpt/' : '', meanings: [], source: 'manual', addedAt: i + 1 }
    fixture.groups[groupId] ??= { id: groupId, wordIds: [], createdAt: i + 1, manual: false }
    fixture.groups[groupId].wordIds.push(text)
  }
  await importBrowserFixture(page, 'picker.json', fixture)
  await nav.getByRole('button', { name: '录入与管理词汇' }).click()
  await page.getByRole('button', { name: '新建词组' }).click()
  const search = dialog.getByPlaceholder('搜索单词、音标或释义')
  const create = dialog.getByRole('button', { name: '创建关系组' })
  const candidates = dialog.getByRole('group', { name: '候选词' })
  await dialog.getByText('成员 · 0 / 2').waitFor()
  await page.mouse.move(0,0)
  assert.equal(await create.isDisabled(), true)
  assert.doesNotMatch(await dialog.innerText(), /收起添加|独立单词|另有|可选|还没有成员/)
  assert.equal(await dialog.locator('textarea').count(), 0)
  assert.equal(await search.evaluate(el => el.getBoundingClientRect().left -
    el.previousElementSibling.getBoundingClientRect().right), 12)
  await dialog.getByRole('radio', { name: '形近组' }).press('ArrowRight')
  await dialog.getByText('新建近义组').waitFor()
  await dialog.getByRole('radio', { name: '自定义组' }).click()
  await dialog.getByText('新建自定义组').waitFor()
  await dialog.getByRole('radio', { name: '形近组' }).click()
  await search.fill('dæpt')
  assert.equal(await candidates.getByRole('button').count(), 1)
  await search.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  assert.equal(await dialog.locator('.member-chip').count(), 0)
  await search.press('Enter')
  await dialog.getByText('成员 · 1 / 2').waitFor()
  assert.equal(await create.isDisabled(), true)
  await dialog.getByRole('button', { name: '移出「adapt」' }).click()
  await search.fill('ad')
  await search.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowUp')
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), '添加 adapt')
  await page.keyboard.press('Enter')
  await search.fill('苹果')
  await candidates.getByRole('button', { name: '添加 apple' }).click()
  await dialog.getByText('成员 · 2', { exact: true }).waitFor()
  await search.fill('')
  assert.equal(await create.isEnabled(), true)
  await dialog.getByRole('button', { name: '编辑「apple」' }).press('ArrowUp')
  for (const [width,height] of [[780,620],[1280,900]]) {
    await page.setViewportSize({width,height})
    await page.waitForFunction(() => {
      const list = document.querySelector('.member-candidates')
      return list.clientHeight > 0 && list.clientHeight % list.firstElementChild.offsetHeight === 0
    })
    assert.deepEqual(await dialog.evaluate(d => [d.clientHeight === d.scrollHeight,
      ...Array.from(d.querySelectorAll('*')).filter(n => n.scrollHeight > n.clientHeight &&
        ['auto','scroll'].includes(getComputedStyle(n).overflowY)).map(n => n.className)]), [true,'member-candidates'])
  }
  await dialog.getByPlaceholder('组名', { exact: true }).fill('新组')
  await notes.fill('测试笔记')
  await create.click()
  await dialog.waitFor({ state: 'detached' })
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('lexicon-state-v1')).words.adapt.groupId !== 'source')
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('lexicon-state-v1')))
  const group = saved.groups[saved.words.adapt.groupId]
  assert.deepEqual(group.wordIds, ['apple','adapt'])
  assert.deepEqual(saved.groups.source.wordIds, ['adept','adopt'])
  assert.equal(group.notes, '测试笔记')
  assert.equal(group.name, '新组')

  const front = page.locator('[data-sonner-toast][data-front=true][data-removed=false]')
  const undo = front.getByRole('button', { name: '撤销', exact: true })
  await undo.waitFor()
  assert.deepEqual(await front.evaluate(n => {
    const icon = n.querySelector('[data-icon]')
    return [getComputedStyle(n).gap, getComputedStyle(n).fontSize, icon.offsetWidth, icon.offsetHeight,
      getComputedStyle(n.querySelector('[data-action]')).backgroundColor]
  }), ['12px','14px',24,24,'rgb(163, 201, 194)'])
  await undo.click()
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('lexicon-state-v1')).words.adapt.groupId === 'source')

  // A notice must not block search pagination or close its dialog when dismissed.
  await page.setViewportSize({width:780,height:620})
  await entry.fill('apple')
  await entry.press('Enter')
  await front.getByText('「apple」已在词库中').waitFor()
  await page.getByRole('button', { name: '搜索词库' }).click()
  await dialog.getByRole('textbox', { name: '搜索关键词' }).fill('lookup')
  const next = dialog.getByRole('button', { name: '下一页' })
  await next.waitFor()
  const box = await next.boundingBox()
  assert.ok(box.y + box.height < (await front.boundingBox()).y)
  await next.click()
  await dialog.getByText('2 / 2', { exact: true }).waitFor()
  await front.hover()
  await front.locator('[data-close-button]').click()
  assert.ok(await dialog.isVisible())
  await page.keyboard.press('Escape')
  await dialog.waitFor({state:'detached'})
  await page.setViewportSize({width:1280,height:900})
  await nav.getByRole('button', { name: '设置与备份' }).click()
  await page.getByRole('button', { name: /^深色 / }).click()
  await page.waitForFunction(() => document.documentElement.classList.contains('dark'))
  await page.reload()
  await page.waitForFunction(() => document.documentElement.classList.contains('dark'))

  // Seed corruption in the new document so the previous document cannot flush over the fixture.
  await page.addInitScript(() => localStorage.setItem('lexicon-state-v1', '{corrupt'))
  await page.reload()
  await page.getByText('未能读取词库，请在设置中检查备份。', { exact: true }).waitFor()
  assert.deepEqual(await page.evaluate(() => [
    localStorage.getItem('lexicon-state-v1'),
    localStorage.getItem('lexicon-unreadable-original'),
  ]), ['{corrupt', '{corrupt'])
})
console.log('Browser-only startup, navigation motion, retained search, legacy JSON import, group editing, toast undo, search pagination, theme persistence and unreadable mirror recovery passed.')

await withBrowser(async (page, origin) => {
  await page.addInitScript(() => {
    for (const method of ['getItem', 'setItem']) {
      const original = Storage.prototype[method]
      Storage.prototype[method] = function (key, ...args) {
        if (key === 'lexicon-appearance' || key === 'lexicon-guide-v3') throw new DOMException('blocked', 'SecurityError')
        return original.call(this, key, ...args)
      }
    }
  })
  await page.goto(origin)
  await page.getByRole('button', { name: '设置与备份' }).click()
  assert.equal(await page.getByRole('button', { name: '退出教学' }).count(), 0)
  assert.equal(await page.getByRole('button', { name: /^跟随系统 / }).getAttribute('aria-pressed'), 'true')
  await page.getByRole('button', { name: /^浅色 / }).click()
  await page.getByText('外观设置未保存，请检查设备存储', { exact: true }).waitFor()
  assert.ok(await page.evaluate(() => document.documentElement.classList.contains('dark')))
  await page.getByRole('button', { name: '互动使用教学' }).click()
  await page.getByRole('button', { name: '退出教学' }).click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
}, { pageOptions: { colorScheme: 'dark' } })
console.log('Blocked optional preferences preserve system appearance and manual guide access.')

await withBrowser(async (page, origin) => {
  await page.addInitScript(() => {
    const ids = ['adapt', 'adept', 'adopt']
    const words = Object.fromEntries(ids.map(id => [id, {
      id, text: id, gloss: '例词', meanings: [], source: 'manual', groupId: 'g', addedAt: 1,
    }]))
    const groups = { g: { id: 'g', wordIds: ids, manual: true, createdAt: 1 } }
    localStorage.setItem('lexicon-guide-v3', 'complete')
    localStorage.setItem('lexicon-state-v1', JSON.stringify({ words, groups, stats: {} }))
  })
  page.setDefaultTimeout(6000)
  await page.goto(origin)
  await page.getByRole('button', { name: '录入与管理词汇' }).click()
  await page.locator('[data-card-id="g"]').getByRole('button', { name: /^编辑 / }).click()
  const dialog = page.getByRole('dialog')
  const rows = () => dialog.locator('[data-editor-row-id]').evaluateAll(items => items.map(item => item.dataset.editorRowId))
  const grip = dialog.locator('[data-editor-row-id="adapt"] .management-grip')
  const over = dialog.locator('[data-editor-row-id="adept"]')
  await grip.hover()
  for (const end of ['pointercancel', 'pointerup']) {
    await grip.dispatchEvent('pointerdown', { pointerType: 'touch', button: 0 })
    await dialog.locator('.management-grip[data-armed=true]').waitFor()
    const box = await over.boundingBox()
    assert.ok(box)
    await grip.dispatchEvent('pointermove', { pointerType: 'touch', clientX: box.x + 25, clientY: box.y + box.height - 5 })
    await grip.dispatchEvent(end, { pointerType: 'touch' })
    await dialog.locator('.management-grip[data-armed=true]').waitFor({ state: 'hidden' })
    assert.deepEqual(await rows(), end === 'pointercancel' ? ['adapt', 'adept', 'adopt'] : ['adept', 'adapt', 'adopt'])
  }
  await grip.press('ArrowUp')
  assert.deepEqual(await rows(), ['adapt', 'adept', 'adopt'])
  const operation = async (text, title) => {
    await dialog.getByRole('button', { name: '管理「' + text + '」的成员操作' }).click()
    const popover = page.locator('[data-slot=popover-content]')
    await popover.getByRole('button', { name: new RegExp('^' + title) }).click()
    await popover.getByRole('button', { name: title, exact: true }).click()
    await dialog.locator('[data-editor-row-id="' + text + '"]').waitFor({ state: 'detached' })
  }
  await operation('adapt', '删除单词')
  await operation('adept', '移出本组')
  // Wait for the second message, so the preceding toast cannot slip behind it mid-hover.
  await page.locator('[data-sonner-toast][data-front=true]').filter({ hasText: '移出「adept」' }).hover()
  await page.locator('[data-sonner-toast]').filter({ hasText: '已删除「adapt」' })
    .getByRole('button', { name: '撤销' }).click()
  await page.getByText('已恢复为独立单词', { exact: true }).waitFor()
  await page.waitForFunction(() => {
    const state = JSON.parse(localStorage.getItem('lexicon-state-v1'))
    const word = state.words.adapt
    return word && word.groupId !== 'g' && state.groups[word.groupId]?.wordIds.length === 1
  })
  assert.deepEqual(await rows(), ['adopt'])
  assert.ok(await dialog.getByRole('button', { name: '保存词条' }).isEnabled())
})
console.log('Touch cancellation, touch release and keyboard ordering passed. A conflicting delete undo recovers the word independently without rejoining the open group draft.')
