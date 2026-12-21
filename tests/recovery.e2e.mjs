import assert from 'node:assert/strict'
import { frontNotice, checkMirrorUnchanged, editAndWaitForMirror, importAndWaitForMirror, readMirror, waitForSnapshot } from './pageFixture.cjs'
import { installPendingBackup, openSeededLibrary, withBrowser } from './browserFixture.mjs'

async function downloadJson(page, button, expectedName, includeServices = false) {
  const downloading = page.waitForEvent('download')
  await page.getByRole('button', { name: button, exact: true }).click()
  if (button === '导出备份') {
    const modal = page.getByRole('alertdialog')
    const services = modal.getByRole('switch', { name: '包含服务配置与密钥' })
    assert.equal(await services.isChecked(), false)
    if (includeServices) {
      await services.click()
      await modal.getByText(/明文密钥/).waitFor()
    }
    await modal.getByRole('button', { name: '确认导出', exact:true }).click()
  }
  const file = await downloading
  assert.match(file.suggestedFilename(), expectedName)
  const chunks = []
  for await (const chunk of await file.createReadStream()) chunks.push(chunk)
  return Buffer.concat(chunks).toString('utf8')
}

await withBrowser(async (page, origin) => {
  await page.addInitScript(() => {
    window.writes = 0
    window.recoveryChecks = 0
    window.lexicon = {
      loadSnapshot: async () => null,
      saveSnapshot: async () => {},
      hasBeforeImport: async () => { window.recoveryChecks++; return true },
      loadBeforeImport: () => new Promise(resolve => { window.finishRead = resolve }),
      saveBeforeImport: async () => { window.writes++ },
      setTheme: async () => {},
    }
  })
  await page.goto(origin)
  await page.getByRole('navigation').getByRole('button', { name: '设置与备份' }).click()
  await page.getByRole('button', { name: '恢复导入前副本', exact: true }).click()
  await page.getByRole('button', { name: '确认恢复', exact: true }).click()
  await page.waitForFunction(() => typeof window.finishRead === 'function')

  await page.locator('input[type=file]').setInputFiles({
    name: 'conflict.json', mimeType: 'application/json', buffer: Buffer.from('{"words":{},"groups":{},"stats":{}}'),
  })
  await page.getByRole('button', { name: '确认导入', exact: true }).click()
  await page.getByText('正在处理另一项词库操作，请稍后重试', { exact: true }).waitFor({ timeout: 5000 })
  assert.equal(await page.evaluate(() => window.writes), 0)

  // An ordinary edit lands while disk is still reading the requested recovery copy.
  const checks = await page.evaluate(() => window.recoveryChecks)
  const toggle = page.getByRole('switch', { name: '自动分组建议开关' })
  const toggled = await editAndWaitForMirror(page, () => toggle.click())
  assert.equal(toggled.learning.enabled, false)
  assert.equal(await page.evaluate(() => window.recoveryChecks), checks)
  await page.evaluate(() => window.finishRead(JSON.stringify({ words: {}, groups: {}, stats: {} })))
  const outcome = frontNotice(page).getByText(/^(词库已恢复|备份期间词库发生变化，请重新恢复)$/)
  await outcome.waitFor({ timeout: 5000 })
  assert.equal(await outcome.innerText(), '备份期间词库发生变化，请重新恢复')
  assert.equal(await toggle.isChecked(), false)
  assert.equal(await page.evaluate(() => window.writes), 0)
  assert.equal(await page.evaluate(() => localStorage.getItem('lexicon-before-import')), null)
  // Selecting two files while the first is still being read must not replace the second confirmation.
  await page.evaluate(() => {
    const text = File.prototype.text
    File.prototype.text = function () {
      if (this.name === 'slow.json') return new Promise(resolve => { window.finishSlow = () => resolve('{}') })
      return text.call(this)
    }
  })
  const files = page.locator('input[type=file]')
  for (const name of ['slow.json', 'newest.json']) {
    await files.setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from('{}') })
  }
  const confirmation = page.getByRole('alertdialog')
  await confirmation.getByText(/newest.json/).waitFor()
  await page.evaluate(async () => {
    window.finishSlow()
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
  assert.match(await confirmation.innerText(), /newest.json/)
  const include = confirmation.getByRole('switch', {name:'导入服务配置与密钥'})
  await include.click()
  assert.equal(await include.isChecked(), true)
  const size = page.viewportSize()
  await page.setViewportSize({width:320, height:680})
  await files.setInputFiles({name: 'long-' + 'a'.repeat(60) + '.json', mimeType: 'application/json', buffer: Buffer.from('{}')})
  await confirmation.getByText(/long-aaa/).waitFor()
  assert.equal(await include.isChecked(), false, 'consent is bound to one file')
  assert.ok(await confirmation.evaluate(e => e.scrollWidth <= e.clientWidth))
  await page.setViewportSize(size)
  await confirmation.getByRole('button', { name: '取消' }).click()
  await confirmation.waitFor({ state: 'detached' })
  const archive = [{ id: 'g', wordIds: ['old'], name: '原分组', notes: '笔记', kind: 'custom', createdAt: 1 }]
  const source = {
    words: {}, groups: {}, stats: {}, relationArchive: archive, settings: { synonymMode: 'verified', synonymApiKey: 'synthetic-test' },
  }
  const standard = await importAndWaitForMirror(page, 'archive.json', source)
  assert.equal(standard.settings.synonymApiKey, undefined)
  const imported = await importAndWaitForMirror(page, 'archive.json', source, { includeServices:true })
  const backup = { ...imported }
  delete backup.snapshotAt
  delete backup.snapshotRevision
  const json = await downloadJson(page, '导出备份', /^lexicon-private-\d{4}-\d{2}-\d{2}\.json$/, true)
  const portable = await downloadJson(page, '导出备份', /^lexicon-backup-\d{4}-\d{2}-\d{2}\.json$/)
  assert.deepEqual(JSON.parse(portable), {...backup, settings: { threshold:backup.settings.threshold }})
  assert.doesNotMatch(portable, /synthetic-test|synonymApiKey|dictProviders/)
  assert.equal(json, JSON.stringify(backup, null, 2))
  assert.equal(JSON.parse(json).settings.synonymApiKey, 'synthetic-test')
  const key = page.locator('#synonym-api-key')
  assert.equal(await key.inputValue(), 'synthetic-test')
  assert.equal(await downloadJson(page, '导出关系归档', /^lexicon-relation-archive\.json$/), JSON.stringify(archive, null, 2))
  // A programmatic fill can exceed the native keyboard input limit.
  const before = await readMirror(page)
  assert.equal(await key.getAttribute('maxlength'), '256')
  await key.evaluate(field => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, 'x'.repeat(257))
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await page.getByRole('button', { name: '保存密钥', exact: true }).click()
  await frontNotice(page).getByText(/密钥.*256/).waitFor()
  await checkMirrorUnchanged(page, before)
  assert.equal((await key.inputValue()).length, 257)
  await key.fill('unsaved-example')
  await page.getByRole('button', { name: '清空全部数据' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: '全部清空' }).click()
  await page.getByRole('radio', { name: '联网校验' }).click()
  assert.equal(await key.inputValue(), '')
})
console.log('Concurrent recovery, full backup and separate archived relationship exports passed.')

async function startDefinitionRetry(page, origin) {
  const fixture = {
    words: { bank: { id: 'bank', text: 'bank', groupId: 'g', gloss: '银行', source: 'api', meanings: [], addedAt: 42 } },
    groups: { g: { id: 'g', wordIds: ['bank'], manual: false, createdAt: 1 } },
    stats: {},
  }
  await page.addInitScript(() => {
    const native = window.fetch.bind(window)
    window.fetch = (input, init) => {
      const raw = new URL(String(input), location.href)
      const url = raw.pathname === '/fwd' ? new URL(raw.searchParams.get('url')) : raw
      if (url.hostname === 'api.dictionaryapi.dev') {
        window.retrySignal = init.signal
        return new Promise(resolve => {
          window.finishRetry = () => resolve(Response.json([{
            word: 'bank', phonetic: '/bank/', meanings: [{ partOfSpeech: 'noun', definitions: [{ definition: 'river edge' }] }],
          }]))
        })
      }
      if (url.hostname === 'api.mymemory.translated.net') {
        return Promise.resolve(Response.json({ responseData: { translatedText: '模拟词典的释义' } }))
      }
      if (url.hostname === 'en.wiktionary.org') return Promise.resolve(new Response(null, { status: 404 }))
      return native(input, init)
    }
  })
  page.setDefaultTimeout(6000)
  await openSeededLibrary(page, origin, fixture)
  const button = name => page.getByRole('button', { name, exact: true })
  await button('录入与管理词汇').click()
  await button('重试 bank 的释义').click()
  await page.waitForFunction(() => window.finishRetry)
  return { button, fixture }
}

for (const retryFirst of [true, false]) {
  await withBrowser(async (page, origin) => {
    const { button } = await startDefinitionRetry(page, origin)
    await button('编辑 bank').click()
    const dialog = page.getByRole('dialog')
    const note = dialog.getByLabel('编辑 bank 的用法笔记', { exact: true })
    await note.fill('我的笔记')
    const finish = () => page.evaluate(() => window.finishRetry())
    const save = () => button('保存词条').click()
    await editAndWaitForMirror(page, retryFirst ? finish : save)
    if (retryFirst) {
      assert.equal(await note.inputValue(), '我的笔记')
      assert.equal(await dialog.getByLabel('编辑 bank 的中文释义', { exact: true }).inputValue(), '模拟词典的释义')
    }
    const saved = await editAndWaitForMirror(page, retryFirst ? save : finish)
    const { bank } = saved.words
    assert.equal(bank.usageNote, '我的笔记')
    assert.equal(bank.gloss, '模拟词典的释义')
    assert.equal(bank.phonetic, '/bank/')
    assert.match(bank.meanings[0].en, /river edge/)
    assert.ok(!Object.hasOwn(bank, 'example'))
  })
}
console.log('Notes and retried definitions survive in either order without creating empty optional fields.')

await withBrowser(async (page, origin) => {
  const { button, fixture } = await startDefinitionRetry(page, origin)
  await button('设置与备份').click()
  await importAndWaitForMirror(page, 'new-library.json', fixture)
  await page.evaluate(() => {
    window.finishOld = window.finishRetry
    delete window.finishRetry
  })
  await button('录入与管理词汇').click()
  assert.ok(await page.evaluate(() => window.retrySignal.aborted), 'the old request must be cancelled')
  // The mock intentionally ignores cancellation until told to resolve. The new request must not wait.
  await button('重试 bank 的释义').click({ timeout: 2000 })
  await page.waitForFunction(() => window.finishRetry)
  await page.evaluate(async () => {
    window.finishOld()
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
  const card = page.locator('[data-card-id=bank]')
  await card.getByText('银行', { exact: true }).waitFor()
  const busy = button('正在重试 bank 的释义')
  assert.equal(await busy.count(), 1)
  await button('列表视图').click()
  assert.equal(await busy.isDisabled(), true)
  await button('瀑布流视图').click()
  assert.equal(await busy.isDisabled(), true)
  await page.evaluate(() => window.finishRetry())
  await card.getByText('模拟词典的释义', { exact: true }).waitFor()
  await frontNotice(page).filter({ hasText: '「bank」的释义已更新' })
    .getByRole('button', { name: '撤销' }).click()
  await button('重试 bank 的释义').waitFor()
  await card.getByText('银行', { exact: true }).waitFor()
})
console.log('Replacing the library cancels a definition retry even for a byte-identical word.')

await withBrowser(async (page, origin) => {
  await page.addInitScript(() => {
    window.thresholdMessages = []
    const RealWorker = window.Worker
    window.Worker = class extends RealWorker {
      postMessage(message) {
        if (message.words && !message.locked) window.thresholdMessages.push({ count: message.words.length })
        super.postMessage(message)
      }
    }
  })
  page.setDefaultTimeout(6000)
  await page.goto(origin)
  await page.getByRole('button', { name: '设置与备份' }).click()
  const fixture = { words: {}, groups: {}, stats: {}, learning: { enabled: true, addCount: 100, traces: [] } }
  const imported = await importAndWaitForMirror(page, 'hundred.json', fixture)
  assert.deepEqual(await page.evaluate(() => window.thresholdMessages), [])
  assert.deepEqual(imported.learning, fixture.learning)
})
console.log('Importing past milestones never synthesizes new learning history.')

for (const invalidReply of [false, true]) await withBrowser(async (page, origin) => {
  const fixture = {
    words: {}, groups: {}, stats: {},
    settings: {
      threshold: .7,
      dictProviders: [{ id: 'test', label: '测试', enabled: true, endpoint: 'https://example.invalid/{word}' }],
    },
    learning: { enabled: true, addCount: 49, traces: [] },
  }
  await page.addInitScript(() => {
    const local = window.fetch.bind(window)
    window.fetch = (input, init) => String(input).includes('example.invalid')
      ? Promise.resolve(Response.json({ translation: '模拟词义' }))
      : local(input, init)
    window.jobs = []
    window.Worker = class extends Worker {
      postMessage(data) {
        if (!data.words || data.locked) return super.postMessage(data)
        this.job = {
          threshold: data.threshold, stopped: false,
          finish: (result = null) => this.dispatchEvent(new MessageEvent('message', { data: result })),
        }
        window.jobs.push(this.job)
      }
      terminate() {
        if (this.job) this.job.stopped = true
        super.terminate()
      }
    }
  })
  page.setDefaultTimeout(6000)
  await openSeededLibrary(page, origin, fixture)
  const button = name => page.getByRole('button', { name, exact: true })
  await button('录入与管理词汇').click()
  const input = page.getByRole('textbox', { name: '录入英文单词' })
  await input.fill('flux')
  await input.press('Enter')
  await page.waitForFunction(() => window.jobs.length === 1)
  if (invalidReply) {
    await page.evaluate(() => window.jobs[0].finish({ suggested: .8, f1: Infinity, positivePairs: 2 }))
    await page.getByText('本次阈值建议未生成，录入与复习已保存', { exact: true }).waitFor()
    const { state: added } = await waitForSnapshot(page, 'mirror', s => s.learning.addCount === 50, { timeout: 6000 })
    assert.deepEqual(added.learning.traces, [])
    await checkMirrorUnchanged(page, added)
    await page.reload()
    await button('录入与管理词汇').click()
    await page.locator('[data-card-id]').getByText('flux', { exact: true }).first().waitFor()
    assert.equal(await page.evaluate(() => window.jobs.length), 0)
    return
  }
  await button('设置与备份').click()
  const slider = page.getByRole('slider', { name: '匹配阈值', exact: true })
  await slider.press('ArrowRight')
  assert.equal(await slider.getAttribute('aria-valuenow'), '0.71')
  // Let the initial edit and slider change coalesce. The original job must already be stale.
  const { state: adjusted } = await waitForSnapshot(page, 'mirror', s => s.settings.threshold === .71, { timeout: 6000 })
  assert.equal(adjusted.learning.addCount, 50)
  const pending = await page.evaluate(() => window.jobs.map(({ threshold, stopped }) => [threshold, stopped]))
  const recorded = await editAndWaitForMirror(page, () => page.evaluate(() => window.jobs.forEach(job => job.finish())))
  assert.deepEqual(pending, [[.7, true], [.71, false]])
  assert.deepEqual(recorded.learning.traces.map(trace => trace.previous), [.71])
})
console.log('Only pending suggestions resample. Invalid replies cannot make the saved library unreadable.')

await withBrowser(async (page, origin) => {
  page.setDefaultTimeout(6000)
  await page.goto(origin)
  const button = name => page.getByRole('button', { name, exact: true })
  await button('设置与备份').click()
  const dialog = page.getByRole('dialog')
  const open = () => button('+ 自定义 API').click()
  async function cancel() {
    await dialog.getByRole('button', { name: '取消' }).click()
    await dialog.waitFor({ state: 'detached' })
  }
  const fields = ['名称', '接口地址模板', 'App ID（可选）', '密钥（可选）', '释义字段路径（可选）']
  const values = ['示例', 'https://example.invalid/{word}', 'demo', 'synthetic', 'response.key']
  const field = name => dialog.getByLabel(name, { exact: true })
  const read = () => Promise.all(fields.map(name => field(name).inputValue()))
  await open()
  for (const [i, name] of fields.entries()) await field(name).fill(values[i])
  await cancel()
  await open()
  assert.deepEqual(await read(), values)
  await cancel()
  await importAndWaitForMirror(page, 'replace.json', {
    words: {}, groups: {}, stats: {}, learning: { enabled: true, addCount: 50, traces: [] },
  })
  await open()
  assert.deepEqual(await read(), fields.map(() => ''))
  await cancel()

  // A slow file selection belongs to the library that opened the file picker.
  await page.evaluate(() => {
    File.prototype.text = () => new Promise(resolve => {
      window.finishRead = () => resolve('{"words":{},"groups":{},"stats":{}}')
    })
  })
  await page.locator('input[type=file]').setInputFiles({
    name: 'slow-before-reset.json', mimeType: 'application/json', buffer: Buffer.from('{}'),
  })
  await page.waitForFunction(() => window.finishRead)
  await button('清空全部数据').click()
  assert.match(await page.getByRole('alertdialog').innerText(), /将删除全部 0 个单词/)
  const cleared = await editAndWaitForMirror(page, () => button('全部清空').click())
  assert.equal(cleared.learning.addCount, 0)
  await page.evaluate(async () => {
    window.finishRead()
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
  assert.equal(await page.getByRole('alertdialog').count(), 0)
})
console.log('Unsubmitted dictionary drafts and slow backup selections stay in the library that opened them.')

await withBrowser(async (page, origin) => {
  page.setDefaultTimeout(6000)
  await page.clock.install()
  const snapshot = suggested => ({
    words: {}, groups: {}, stats: {},
    learning: {
      enabled: true, addCount: 50,
      traces: [{
        id: 'same', suggested, previous: 0.7, at: 100, f1: 0.75, wordCount: 50, groupCount: 25,
        applied: false, ack: false,
      }],
    },
  })
  await openSeededLibrary(page, origin, snapshot(0.75))
  const notice = page.locator('.learning-notice')
  await notice.filter({ hasText: '0.75' }).waitFor()
  await page.getByRole('button', { name: '设置与备份', exact: true }).click()
  await page.clock.fastForward(8000)
  await importAndWaitForMirror(page, 'replacement.json', snapshot(0.93))
  await notice.filter({ hasText: '0.93' }).waitFor()
  // Cross the original expiry and its closing transition. The new notice is still young.
  await page.clock.fastForward(8000)
  await page.clock.fastForward(500)
  assert.ok(await notice.isVisible())
  assert.equal(await notice.getAttribute('data-leaving'), null)
  await page.clock.fastForward(7500)
  await notice.waitFor({ state: 'detached' })
  await waitForSnapshot(page, 'mirror', s => s.learning.traces[0].ack, { timeout: 6000 })
})
console.log('Learning notices retain their full lifetime after importing a trace with the same ID.')

await withBrowser(async (page, origin) => {
  await page.goto(origin)
  const settings = page.getByRole('button', { name: '设置与备份', exact: true })
  await settings.click()
  const trace = { at: 100, previous: 0.7, f1: 0.8, wordCount: 50, groupCount: 25, applied: false }
  const legacy = { ...trace, id: 'same', suggested: 0.99 }
  await importAndWaitForMirror(page, 'history.json', {
    words: {}, groups: {}, stats: {},
    learning: { enabled: true, addCount: 50, traces: [legacy, { ...trace, id: 'same', suggested: 0.81 }] },
  })
  const notice = page.locator('.learning-notice')
  assert.match(await notice.innerText(), /0\.81/)
  await editAndWaitForMirror(page, () => notice.getByRole('button', { name: '采用' }).click())
  await page.reload()
  await settings.click()
  await page.getByText('建议记录（2）', { exact: true }).click()
  const historical = page.getByRole('listitem').filter({ hasText: '0.99' })
  assert.match(await historical.innerText(), /超出范围/)
  assert.equal(await historical.getByRole('button', { name: '采用' }).count(), 0)
  const saved = await readMirror(page)
  assert.equal(saved.settings.threshold, 0.81)
  assert.deepEqual(saved.learning.traces[0], legacy)
  await historical.getByRole('button', { name: '删除此痕迹' }).click()
  await page.getByText('建议记录（1）', { exact: true }).waitFor()
  await page.getByRole('listitem').filter({ hasText: '0.81' }).getByText('已采用').waitFor()
})
console.log('Unsupported historical suggestions stay inspectable without making the next startup unreadable.')

await withBrowser(async (page, origin) => {
  const source = {
    words: { a: { id: 'a', text: 'able', groupId: 'g', gloss: '原词库', source: 'manual', meanings: [], addedAt: 1 } },
    groups: { g: { id: 'g', wordIds: ['a'], manual: false, createdAt: 1 } }, stats: {},
  }
  const beginImport = await installPendingBackup(page)
  page.setDefaultTimeout(6000)
  await openSeededLibrary(page, origin, source)
  const button = name => page.getByRole('button', { name, exact: true })
  source.words.a.gloss = '另一份备份'
  const release = await beginImport(source)
  await button('录入与管理词汇').click()
  await page.locator('[data-card-id=a]').getByRole('button', { name: /^编辑 / }).click()
  const gloss = page.getByLabel('编辑 able 的中文释义')
  await gloss.fill('未保存的草稿')
  assert.equal(await release(), false)
  await page.getByText('词库未更改，请关闭词条或分组编辑器后重试', { exact: true }).waitFor()
  assert.equal(await gloss.inputValue(), '未保存的草稿')
  assert.equal(await page.evaluate(() => localStorage.getItem('lexicon-before-import')), null)
  const saved = await editAndWaitForMirror(page, () => button('保存词条').click())
  assert.equal(saved.words.a.gloss, '未保存的草稿')
})
console.log('Starting a draft during a pending import keeps the draft and cancels the old replacement.')

await withBrowser(async (page, origin) => {
  const beginImport = await installPendingBackup(page)
  page.setDefaultTimeout(5000)
  await page.goto(origin)
  const release = await beginImport({ words: {}, groups: {}, stats: {}, settings: { threshold: 0.8 } })
  await page.evaluate(() => {
    const finish = window.lexicon.finishBeforeImport
    window.lexicon.finishBeforeImport = async keep => {
      await finish(keep)
      if (!keep) throw new Error('disk locked')
    }
  })
  const current = await editAndWaitForMirror(page, () =>
    page.getByRole('switch', { name: '自动分组建议开关' }).click())
  assert.equal(await release(), false)
  const error = frontNotice(page)
  await error.getByText('未能还原上一次恢复副本，当前词库已保留', { exact: true }).waitFor()
  assert.match(await error.innerText(), /带时间戳的备份/)
  assert.deepEqual(await readMirror(page), current)
  assert.equal(await page.evaluate(() => localStorage.getItem('lexicon-before-import')), null)
}, { pageOptions: { viewport: { width: 390, height: 900 } } })
console.log('Recovery rollback failures identify the retained library and the dated desktop backups.')

await withBrowser(async (page, origin) => {
  const fixture = {
    words: {}, groups: {}, stats: {},
    settings: {
      dictProviders: [{ id: 'local-test', label: '测试', enabled: true, endpoint: 'https://example.invalid/{word}' }],
    },
  }
  await page.addInitScript(() => {
    window.attempts = 0
    const native = window.fetch.bind(window)
    window.fetch = (input, init) => {
      const raw = new URL(String(input), location.href)
      const url = raw.pathname === '/fwd' ? new URL(raw.searchParams.get('url')) : raw
      if (url.hostname === 'example.invalid') {
        const translation = '模拟词义' + ++window.attempts
        const response = Response.json({ translation })
        if (window.attempts === 1) {
          // Let a parsed body arrive in the same task as the tab switch.
          response.json = () => new Promise(resolve => {
            window.waiting = { signal: init.signal, finish: () => resolve({ translation }) }
          })
        }
        return Promise.resolve(response)
      }
      return native(input, init)
    }
  })
  page.setDefaultTimeout(6000)
  await openSeededLibrary(page, origin, fixture)
  const button = name => page.getByRole('button', { name, exact: true })
  const input = page.getByRole('textbox', { name: '录入英文单词' })
  await button('录入与管理词汇').click()
  await input.fill('flux')
  await input.press('Enter')
  await page.waitForFunction(() => window.waiting)
  const cancelled = await button('今日学习').evaluate(async node => {
    node.click()
    await Promise.resolve()
    const { signal, finish } = window.waiting
    finish()
    return signal.aborted
  })
  assert.equal(cancelled, true, 'leaving the tab cancels the batch before a late reply can be used')
  await button('录入与管理词汇').click()
  assert.equal(await input.inputValue(), 'flux')
  assert.ok(await input.isEditable())
  assert.equal(await page.locator('[data-management-word]').count(), 0)

  async function enter() {
    const saved = await editAndWaitForMirror(page, () => input.press('Enter'))
    assert.equal(Object.keys(saved.words).length, 1)
    return Object.values(saved.words)[0].gloss
  }
  assert.equal(await enter(), '模拟词义2')
  await button('设置与备份').click()
  await importAndWaitForMirror(page, 'same-settings.json', fixture)
  await button('录入与管理词汇').click()
  await input.fill('flux')
  assert.equal(await enter(), '模拟词义3')
  assert.equal(await page.evaluate(() => window.attempts), 3)
})
console.log('Leaving the entry tab cancels late results. Resubmission and a fresh library each request a new definition.')

await withBrowser(async (page, origin) => {
  await page.addInitScript(() => {
    const native = window.fetch.bind(window)
    window.fetch = (input, init) => {
      const url = new URL(String(input), location.href)
      if (url.hostname === 'wordoftheday.freeapi.me') {
        window.articleSignal = init.signal
        window.articles = (window.articles ?? 0) + 1
        return new Promise(resolve => {
          window.finishArticle = () => resolve(Response.json({ word: 'stale', definition: 'outdated' }))
        })
      }
      return native(input, init)
    }
  })
  page.setDefaultTimeout(6000)
  await page.goto(origin)
  await page.waitForFunction(() => window.finishArticle)
  const count = await page.evaluate(() => window.articles)
  const button = name => page.getByRole('button', { name, exact: true })
  await button('设置与备份').click()
  await importAndWaitForMirror(page, 'fresh.json', {
    words: { a: { id: 'a', text: 'fresh', gloss: '新鲜', groupId: 'g', meanings: [], source: 'manual', addedAt: 1 } },
    groups: { g: { id: 'g', wordIds: ['a'], manual: false, createdAt: 1 } }, stats: {},
  })
  await page.evaluate(() => window.finishArticle())
  await button('今日学习').click()
  await page.locator('.headword').waitFor()
  assert.equal(await page.evaluate(() => window.articles), count)
  assert.equal(await page.evaluate(() => window.articleSignal.aborted), true)
  assert.equal(await page.locator('.headword').textContent(), 'fresh')
  assert.equal(await page.evaluate(() => Object.keys(localStorage).some(key => key.startsWith('lexicon-daily-'))), false)
})
console.log('Whole-library replacement cancels a daily request without starting another one.')

await withBrowser(async (page, origin) => {
  await page.addInitScript(() => {
    const native = window.fetch.bind(window)
    window.fetch = (input, init) => {
      if (String(input).includes('wordoftheday.freeapi.me')) {
        window.articles ??= []
        return new Promise(resolve => {
          window.articles.push({ signal: init.signal, resolve })
        })
      }
      return native(input, init)
    }
  })
  page.setDefaultTimeout(6000)
  await page.goto(origin)
  await page.waitForFunction(() => window.articles?.length)
  const button = name => page.getByRole('button', { name, exact: true })
  const ids = ['apple', 'baker']
  const words = Object.fromEntries(ids.map(id => [id, {
    id, text: id, gloss: '释义', groupId: id, source: 'manual', meanings: [], addedAt: 1,
  }]))
  const groups = Object.fromEntries(ids.map(id => [id, { id, wordIds: [id], manual: false, createdAt: 1 }]))
  await button('设置与备份').click()
  // Settings can prepare a regrouping preview. Only a visible home sorts the words for today's pick.
  await page.evaluate(ids => {
    const compare = String.prototype.localeCompare
    window.dailyComparisons = 0
    String.prototype.localeCompare = function (other, ...options) {
      if (ids.includes(String(this)) && ids.includes(other)) window.dailyComparisons++
      return compare.call(this, other, ...options)
    }
  }, ids)
  await importAndWaitForMirror(page, 'two.json', { words, groups, stats: {} })
  assert.equal(await page.evaluate(() => window.dailyComparisons), 0)
  await button('今日学习').click()
  const heading = page.locator('.headword')
  const first = await heading.innerText()
  const attempts = await page.evaluate(() => window.articles?.length)
  await page.evaluate(initial => {
    // Without excluding the visible word this deterministic draw picks it again.
    Math.random = () => initial === 'apple' ? 0 : 0.99
  }, first)
  await button('换一个推荐词').click()
  await page.waitForFunction(previous => window.articles.length > previous, attempts)
  await button('换一个推荐词').click()
  await page.waitForFunction(previous => window.articles.length === previous + 2, attempts)
  const cancelled = await page.evaluate(() => {
    const [stale, current] = window.articles.slice(-2)
    current.resolve(new Response(null, { status: 404 }))
    return [stale.signal.aborted, current.signal.aborted]
  })
  assert.deepEqual(cancelled, [true, false])
  const next = first === 'apple' ? 'baker' : 'apple'
  await heading.filter({ hasText: next }).waitFor()
  await page.evaluate(async () => {
    for (const stale of window.articles.slice(0, -1)) {
      stale.resolve(Response.json({ word: 'stale', definition: 'outdated' }))
    }
    await new Promise(requestAnimationFrame)
  })
  assert.equal(await heading.innerText(), next)
  assert.equal(await page.evaluate(() => Object.keys(localStorage).some(key => key.startsWith('lexicon-daily-'))), false)
})
console.log('Only the latest daily shuffle can replace the displayed word or cache an article after import.')

await withBrowser(async (page, origin) => {
  await page.clock.setFixedTime(new Date('2025-01-21T12:00:00+08:00'))
  const ids = ['first', 'second']
  const words = Object.fromEntries(ids.map((id, index) => [id, {
    id, text: 'bank', gloss: index ? '河岸' : '银行', groupId: id, meanings: [], source: 'manual', addedAt: index,
  }]))
  const groups = Object.fromEntries(ids.map(id => [id, { id, wordIds: [id], manual: false, createdAt: 1 }]))
  page.setDefaultTimeout(6000)
  await openSeededLibrary(page, origin, { words, groups, stats: {} })
  await page.locator('.daily').getByText('河岸', { exact: true }).waitFor()
  await page.getByRole('button', { name: '在词库中查看' }).click()
  const highlighted = page.locator('[data-management-word][data-located]')
  await highlighted.waitFor()
  assert.equal(await highlighted.getAttribute('data-management-word'), 'second')
}, { pageOptions: { timezoneId: 'Asia/Shanghai', reducedMotion: 'reduce' } })
console.log('A daily word from a legacy library locates the displayed record when spellings coincide.')

for (const exact of [false, true]) await withBrowser(async (page, origin) => {
  const words = {}, groups = {}
  const spellings = exact ? ['ＣＡＮ’Ｔ', "can't"] : ['ＣＡＮ’Ｔ']
  for (const [index, text] of spellings.entries()) {
    const id = 'word' + index
    words[id] = { id, text, meanings: [], source: 'manual', addedAt: index, gloss: '旧释义', groupId: id }
    groups[id] = { id, manual: false, wordIds: [id], createdAt: index }
  }
  await page.addInitScript(() => {
    const key = 'lexicon-daily-' + new Date().toLocaleDateString('sv-SE')
    localStorage.setItem(key, JSON.stringify({
      wotd: { word: "can't", definition: 'cannot' },
      data: { text: "can't", gloss: '不能', meanings: [] },
    }))
  })
  page.setDefaultTimeout(6000)
  await openSeededLibrary(page, origin, { words, groups, stats: {} })
  const daily = page.locator('.daily')
  await daily.getByText('cannot', { exact: true }).waitFor()
  assert.equal(await daily.getByRole('button', { name: '加入词库' }).count(), 0)
  await daily.getByRole('button', { name: '在词库中查看' }).click()
  const highlighted = page.locator('[data-management-word][data-located]')
  assert.equal(await highlighted.getAttribute('data-management-word'), exact ? 'word1' : 'word0')
})
console.log('An external daily entry prefers exact spelling and locates legacy variants before offering an add.')

await withBrowser(async (page, origin) => {
  const provider = { id: 'custom-daily', label: '模拟词典', enabled: true, endpoint: 'https://example.invalid/{word}' }
  await page.addInitScript(() => {
    const key = 'lexicon-daily-' + new Date().toLocaleDateString('sv-SE')
    localStorage.setItem(key, JSON.stringify({
      wotd: { word: 'stout', definition: 'strong' },
      data: { text: 'baker', meanings: [], gloss: '面包师' },
    }))
    const native = window.fetch.bind(window)
    window.fetch = (input, init) => {
      const url = new URL(String(input), location.href)
      if (url.pathname === '/wordnet/s.json') {
        return new Promise(resolve => {
          window.finishShard = () => resolve(Response.json({ lookup: {}, senses: {} }))
        })
      }
      if (url.pathname === '/fwd' && url.searchParams.get('url') === 'https://example.invalid/stout') {
        return Promise.resolve(Response.json({ translation: '强壮的' }))
      }
      return native(input, init)
    }
  })
  page.setDefaultTimeout(6000)
  await openSeededLibrary(page, origin, { words: {}, groups: {}, stats: {}, settings: { dictProviders: [provider] } })
  const daily = page.locator('.daily')
  await daily.getByText('strong', { exact: true }).waitFor()
  const add = daily.getByRole('button', { name: '加入词库' })
  assert.equal(await add.count(), 0)
  await daily.getByRole('button', { name: '重新查义' }).click()
  // Hiding the card releases its pending batch. Late local evidence cannot commit it.
  await add.click()
  await page.waitForFunction(() => window.finishShard)
  await page.getByRole('button', { name: '设置与备份' }).click()
  await page.evaluate(async () => {
    window.finishShard()
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
  assert.deepEqual((await readMirror(page, { flush: true })).words, {})
  await page.getByRole('button', { name: '今日学习', exact: true }).click()
  const saved = await editAndWaitForMirror(page, () => add.click())
  assert.deepEqual(Object.values(saved.words).map(word => [word.text, word.gloss]), [['stout', '强壮的']])
  await daily.getByRole('button', { name: '在词库中查看' }).waitFor()
})
console.log('A mismatched cached gloss cannot add the wrong word. Retry keeps the article and saves its own definition.')

await withBrowser(async (page, origin) => {
  await page.addInitScript(() => {
    const key = 'lexicon-daily-' + new Date().toLocaleDateString('sv-SE')
    localStorage.setItem(key, JSON.stringify({
      wotd: { word: 'stout', definition: 'strong' },
      data: { text: 'stout', meanings: [], gloss: ' Stout ' },
    }))
  })
  page.setDefaultTimeout(6000)
  // Keep planning pending after the answer so the intermediate controls can be checked.
  const evidence = Promise.withResolvers()
  await page.route(origin + '/wordnet/s.json', async route => {
    await evidence.promise
    await route.fulfill({ json: { lookup: {}, senses: {} } })
  })
  await page.goto(origin)
  const daily = page.locator('.daily')
  await daily.getByRole('button', { name: '加入词库' }).click()
  const gloss = page.getByRole('textbox', { name: '中文释义', exact: true })
  await gloss.waitFor()
  assert.deepEqual((await readMirror(page, { flush: true })).words, {})
  await gloss.fill('强壮的')
  await gloss.press('Enter')
  const review = page.getByRole('dialog', { name: '补充中文释义' })
  await review.getByRole('status').filter({ hasText: '正在归组 1/1：stout' }).waitFor()
  assert.equal(await gloss.isDisabled(), true)
  assert.equal(await review.getByRole('button', { name: '继续录入' }).isDisabled(), true)
  assert.equal(await review.getByRole('button', { name: '取消本次录入' }).isEnabled(), true)
  assert.deepEqual((await readMirror(page, { flush: true })).words, {})
  const saved = await editAndWaitForMirror(page, () => evidence.resolve())
  assert.deepEqual(Object.values(saved.words).map(word => [word.text, word.gloss, word.source]),
    [['stout', '强壮的', 'manual']])
})
console.log('Manual daily gloss submission stays cancellable during planning and saves only on completion.')

for (const stage of ['article', 'lookup']) await withBrowser(async (page, origin) => {
  const provider = { id: 'custom-synthetic', label: '模拟词典', enabled: true, endpoint: 'https://example.invalid/{word}' }
  await page.addInitScript(step => {
    const native = window.fetch.bind(window)
    window.lookups = 0
    window.fetch = (input, init) => {
      const raw = new URL(String(input), location.href)
      const url = raw.pathname === '/fwd' ? new URL(raw.searchParams.get('url')) : raw
      const response = (phase, value) => {
        if (step !== phase) return Promise.resolve(Response.json(value))
        window.delayed = init.signal
        return new Promise(resolve => {
          window.finish = () => resolve(Response.json(value))
        })
      }
      if (url.hostname === 'wordoftheday.freeapi.me') return response('article', { word: 'adapt', definition: 'adjust' })
      if (url.hostname === 'example.invalid') {
        window.lookups++
        return response('lookup', { translation: '旧释义' })
      }
      return native(input, init)
    }
  }, stage)
  page.setDefaultTimeout(6000)
  await openSeededLibrary(page, origin, { words: {}, groups: {}, stats: {}, settings: { dictProviders: [provider] } })
  await page.waitForFunction(() => window.finish)
  const button = name => page.getByRole('button', { name, exact: true })
  await button('设置与备份').click()
  await button('移除').click()
  await button('移除').waitFor({ state: 'hidden' })
  await page.evaluate(() => window.finish())
  await button('今日学习').click()
  await button('重新查义').waitFor()
  const result = await page.evaluate(() => {
    const key = Object.keys(localStorage).find(key => key.startsWith('lexicon-daily-'))
    return { requests: window.lookups, cancelled: window.delayed.aborted, meaning: key && JSON.parse(localStorage.getItem(key)).data?.gloss }
  })
  if (stage === 'lookup') assert.ok(result.cancelled)
  assert.equal(result.requests, stage === 'article' ? 0 : 1)
  assert.equal(result.meaning, undefined)
  assert.equal(await button('加入词库').count(), 0)
})
console.log('Removing a provider stops both deferred and in-flight daily dictionary requests.')

await withBrowser(async (page, origin) => {
  await page.addInitScript(() => {
    window.workers = { opened: 0, closed: 0, mode: 'decode' }
    window.Worker = class {
      constructor() {
        if (window.workers.mode === 'constructor') throw new Error('Worker unavailable')
        window.workers.opened++
      }
      postMessage() {
        if (window.workers.mode === 'post') throw new DOMException('Invalid payload', 'DataCloneError')
        if (window.workers.mode === 'decode') {
          queueMicrotask(() => this.onmessageerror?.(new MessageEvent('messageerror')))
        }
        const responses = { partial: [], malformed: [null], valid: [['a']] }
        const data = responses[window.workers.mode]
        if (data) queueMicrotask(() => this.onmessage?.(new MessageEvent('message', { data })))
      }
      terminate() { window.workers.closed++ }
    }
  })
  page.setDefaultTimeout(5000)
  await openSeededLibrary(page, origin, {
    words: { a: { id: 'a', text: 'adapt', gloss: '适应', meanings: [], addedAt: 1, groupId: 'g', source: 'manual' } },
    groups: { g: { id: 'g', wordIds: ['a'], manual: false, createdAt: 1 } }, stats: {},
  })
  const settings = page.getByRole('button', { name: '设置与备份', exact: true })
  await settings.waitFor()
  // A failed snapshot worker must have restored the real fixture via the local decoder.
  assert.deepEqual(await page.evaluate(() => window.workers), { opened: 1, closed: 1, mode: 'decode' })
  for (const mode of ['constructor', 'post', 'decode', 'partial', 'malformed', 'pending']) {
    const opened = await page.evaluate(mode => {
      window.workers.mode = mode
      return window.workers.opened
    }, mode)
    await settings.click()
    if (mode === 'pending') {
      await page.waitForFunction(previous => window.workers.opened > previous, opened)
      // A pending preview cannot validate a partition. Changing only the threshold
      // should reuse the word count even while the reset dialog is closed.
      await page.evaluate(() => {
        window.wordScans = 0
        const keys = Object.keys
        Object.keys = table => {
          if (table?.a?.text === 'adapt' && Object.isFrozen(table)) window.wordScans++
          return keys(table)
        }
      })
      const slider = page.getByRole('slider', { name: '匹配阈值' })
      await slider.press('ArrowRight')
      assert.equal(await slider.getAttribute('aria-valuenow'), '0.71')
      assert.equal(await page.evaluate(() => window.wordScans), 0)
      await page.getByRole('button', { name: '清空全部数据' }).click()
      assert.match(await page.getByRole('alertdialog').innerText(), /将删除全部 1 个单词/)
      await page.getByRole('button', { name: '取消', exact: true }).click()
    } else {
      await page.getByText('分组预览未能完成。', { exact: true }).waitFor()
    }
    assert.ok(await page.getByRole('button', { name: '重新分组形近词' }).isDisabled())
    await page.getByRole('button', { name: '今日学习', exact: true }).click()
    await page.waitForFunction(() => window.workers.opened === window.workers.closed)
  }
  await page.evaluate(() => { window.workers.mode = 'valid' })
  await settings.click()
  await page.getByText('0 个多词组 · 0 词', { exact: true }).waitFor()
  assert.ok(await page.getByRole('button', { name: '重新分组形近词' }).isEnabled())
  await page.waitForFunction(() => window.workers.opened === window.workers.closed)
})
console.log('Cancelled and failed workers release resources. Only a complete partition enables regrouping.')

await withBrowser(async (page, origin) => {
  await page.clock.install({ time: new Date('2025-01-31T12:00:00+08:00') })
  await page.addInitScript(() => {
    localStorage.setItem('lexicon-daily-2025-01-31', JSON.stringify({
      wotd: { word: 'january', definition: 'first month', partOfSpeech: 'noun', example: 'In January.' },
      data: { text: 'january', gloss: '一月', meanings: [
        { pos: 'n.', zh: '一月', en: 'first, month' },
        { pos: 'n.', zh: '一月', en: 'month one' },
        { pos: 'empty', en: '   ' },
      ] },
    }))
    localStorage.setItem('lexicon-daily-2025-02-02', JSON.stringify({ wotd: { word: 'sunday' } }))
    const native = window.fetch.bind(window)
    window.fetch = (input, init) => {
      if (String(input).includes('wordoftheday.freeapi.me')) {
        window.articleSignal = init.signal
        return new Promise(resolve => {
          window.finishArticle = () => resolve(Response.json({ word: 'saturday' }))
        })
      }
      return native(input, init)
    }
  })
  page.setDefaultTimeout(6000)
  await openSeededLibrary(page, origin, {
    words: { a: { id: 'a', text: 'able', gloss: '能够', groupId: 'g', source: 'manual', addedAt: 1,
      meanings: [
        { pos: 'adj.', zh: '能，够。', en: 'able' },
        { pos: 'other', zh: '能 够', en: 'also able' },
        { pos: 'adj.', zh: '有才能的', en: 'skilful' },
        { pos: '', en: 'competent' },
      ] } },
    groups: { g: { id: 'g', wordIds: ['a'], manual: false, createdAt: 1 } }, stats: {},
  })
  const advance = async date => {
    await page.clock.setSystemTime(new Date(date + 'T12:00:00+08:00'))
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  }
  await page.getByText('january', { exact: true }).waitFor()
  const definitions = page.locator('.daily .definitions p')
  assert.deepEqual(await definitions.allTextContents(), ['nounfirst month', 'In January.', 'n.month one'])
  await advance('2025-02-01')
  await page.waitForFunction(() => window.finishArticle)
  assert.equal(await page.locator('.headword').textContent(), 'able')
  assert.deepEqual(await definitions.allTextContents(), ['adj.能够', 'adj.有才能的', 'competent'])
  await advance('2025-02-02')
  await page.getByText('sunday', { exact: true }).waitFor()
  assert.equal(await definitions.count(), 0)
  await page.evaluate(() => window.finishArticle())
  assert.equal(await page.evaluate(() => window.articleSignal.aborted), true)
  assert.equal(await page.evaluate(() => localStorage.getItem('lexicon-daily-2025-02-01')), null)
  assert.equal(await page.locator('.headword').textContent(), 'sunday')
}, { pageOptions: { timezoneId: 'Asia/Shanghai', reducedMotion: 'reduce' } })
console.log('A delayed daily request shows the current local fallback and never replaces a later day.')

async function openAfterReadFailure(page, origin, mirror) {
  await page.addInitScript(() => {
    window.writes = []
    window.lexicon = {
      setTheme: async () => {},
      loadSnapshot: async () => {
        if (!sessionStorage.getItem('allow-read')) throw Error('Synthetic read failure')
        return null
      },
      saveSnapshot: async raw => { window.writes.push(JSON.parse(raw)) },
      hasBeforeImport: async () => false,
    }
  })
  page.setDefaultTimeout(5000)
  if (mirror === undefined) await page.goto(origin)
  else await openSeededLibrary(page, origin, mirror)
  await page.getByRole('heading', { name:'词库已进入只读模式' }).waitFor()
  assert.equal(await page.getByRole('navigation').count(), 0)
  assert.equal(await page.getByRole('button', {name:/保留原件并/}).count(), 0)
}

await withBrowser(async (page, origin) => {
  await openAfterReadFailure(page, origin)
  assert.deepEqual(await page.evaluate(() => {
    window.dispatchEvent(new Event('pagehide'))
    sessionStorage.setItem('allow-read', '1')
    return [localStorage.getItem('lexicon-state-v1'), window.writes.length]
  }), [null, 0])
  await page.getByRole('button', { name:'重新读取' }).click()
  await page.getByRole('button', { name:'设置与备份' }).click()
  const toggle = page.getByRole('switch', { name:'自动分组建议开关' })
  const initial = await toggle.isChecked()
  await toggle.click()
  await page.waitForFunction(value => window.writes.at(-1)?.learning.enabled === value, !initial)
})
console.log('A failed read offers no writable workspace. Retry after access returns allows normal saving.')

await withBrowser(async (page, origin) => {
  const mirror = JSON.stringify({
    words: { bank: { id: 'bank', text: 'bank', groupId: 'g', gloss: '银行', source: 'manual', meanings: [], addedAt: 42 } },
    groups: { g: { id: 'g', wordIds: ['bank'], manual: false, createdAt: 1 } },
    settings: { synonymMode: 'verified', synonymApiKey: 'synthetic' }, snapshotAt: 10,
  })
  await openAfterReadFailure(page, origin, mirror)
  const search = page.getByRole('textbox', {name:'搜索只读词库'})
  await search.fill('missing')
  await page.getByText('没有匹配的词条').waitFor()
  await search.fill('银')
  await page.getByText('bank', {exact:true}).waitFor()
  assert.equal(await page.getByRole('button', { name:'编辑 bank' }).count(), 0)
  const exported = JSON.parse(await downloadJson(page, '导出普通备份', /^lexicon-backup-/))
  assert.equal(exported.words.bank.gloss, '银行')
  assert.equal(exported.settings.synonymApiKey, undefined)
  await page.getByRole('button', {name:'另存浏览器原件'}).click()
  await page.getByText(/明文密钥/).waitFor()
  assert.equal(await downloadJson(page, '确认另存原件', /^lexicon-private-original/), mirror)
  assert.deepEqual(await page.evaluate(raw => {
    window.dispatchEvent(new Event('beforeunload'))
    window.dispatchEvent(new Event('pagehide'))
    return [window.writes.length, localStorage.getItem('lexicon-state-v1') === raw]
  }, mirror), [0, true])
})
console.log('Read-only search, portable export, private raw export and both exit events preserve the failed-read copies.')

await withBrowser(async (page, origin) => {
  const broken = '{corrupt'
  await openSeededLibrary(page, origin, broken)
  const button = name => page.getByRole('button', { name, exact:true })
  const confirm = async () => {
    await button('保留原件并打开空词库').click()
    await button('确认保留并继续').click()
  }
  await button('保留原件并打开空词库').click()
  await button('取消').click()
  await page.evaluate(() => {
    const set = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === 'lexicon-unreadable-original') {
        Storage.prototype.setItem = set
        throw Error('Synthetic quota failure')
      }
      return set.call(this, key, value)
    }
  })
  await confirm()
  await page.getByRole('alert').filter({hasText:/未能完整保存/}).waitFor()
  assert.equal(await page.getByRole('navigation').count(), 0)
  assert.equal(await page.evaluate(() => localStorage.getItem('lexicon-state-v1')), broken)
  await confirm()
  await page.getByRole('navigation').waitFor()
  const { state } = await waitForSnapshot(page, 'mirror', s => s.snapshotAt > 0, { damagedOriginal: broken })
  assert.deepEqual(state.words, {})
  assert.equal(await page.evaluate(() => localStorage.getItem('lexicon-unreadable-original')), broken)
  await page.reload()
  await page.getByRole('navigation').waitFor()
})
console.log('Cancellation and quota failure cannot unlock editing. Verified preservation permits an explicit new library.')

await withBrowser(async (page, origin) => {
  const start = new Date('2025-04-25T09:00:00Z')
  await page.clock.install({ time: start })
  await page.goto(origin)
  await page.getByRole('button', { name: '设置与备份', exact: true }).click()
  const toggle = page.getByRole('switch', { name: '自动分组建议开关' })
  await toggle.waitFor()
  const { state: before } = await waitForSnapshot(page, 'mirror', s => s.snapshotAt > 0)
  await page.clock.pauseAt(new Date(start.getTime() + 60000))
  await checkMirrorUnchanged(page, before)
  await toggle.click()
  assert.deepEqual(await readMirror(page), before)
  await assert.rejects(checkMirrorUnchanged(page, before), { code: 'ERR_ASSERTION' })
  const after = await readMirror(page)
  assert.equal(after.learning.enabled, !before.learning.enabled)
  assert.ok(after.snapshotAt > before.snapshotAt)
  assert.equal(after.snapshotRevision, before.snapshotRevision + 1)
  await checkMirrorUnchanged(page, after)
  await toggle.click()
  // Force one more save between the matched revision and its transfer back to the test.
  const racingPage = {
    evaluate: page.evaluate.bind(page),
    async waitForFunction(...args) {
      const matched = await page.waitForFunction(...args)
      await toggle.click()
      await page.clock.fastForward(1000)
      return matched
    },
  }
  const result = await editAndWaitForMirror(racingPage, async () => {
    const baseline = await readMirror(page)
    assert.equal(baseline.learning.enabled, before.learning.enabled, 'the earlier toggle must have settled')
    assert.ok(baseline.snapshotAt > after.snapshotAt)
    await toggle.click()
    await page.clock.fastForward(1000)
  })
  assert.equal(result.learning.enabled, after.learning.enabled)
  const latest = await readMirror(page)
  assert.equal(latest.learning.enabled, before.learning.enabled)
  assert.ok(latest.snapshotAt > result.snapshotAt)
})
console.log('Exit flush exposes queued edits. The matching save survives both earlier and later writes.')

await withBrowser(async (page, origin) => {
  await page.clock.setFixedTime(new Date('2025-05-10T11:00:00Z'))
  await page.addInitScript(() => {
    const write = Storage.prototype.setItem
    window.saves = []
    Storage.prototype.setItem = function(key, value) {
      if (key === 'lexicon-state-v1') {
        const state = JSON.parse(value)
        window.saves.push([state.learning.enabled, state.snapshotAt])
        if (window.saves.length === 2) throw new DOMException('Transient quota', 'QuotaExceededError')
      }
      return write.call(this, key, value)
    }
  })
  page.setDefaultTimeout(5000)
  await page.goto(origin)
  await page.getByRole('button', { name: '设置与备份', exact: true }).click()
  const toggle = page.getByRole('switch', { name: '自动分组建议开关' })
  await page.waitForFunction(() => window.saves.length === 1)
  const initial = await toggle.isChecked()
  await toggle.click()
  await page.getByText('词库未能保存，请立即导出备份', { exact: true }).waitFor()
  const { saves, raw } = await page.evaluate(() => {
    window.dispatchEvent(new Event('pagehide'))
    window.dispatchEvent(new Event('beforeunload'))
    return { saves: window.saves, raw: localStorage.getItem('lexicon-state-v1') }
  })
  assert.equal(JSON.parse(raw).learning.enabled, !initial)
  const firstAt = saves[0][1]
  assert.deepEqual(saves, [[initial, firstAt], [!initial, firstAt + 1], [!initial, firstAt + 2]])
})
console.log('A transient browser write failure retries on page exit, once, with a monotonic timestamp.')

await withBrowser(async (page, origin) => {
  // The newest supported timestamp can already be present in a recovered copy.
  const mirror = { words: {}, groups: {}, stats: {}, snapshotAt: Number.MAX_SAFE_INTEGER }
  await page.addInitScript(stale => {
    window.lexicon = {
      setTheme: async () => {}, hasBeforeImport: async () => false,
      loadSnapshot: async () => stale,
      saveSnapshot: async () => { throw Error('Synthetic failed disk write') },
    }
  }, JSON.stringify(mirror))
  page.setDefaultTimeout(5000)
  await openSeededLibrary(page, origin, mirror)
  const settings = page.getByRole('button', { name: '设置与备份', exact: true })
  const toggle = page.getByRole('switch', { name: '自动分组建议开关' })
  await settings.click()
  assert.equal(await toggle.isChecked(), true)
  const saved = await editAndWaitForMirror(page, () => toggle.click())
  assert.equal(saved.learning.enabled, false)
  assert.equal(saved.snapshotAt, mirror.snapshotAt)
  assert.ok(saved.snapshotRevision > 0)
  await page.reload()
  await settings.click()
  assert.equal(await toggle.isChecked(), false)
})
console.log('At the largest readable timestamp a failed disk write cannot outrank an edited mirror.')

await withBrowser(async (page, origin) => {
  await page.addInitScript(() => {
    window.saves = []
    window.lexicon = {
      setTheme: async () => {},
      hasBeforeImport: async () => false,
      loadSnapshot: async () => null,
      saveSnapshot: async raw => {
        window.saves.push(JSON.parse(raw).learning.enabled)
        if (window.saves.length === 1) return new Promise((_, reject) => {
          window.failPrevious = () => reject(Error('Stale failure'))
        })
      },
    }
  })
  page.setDefaultTimeout(5000)
  await page.goto(origin)
  await page.waitForFunction(() => window.failPrevious)
  await page.getByRole('button', { name: '设置与备份', exact: true }).click()
  await page.getByRole('switch', { name: '自动分组建议开关' }).click()
  await page.waitForFunction(() => window.saves.length === 2)
  await page.evaluate(async () => {
    window.failPrevious()
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    window.dispatchEvent(new Event('pagehide'))
  })
  assert.equal(await page.getByText('自动备份失败，请手动导出词库', { exact: true }).count(), 0)
  assert.equal(await page.evaluate(() => window.saves.length), 2)
})
console.log('A late failure cannot report a newer completed save as lost or trigger a duplicate write.')

await withBrowser(async (page, origin) => {
  await page.addInitScript(() => {
    let attempt = 0
    window.lexicon = {
      setTheme: async () => {}, loadSnapshot: async () => null, saveSnapshot: async () => {},
      hasBeforeImport: async () => true,
      loadBeforeImport: async () => {
        if (++attempt === 1) throw Error('Synthetic read failure')
        return attempt === 2 ? '{invalid' : null
      },
    }
  })
  page.setDefaultTimeout(5000)
  await page.goto(origin)
  const button = name => page.getByRole('button', { name, exact: true })
  await button('设置与备份').click()
  const restore = button('恢复导入前副本')
  for (const message of [
    '无法读取导入前副本，当前词库未更改',
    '副本校验失败，当前词库未更改',
    '未找到导入前副本，当前词库未更改',
  ]) {
    await restore.click()
    await button('确认恢复').click()
    await page.getByText(message, { exact: true }).waitFor()
  }
  assert.equal(await restore.isDisabled(), true)
})
console.log('Recovery distinguishes inaccessible, malformed and missing copies and allows a read retry.')

await withBrowser(async (page, origin) => {
  const copy = (gloss, token) => JSON.stringify({
    words: { w: { id:'w', text:'green', gloss, meanings:[], source:'manual', groupId:'g', addedAt:1 } },
    groups: { g: { id:'g', wordIds:['w'], manual:false, createdAt:1 } },
    settings: { synonymApiKey:token },
  })
  const mirror = copy('绿色的', 'private-mirror')
  const disk = copy('青翠的', 'private-disk')
  await page.addInitScript(({ mirror, disk }) => {
    localStorage.setItem('lexicon-before-import', mirror)
    window.lexicon = {
      setTheme: async () => {}, loadSnapshot: async () => null, saveSnapshot: async () => {},
      hasBeforeImport: async () => true, loadBeforeImport: async () => disk,
      saveBeforeImport: async value => { window.staged = value },
    }
  }, { mirror, disk })
  await page.goto(origin)
  const button = name => page.getByRole('button', { name, exact:true })
  await button('设置与备份').click()
  const modal = page.getByRole('alertdialog', { name:'选择要恢复的副本' })
  const before = await waitForSnapshot(page, 'mirror', state => !state.words.w)
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height:width === 320 ? 655 : 900 })
    await button('恢复导入前副本').click()
    await button('确认恢复').click()
    await modal.getByText('green · 青翠的', { exact:true }).waitFor()
    await modal.getByText('green · 绿色的', { exact:true }).waitFor()
    assert.doesNotMatch(await modal.innerText(), /private-/)
    assert.ok(await modal.evaluate(el => el.scrollWidth <= el.clientWidth))
    if (width === 1440) break
    if (width === 390) {
      const exported = await downloadJson(page, '导出浏览器副本', /^lexicon-backup-/)
      assert.equal(JSON.parse(exported).words.w.gloss, '绿色的')
      assert.doesNotMatch(exported, /private-mirror/)
    }
    await modal.getByRole('button', { name:'取消', exact:true }).click()
    await modal.waitFor({state:'detached'})
    assert.equal(await page.evaluate(() => window.staged), undefined)
    assert.equal(await page.evaluate(() => localStorage.getItem('lexicon-before-import')), mirror)
    await checkMirrorUnchanged(page, before.state)
  }
  const chosen = await editAndWaitForMirror(page, () => button('恢复桌面副本').click())
  assert.equal(chosen.words.w.gloss, '青翠的')
  assert.equal(chosen.settings.synonymApiKey, 'private-disk')
  assert.deepEqual(await page.evaluate(() => JSON.parse(window.staged).words), {})
})
console.log('Divergent valid recovery copies remain untouched until a selection. Only the chosen services are restored.')
