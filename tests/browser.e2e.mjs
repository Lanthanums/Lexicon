import assert from 'node:assert/strict'
import { confirmTwice, editAndWaitForMirror, frontNotice, checkComposition, checkOffline, checkStartup, importAndWaitForMirror, readMirror } from './pageFixture.cjs'
import { openSeededLibrary, withBrowser } from './browserFixture.mjs'

async function checkRadioKeys(group, names) {
  await group.waitFor()
  const buttons = group.getByRole('radio')
  assert.deepEqual(await buttons.allTextContents(), names)
  await buttons.first().focus()
  let index = 0
  for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) {
    await buttons.nth(index).press(key)
    const delta = key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1
    index = (index + delta + names.length) % names.length
    assert.deepEqual(await buttons.evaluateAll(nodes => nodes.map(node => [
      node.getAttribute('aria-checked'), node.tabIndex, node === document.activeElement,
    ])), names.map((_, i) => [String(i === index), i === index ? 0 : -1, i === index]))
  }
}

async function checkProviderLabels(form, expected) {
  const labels = form.locator('.provider-fields label')
  await labels.first().waitFor()
  assert.deepEqual(await labels.allTextContents(), expected)
  for (const [index, text] of expected.entries()) {
    const field = form.getByLabel(text, { exact: true })
    await labels.nth(index).click()
    assert.equal(await field.evaluate(input => input.labels.length === 1 && document.activeElement === input), true, text)
  }
  assert.equal(await form.locator('input[type=password]').count(), 1)
}

async function checkDictionaryPreferences(page) {
  const provider = name => page.locator('.provider-row').filter({ hasText: name })
  const form = page.getByRole('dialog')
  const addBaidu = page.getByRole('button', { name: '+ 百度翻译', exact: true })
  await addBaidu.click()
  await checkProviderLabels(form, ['APP ID', '密钥'])
  await form.getByLabel('密钥', { exact: true }).fill('cancelled')
  await form.getByRole('button', { name: '保存并启用' }).click()
  await page.getByText('请填写完整的 ID 与密钥', { exact: true }).waitFor()
  await form.getByRole('button', { name: '取消', exact: true }).click()
  await form.waitFor({ state: 'detached' })
  await addBaidu.click()
  assert.equal(await form.getByLabel('密钥', { exact: true }).inputValue(), '')
  await form.getByLabel('APP ID', { exact: true }).fill(' fixture ')
  await form.getByLabel('密钥', { exact: true }).fill(' sample ')
  await form.getByRole('button', { name: '保存并启用' }).click()
  await page.getByRole('button', { name: '+ 自定义 API', exact: true }).click()
  await checkProviderLabels(form, ['名称', '接口地址模板', 'App ID（可选）', '密钥（可选）', '释义字段路径（可选）'])
  await form.getByLabel('名称', { exact: true }).fill(' Example ')
  await form.getByRole('button', { name: '添加', exact: true }).click()
  await page.getByText('接口地址必须包含 {word} 占位符', { exact: true }).waitFor()
  assert.equal(await form.getByLabel('名称', { exact: true }).inputValue(), ' Example ')
  await form.getByLabel('接口地址模板').fill('https://example.invalid/{word}')
  const added = await editAndWaitForMirror(page, () =>
    confirmTwice(form.getByRole('button', { name: '添加', exact: true })))
  assert.equal(added.settings.dictProviders.length, 4)
  const [first, second, custom, last] = added.settings.dictProviders
  assert.deepEqual([first.id, second.id, second.appId, second.apiKey, custom.label, last.id],
    ['youdao-web', 'baidu', 'fixture', 'sample', 'Example', 'wiktionary'])
  await provider('Example').getByRole('button', { name: /设为首选/ }).click()
  await provider('Example').getByRole('switch').click()
  assert.ok(await provider('网易有道').getByRole('button', { name: /设为首选/ }).isDisabled())
  await provider('Example').getByRole('button', { name: '移除' }).click()
  await provider('百度翻译').getByRole('button', { name: /设为首选/ }).click()
  await provider('百度翻译').getByRole('button', { name: '修改密钥' }).click()
  await form.getByLabel('密钥', { exact: true }).fill(' updated ')
  const updated = await editAndWaitForMirror(page, () => form.getByRole('button', { name: '保存并启用' }).click())
  assert.deepEqual(updated.settings.dictProviders, [{ ...second, apiKey: 'updated' }, first, last])
}

await withBrowser(async (page, origin) => {
  page.setDefaultTimeout(6000)
  await page.goto(origin)
  const custom = label => ({ id: 'custom-old', enabled: true, label, endpoint: 'https://example.invalid/' + label + '/{word}' })
  const preset = label => ({ id: 'baidu', enabled: false, label, appId: 'app-' + label, apiKey: 'demo-' + label })
  const dictProviders = [custom('first'), custom('second'), preset('alpha'), preset('beta')]
  const row = name => page.locator('.provider-row').filter({ hasText: name })
  await page.getByRole('button', { name: '设置与备份', exact: true }).click()
  const imported = await importAndWaitForMirror(page, 'duplicates.json', { words: {}, groups: {}, stats: {}, settings: { dictProviders } }, { includeServices: true })
  assert.deepEqual(imported.settings.dictProviders, dictProviders)
  const dialog = page.getByRole('dialog')
  await row('beta').getByRole('button', { name: '修改密钥' }).click()
  assert.equal(await dialog.getByLabel('APP ID', { exact: true }).inputValue(), 'app-beta')
  await dialog.getByLabel('密钥', { exact: true }).fill('new-demo')
  const saved = await editAndWaitForMirror(page, () => dialog.getByRole('button', { name: '保存并启用' }).click())
  const configured = saved.settings.dictProviders
  assert.ok(await row('second').getByRole('button', { name: /设为首选/ }).isEnabled())
  const prefer = name => row(name).getByRole('button', { name: /设为首选/ })
  const promoted = await editAndWaitForMirror(page, () => confirmTwice(prefer('second')))
  assert.deepEqual(promoted.settings.dictProviders, [configured[1], configured[0], ...configured.slice(2)])
  await prefer('first').click()
  const removed = await editAndWaitForMirror(page, () =>
    confirmTwice(row('first').getByRole('button', { name: '移除' })))
  const remaining = removed.settings.dictProviders
  assert.deepEqual(configured, [...dictProviders.slice(0, 3), { ...dictProviders[3], apiKey: 'new-demo', enabled: true }])
  assert.deepEqual(remaining, configured.slice(1))
  await page.reload()
  await page.getByRole('button', { name: '设置与备份', exact: true }).click()
  await row('second').waitFor()
  assert.deepEqual((await readMirror(page)).settings.dictProviders, remaining)
})
console.log('Duplicate service IDs retain independent credentials, selection and removal across reloads.')

await withBrowser(async (page, origin) => {
  await page.goto(origin)
  const nav = page.getByRole('navigation', { name: '主导航' })
  await nav.getByRole('button', { name: '设置与备份' }).click()
  assert.equal(await page.getByRole('button', { name: '打开数据文件夹' }).count(), 0)
  assert.equal(await page.evaluate(() => typeof window.lexicon), 'undefined')
  await checkOffline(page)
  await checkStartup(page, false)

  await checkRadioKeys(page.getByRole('radiogroup', { name: '近义词模式' }), ['离线候选', '联网校验'])
  await checkDictionaryPreferences(page)

  const legacy = {
    words: { probe: { id: 'probe', text: 'sample', gloss: '样例', meanings: [], source: 'manual', groupId: 'g', addedAt: 1 } },
    groups: { g: { id: 'g', wordIds: ['probe'], manual: false, createdAt: 1 } },
    stats: { probe: { correct: 3, wrong: 1, level: 2 } },
  }
  await importAndWaitForMirror(page, 'old-browser-profile.json', legacy)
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
  samples.push('zebra', 'zero', 'zigzag', 'zinc', 'zodiac', 'zucchini', 'zygote')
  for (const [i, text] of samples.entries()) {
    const groupId = i < 3 ? 'source' : text
    fixture.words[text] = { id: text, text, groupId, gloss: text === 'apple' ? '苹果' : text,
      phonetic: text === 'adapt' ? '/əˈdæpt/' : '', meanings: [], source: 'manual', addedAt: i + 1 }
    fixture.groups[groupId] ??= { id: groupId, wordIds: [], createdAt: i + 1, manual: false }
    fixture.groups[groupId].wordIds.push(text)
  }
  await importAndWaitForMirror(page, 'picker.json', fixture)
  await nav.getByRole('button', { name: '录入与管理词汇' }).click()
  await page.getByRole('button', { name: '新建词组' }).click()
  const search = dialog.getByPlaceholder('搜索单词、音标或释义')
  const create = dialog.getByRole('button', { name: '创建关系组' })
  const candidates = dialog.getByRole('group', { name: '候选词' })
  await dialog.getByText('成员 · 0 / 2').waitFor()
  const beyond = candidates.getByRole('button', { name: '添加 zucchini' })
  assert.equal(await candidates.getByRole('button').count(), 80)
  assert.equal(await beyond.count(), 0)
  await search.fill('zuc')
  await beyond.click()
  assert.equal(await search.inputValue(), 'zuc')
  assert.equal(await beyond.count(), 0)
  await dialog.getByRole('button', { name: '移出「zucchini」' }).click()
  await beyond.waitFor()
  await search.fill('')
  await page.mouse.move(0,0)
  assert.equal(await create.isDisabled(), true)
  assert.doesNotMatch(await dialog.innerText(), /收起添加|独立单词|另有|可选|还没有成员/)
  assert.equal(await dialog.locator('textarea').count(), 0)
  assert.equal(await search.evaluate(el => el.getBoundingClientRect().left -
    el.previousElementSibling.getBoundingClientRect().right), 12)
  await checkRadioKeys(dialog.getByRole('radiogroup', { name: '关系类型' }), ['形近组', '近义组', '自定义组'])
  await dialog.getByRole('radio', { name: '形近组' }).press('ArrowRight')
  await dialog.getByText('新建近义组').waitFor()
  await dialog.getByRole('radio', { name: '自定义组' }).click()
  await dialog.getByText('新建自定义组').waitFor()
  await dialog.getByRole('radio', { name: '形近组' }).click()
  await search.fill('dæpt')
  assert.equal(await candidates.getByRole('button').count(), 1)
  await checkComposition(search)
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
  await dialog.getByLabel('组名', { exact: true }).fill('新组')
  await notes.fill('测试笔记')
  const saved = await editAndWaitForMirror(page, () => create.click())
  await dialog.waitFor({ state: 'detached' })
  assert.notEqual(saved.words.adapt.groupId, 'source')
  const group = saved.groups[saved.words.adapt.groupId]
  assert.deepEqual(group.wordIds, ['apple','adapt'])
  assert.deepEqual(saved.groups.source.wordIds, ['adept','adopt'])
  assert.equal(group.notes, '测试笔记')
  assert.equal(group.name, '新组')

  const front = frontNotice(page)
  const undo = front.getByRole('button', { name: '撤销', exact: true })
  await undo.waitFor()
  assert.deepEqual(await front.evaluate(n => {
    const icon = n.querySelector('[data-icon]')
    return [getComputedStyle(n).gap, getComputedStyle(n).fontSize, icon.offsetWidth, icon.offsetHeight,
      getComputedStyle(n.querySelector('[data-action]')).backgroundColor]
  }), ['12px','14px',24,24,'rgb(163, 201, 194)'])
  const restored = await editAndWaitForMirror(page, () => undo.click())
  assert.equal(restored.words.adapt.groupId, 'source')

  // A notice must not block search pagination or close its dialog when dismissed.
  await page.setViewportSize({width:780,height:620})
  await entry.fill('123')
  await entry.press('Enter')
  await front.getByText('请输入英文单词').waitFor()
  assert.equal(await entry.inputValue(), '123')
  await entry.fill('ＡＰＰＬＥ')
  await entry.press('Enter')
  await front.getByText('「apple」已在词库中').waitFor()
  assert.equal(await entry.inputValue(), '')
  await front.getByRole('button', { name: '查看', exact: true }).click()
  await page.locator('[data-management-word=apple][data-located]').waitFor()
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
  await openSeededLibrary(page, page.url(), '{corrupt')
  await page.getByRole('heading', { name:'词库已进入只读模式' }).waitFor()
  assert.equal(await page.getByRole('navigation').count(), 0)
  assert.deepEqual(await page.evaluate(() => [
    localStorage.getItem('lexicon-state-v1'),
    localStorage.getItem('lexicon-unreadable-original'),
  ]), ['{corrupt', null])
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
  await page.locator('[data-sonner-theme=dark]').getByText('外观设置未保存，请检查设备存储', { exact: true }).waitFor()
  assert.ok(await page.evaluate(() => document.documentElement.classList.contains('dark')))
  await page.getByRole('button', { name: '互动使用教学' }).click()
  await page.getByRole('button', { name: '退出教学' }).click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
}, { firstRun: true, pageOptions: { colorScheme: 'dark' } })
console.log('Blocked optional preferences preserve system appearance and manual guide access.')

await withBrowser(async (page, origin) => {
  await page.addInitScript(() => {
    // The system changes between applying the initial scheme and mounting the toaster.
    // Deliver the media change event only after the toast is visible.
    const match = window.matchMedia.bind(window)
    window.matchMedia = query => {
      const media = match(query)
      if (query === '(prefers-color-scheme: dark)' && !window.publishScheme) {
        let dark = false
        Object.defineProperty(media, 'matches', { get: () => dark })
        queueMicrotask(() => { dark = true })
        window.publishScheme = () => media.dispatchEvent(new MediaQueryListEvent('change', { matches: dark }))
      }
      return media
    }
  })
  await page.goto(origin)
  const input = page.getByRole('textbox', { name: '录入英文单词', exact: true })
  await input.fill(';;;')
  await input.press('Enter')
  const toasts = page.locator('[data-sonner-theme]')
  await toasts.getByText('请输入英文单词', { exact: true }).waitFor()
  assert.equal(await page.locator('html').evaluate(el => el.style.colorScheme), 'light')
  assert.equal(await toasts.getAttribute('data-sonner-theme'), 'light')
  await page.evaluate(() => window.publishScheme())
  await page.locator('html.dark [data-sonner-theme=dark]').getByText('请输入英文单词', { exact: true }).waitFor()
}, { pageOptions: { colorScheme: 'light' } })
console.log('The toast follows the applied page theme even with a pending system change.')

await withBrowser(async (page, origin) => {
  await page.goto(origin)
  await page.getByRole('button', { name: '设置与备份' }).click()
  const selected = page.getByRole('group', { name: '主题模式' }).locator('[aria-pressed=true]')
  async function check(label, scheme) {
    await page.waitForFunction(expected => document.documentElement.style.colorScheme === expected, scheme)
    await selected.filter({ hasText: label }).waitFor()
    assert.equal(await selected.innerText(), label)
    assert.equal(await page.locator('html').evaluate(node => node.classList.contains('dark')), scheme === 'dark')
  }
  await check('跟随系统', 'light')
  await page.emulateMedia({ colorScheme: 'dark' })
  await check('跟随系统', 'dark')
  await page.getByRole('button', { name: /^浅色 / }).click()
  await check('浅色', 'light')
  await page.emulateMedia({ colorScheme: 'light' })
  await page.emulateMedia({ colorScheme: 'dark' })
  await check('浅色', 'light')
  // A second document in the same origin delivers a real storage event.
  await page.evaluate(() => {
    const frame = document.createElement('iframe')
    document.body.appendChild(frame)
    frame.contentWindow.localStorage.removeItem('lexicon-appearance')
    frame.remove()
  })
  await check('跟随系统', 'dark')
}, { pageOptions: { colorScheme: 'light' } })
console.log('An explicit preference survives OS changes. Removing it restores system appearance across documents.')

await withBrowser(async (page, origin) => {
  page.setDefaultTimeout(5000)
  const nav = page.getByRole('navigation')
  const url = origin + '/?profile=1#learning'
  const logs = []
  page.on('console', message => {
    if (message.text().startsWith('[startup]')) logs.push(message.text())
  })
  await page.goto(url)
  await nav.waitFor()
  await checkStartup(page, true)
  assert.ok(logs.some(line => line.includes(' second-frame ')))
  for (const line of logs) {
    assert.match(line, /^\[startup\] [a-z-]+ \d+ \d+$/)
  }
  const historyLength = await page.evaluate(() => history.length)
  await nav.getByRole('button', { name: '录入与管理词汇' }).click()
  await page.getByRole('button', { name: '搜索词库' }).waitFor()
  assert.equal(page.url(), url)
  assert.equal(await page.evaluate(() => history.length), historyLength)

  // Test external history changes. Tabs remain local and only root paths mount Home.
  await page.evaluate(() => {
    history.pushState({}, '', '/unknown')
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
  await nav.waitFor({ state: 'detached' })
  await page.goBack()
  await nav.waitFor()
  assert.equal(page.url(), url)
  for (const [pathname, renders] of [['///', true], ['/index.html', false], ['/%2F', false], ['/', true]]) {
    await page.evaluate(path => {
      history.replaceState({}, '', location.origin + path)
      window.dispatchEvent(new PopStateEvent('popstate'))
    }, pathname)
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal(await nav.count(), Number(renders), pathname)
  }
})
console.log('The workspace retains root URLs, query parameters, fragments and browser history semantics.')

await Promise.all([false, true].map(firstRun => withBrowser(async (page, origin) => {
  page.setDefaultTimeout(6000)
  await page.goto(origin)
  const exit = page.getByRole('button', { name: '退出教学', exact: true })
  const saved = () => page.evaluate(() => localStorage.getItem('lexicon-guide-v3'))
  await page.getByRole('navigation').waitFor()
  assert.equal(await saved(), firstRun ? null : 'complete')
  if (!firstRun) {
    await page.evaluate(() => localStorage.removeItem('lexicon-guide-v3'))
    await page.reload()
  }
  await exit.click()
  await exit.waitFor({ state: 'detached' })
  await page.reload()
  await page.getByRole('button', { name: '录入与管理词汇', exact: true }).click()
  assert.equal(await saved(), 'dismissed')
}, { firstRun, pageOptions: { reducedMotion: 'reduce' } })))
console.log('Parallel new and returning sessions retain their own guide preferences across reloads.')
