const { desktopFixture } = require('./desktopFixture.cjs')
const {
  frontNotice,
  checkMirrorUnchanged, editAndWaitForMirror, importAndWaitForMirror, readMirror, readRawMirror, skipGuide, waitForSnapshot,
} = require('./pageFixture.cjs')
const { report, run, launchDesktop, closeDesktop, profile } = desktopFixture('backup')
const path = require('node:path'), fs = require('node:fs/promises'), assert = require('node:assert/strict')

const legacy = { words: { old: { id: 'old', text: 'accept', gloss: '接受', phonetic: '/əkˈsept/', meanings: [{ pos: 'v.', en: 'to receive willingly', zh: '接受' }], source: 'manual', groupId: 'g', addedAt: 1 } }, groups: { g: { id: 'g', wordIds: ['old'], manual: false, createdAt: 1 } }, stats: { old: { correct: 4, wrong: 2, level: 2 } } }

async function previewWithoutEdits(page) {
  await page.getByRole('heading', { name:'词库已进入只读模式' }).waitFor()
  assert.equal(await page.getByRole('navigation').count(), 0)
  await page.getByRole('textbox', { name:'搜索只读词库' }).fill('accept')
  await page.getByText('accept', {exact:true}).waitFor()
  assert.equal(await page.getByRole('button', { name:'编辑 accept' }).count(), 0)
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
}

let app, page
run(async () => {
  ;({ app, page } = await launchDesktop())
  await page.locator('nav[aria-label=主导航]').waitFor()
  await skipGuide(page)
  await page.getByRole('navigation').getByRole('button',{name:'设置与备份',exact:true}).click()
  assert.equal(await page.getByRole('button',{name:'从旧版浏览器迁移',exact:true}).count(),0)
  assert.equal(await page.evaluate(()=>typeof window.lexicon.migrateLegacy),'undefined')
  const migrated = await importAndWaitForMirror(page, 'v1-backup.json', legacy)
  await frontNotice(page).getByText('备份已导入', { exact: true }).waitFor()
  assert.deepEqual(migrated.words,legacy.words);assert.deepEqual(migrated.stats,legacy.stats)
  assert.deepEqual(migrated.synonymSets,{})
  report.checks.push('JSON v1 import keeps IDs/history; removed browser migration is unavailable')
  await page.locator('input[type=file]').setInputFiles({name:'invalid.json',mimeType:'application/json',buffer:Buffer.from('{"words":{},"groups":[],"stats":{}}')})
  await page.getByRole('alertdialog').getByRole('button',{name:'确认导入',exact:true}).click()
  await page.getByText('导入失败：文件格式不正确',{exact:true}).waitFor()
  await checkMirrorUnchanged(page, migrated)
  report.checks.push('Malformed import leaves existing library intact')
  // Force a worker cycle via mocked dictionary lookup at the 50th shape-word add.
  const next={...structuredClone(migrated),learning:{enabled:true,addCount:49,traces:[]}}
  for(let i=0;i<12;i++){let id='w'+i,gid='g'+Math.floor(i/3);next.words[id]={id,text:'testing'+String.fromCharCode(97+i),gloss:'测试'+i,meanings:[],source:'manual',groupId:gid,addedAt:100+i};if(!next.groups[gid])next.groups[gid]={id:gid,wordIds:[],manual:false,createdAt:1};next.groups[gid].wordIds.push(id)}
  await page.locator('input[type=file]').setInputFiles({name:'worker-fixture.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(next))})
  await page.getByRole('alertdialog').getByRole('button',{name:'取消',exact:true}).click()
  await checkMirrorUnchanged(page, migrated)
  report.checks.push('Cancel import leaves library intact')
  await importAndWaitForMirror(page, 'worker-fixture.json', next)
  await frontNotice(page).getByText('备份已导入', { exact: true }).waitFor()
  await page.evaluate(() => {
    const local = window.fetch.bind(window)
    window.fetch = async (input, options) => {
      const url = new URL(String(input), location.href)
      if (!url.pathname.startsWith('/youdao/')) return local(input, options)
      return Response.json({
        input: url.searchParams.get('q'),
        ec: { word: { trs: [{ pos: 'n.', tran: '黄油' }] } },
      })
    }
  })
  await page.getByRole('navigation').getByRole('button',{name:'录入与管理词汇',exact:true}).click()
  await page.getByRole('textbox',{name:'录入英文单词'}).fill('butter')
  await page.locator('section:not([hidden])').getByRole('button',{name:'查询并加入',exact:true}).click()
  const { state: learned } = await waitForSnapshot(page, 'mirror',
    s => s.learning.addCount === 50 && s.learning.traces.length === 1,
    { timeout: 15_000, expected: 'the 50th-add suggestion' },
  )
  assert.ok(learned.learning.traces[0].wordCount>0)
  report.checks.push('Desktop custom protocol loads background threshold worker and records 50th-add suggestion')
  await page.getByRole('navigation').getByRole('button',{name:'设置与备份',exact:true}).click()
  await page.getByRole('button',{name:'恢复导入前副本',exact:true}).click()
  const restored = await editAndWaitForMirror(page, () =>
    page.getByRole('alertdialog').getByRole('button', { name: '确认恢复', exact: true }).click(),
  )
  await frontNotice(page).getByText('词库已恢复', { exact: true }).waitFor()
  assert.deepEqual(restored.words, legacy.words)
  assert.deepEqual(restored.stats, legacy.stats)
  report.checks.push('Restore import snapshot replaces library only after confirmation')

  const head = path.join(profile, 'backups', 'before-import-latest.json')
  const previousDisk = await fs.readFile(head, 'utf8')
  const previousMirror = await page.evaluate(() => localStorage.getItem('lexicon-before-import'))
  // Pause the actual promotion in this disposable Electron process, then edit the library.
  await app.evaluate((_, head) => {
    const disk = process.getBuiltinModule('node:fs/promises')
    const original = disk.rename
    let paused, release
    const pending = new Promise(resolve => { paused = resolve })
    const proceed = new Promise(resolve => { release = resolve })
    disk.rename = async (staged, target) => {
      if (target === head) {
        paused()
        await proceed
      }
      return original(staged, target)
    }
    globalThis.recoveryProbe = { pending, finish() { disk.rename = original; release() } }
  }, head)
  const learning = page.getByRole('switch', { name: '自动分组建议开关' })
  const originalSetting = await learning.isChecked()
  try {
    await page.getByRole('button', { name: '恢复导入前副本', exact: true }).click()
    await page.getByRole('button', { name: '确认恢复', exact: true }).click()
    await app.evaluate(async () => {
      let timer
      try {
        await Promise.race([globalThis.recoveryProbe.pending, new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('Recovery write did not reach promotion')), 5000)
        })])
      } finally { clearTimeout(timer) }
    })
    await learning.click()
  } finally {
    await app.evaluate(() => { globalThis.recoveryProbe.finish(); delete globalThis.recoveryProbe })
  }
  await page.getByText('备份期间词库发生变化，请重新恢复', { exact: true }).waitFor({ timeout: 5000 })
  assert.equal(await learning.isChecked(), !originalSetting)
  assert.equal(await fs.readFile(head, 'utf8'), previousDisk)
  assert.equal(await page.evaluate(() => localStorage.getItem('lexicon-before-import')), previousMirror)
  report.checks.push('An edit during disk promotion keeps the edit and both previous recovery copies')

  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('snapshot:before-import')
    ipcMain.handle('snapshot:before-import', () => { throw Error('Injected backup write failure') })
  })
  await page.evaluate(() => {
    const setItem = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === 'lexicon-before-import') throw new DOMException('Injected storage limit', 'QuotaExceededError')
      return setItem.call(this, key, value)
    }
  })
  await page.locator('input[type=file]').setInputFiles({
    name: 'valid-backup-with-unavailable-recovery.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ words: {}, groups: {}, stats: {} })),
  })
  await page.getByRole('alertdialog').getByRole('button', { name: '确认导入', exact: true }).click()
  await page.getByText('无法保存恢复副本，词库未更改', { exact: true }).waitFor()
  assert.deepEqual((await readMirror(page)).words, legacy.words)
  report.checks.push('Valid import reports a recovery write failure and keeps the original library')
  // The file exists but this one startup cannot inspect it. Do not replace it with the mirror.
  const latest = path.join(profile, 'backups', 'latest.json')
  const { state: newer, raw: mirror } = await waitForSnapshot(page, 'mirror', s => s.learning.enabled === !originalSetting)
  await waitForSnapshot(page, 'disk', (_, raw) => raw === mirror)
  newer.snapshotAt -= 1000
  newer.snapshotRevision++
  newer.words.old.gloss = '较新的磁盘副本'
  const protectedDisk = JSON.stringify(newer)
  await fs.writeFile(latest, protectedDisk, 'utf8')
  await app.evaluate((_, latest) => {
    const disk = process.getBuiltinModule('node:fs/promises')
    const original = disk.readFile
    disk.readFile = async (file, ...options) => {
      if (file !== latest) return original(file, ...options)
      disk.readFile = original
      throw Object.assign(Error('Injected snapshot read failure'), { code: 'EACCES' })
    }
  }, latest)
  await page.reload()
  await page.getByText(/未能读取桌面备份/).waitFor()
  await previewWithoutEdits(page)
  assert.equal(await readRawMirror(page), mirror)
  assert.equal(await fs.readFile(latest, 'utf8'), protectedDisk)
  await closeDesktop()
  ;({ page } = await launchDesktop())
  await page.locator('nav[aria-label=主导航]').waitFor()
  const { state: local, raw: disk } = await waitForSnapshot(page, 'mirror', s => s.words.old.gloss === '较新的磁盘副本')
  report.checks.push('A locked desktop snapshot survives read-only inspection and wins on restart')

  // Reverse the fault. A newer browser copy must also survive an inaccessible first read.
  await waitForSnapshot(page, 'disk', (_, raw) => raw === disk)
  local.snapshotAt -= 1000
  local.snapshotRevision++
  local.words.old.gloss = '较新的浏览器副本'
  const protectedMirror = JSON.stringify(local)
  await page.evaluate(raw => {
    localStorage.setItem('lexicon-state-v1', raw)
    sessionStorage.setItem('fail-first-mirror-read', '1')
  }, protectedMirror)
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('fail-first-mirror-read')) return
    sessionStorage.removeItem('fail-first-mirror-read')
    const read = Storage.prototype.getItem
    Storage.prototype.getItem = function (key) {
      if (key !== 'lexicon-state-v1') return read.call(this, key)
      Storage.prototype.getItem = read
      throw new DOMException('Injected mirror read failure', 'SecurityError')
    }
  })
  await page.reload()
  await page.getByText(/未能读取浏览器副本/).waitFor()
  await previewWithoutEdits(page)
  assert.equal(await readRawMirror(page), protectedMirror)
  assert.equal(await fs.readFile(latest, 'utf8'), disk)
  await closeDesktop()
  ;({ page } = await launchDesktop())
  await page.locator('nav[aria-label=主导航]').waitFor()
  await waitForSnapshot(page, 'disk', state => state.words.old.gloss === '较新的浏览器副本')
  report.checks.push('A blocked browser mirror survives read-only inspection and wins on restart')


  const {raw: complete} = await waitForSnapshot(page, 'disk', s => s.words.old.gloss === '较新的浏览器副本')
  await waitForSnapshot(page, 'mirror', (_, raw) => raw === complete)
  const damaged = Buffer.from([0, 255, 14, 10])
  await fs.writeFile(latest, damaged)
  await page.reload()
  await page.getByText(/桌面备份未通过校验/).waitFor()
  await previewWithoutEdits(page)
  assert.deepEqual(await fs.readFile(latest), damaged)
  await page.getByRole('button', {name:'保留原件并继续编辑'}).click()
  await page.getByRole('button', {name:'确认保留并继续'}).click()
  await page.getByRole('navigation').waitFor()
  const { raw: rewritten } = await waitForSnapshot(page, 'disk', s => s.words.old.gloss === '较新的浏览器副本',
    { damagedOriginal: damaged.toString('utf8') })
  assert.equal(await readRawMirror(page), rewritten)
  const backups = path.dirname(latest)
  const saved = await fs.readdir(backups)
  const stored = suffix => path.join(backups, saved.find(name => name.startsWith('protected-') && name.endsWith(suffix)))
  assert.deepEqual(await fs.readFile(stored('-desktop.json')), damaged)
  assert.equal(await fs.readFile(stored('-browser.json'), 'utf8'), complete)
  report.checks.push('Explicit continuation verifies the exact browser text and binary disk originals before saving')

  // Exit after desktop promotion, before the renderer updates the recovery mirror.
  const marker = path.join(profile, 'backups', 'before-import-pending.json')
  const currentHead = await fs.readFile(head, 'utf8')
  assert.equal(await page.evaluate(() => localStorage.getItem('lexicon-before-import')), currentHead)
  const unfinished = JSON.stringify({ words: {}, groups: {}, settings: { threshold: .82 } })
  await page.evaluate(raw => window.lexicon.saveBeforeImport(raw), unfinished)
  assert.equal(await fs.readFile(head, 'utf8'), unfinished)
  await fs.access(marker)
  await closeDesktop()
  ;({ app, page } = await launchDesktop())
  await page.getByText('上次导入未完成，已恢复原来的导入前副本。', { exact: true }).waitFor()
  assert.equal(await fs.readFile(head, 'utf8'), currentHead)
  await assert.rejects(fs.access(marker), { code: 'ENOENT' })
  await waitForSnapshot(page, 'disk', state => state.words.old.gloss === '较新的浏览器副本')
  report.checks.push('A restart before the renderer confirms an import restores the previous recovery head only')

  await app.evaluate(({ dialog }) => {
    const answers = [2, 0]
    dialog.showMessageBox = async (_win, { message, buttons, cancelId }) => {
      if (!message.includes('导入中断') || buttons[cancelId] !== '稍后决定') throw Error('Unexpected decision')
      return { response: answers.shift() }
    }
  })
  await page.evaluate(async raw => {
    await window.lexicon.saveBeforeImport(raw)
    localStorage.removeItem('lexicon-before-import')
  }, unfinished)
  await page.reload()
  await page.getByText(/导入和恢复已暂停/).waitFor()
  await fs.access(marker)
  assert.equal(await page.evaluate(raw => window.lexicon.saveBeforeImport(raw), currentHead), false)
  await page.reload()
  await page.getByText('上次导入曾中断，已保留新的导入前副本。', { exact:true }).waitFor()
  await assert.rejects(fs.access(marker), { code: 'ENOENT' })
  assert.equal(await fs.readFile(head, 'utf8'), unfinished)
  const preserved = (await fs.readdir(path.dirname(head))).find(name => name.startsWith('before-import-preserved-'))
  assert.equal(await fs.readFile(path.join(path.dirname(head), preserved), 'utf8'), currentHead)
  report.checks.push('An inconclusive interruption can be deferred and revisited without losing either copy')

  const current = await readMirror(page, { flush: true })
  const {raw: a} = await waitForSnapshot(page, 'disk', s => s.snapshotRevision === current.snapshotRevision)
  assert.equal(await readRawMirror(page), a)
  const same = structuredClone(current)
  same.snapshotAt += 60000
  same.words.old.gloss = '时间更晚但版本相同'
  const b = JSON.stringify(same)
  await fs.writeFile(latest, b)
  await page.reload()
  const button = name => page.getByRole('button', { name, exact:true })
  await page.getByText(/两份词库的保存版本相同/).waitFor()
  assert.equal(await button('保留原件并继续编辑').count(), 0)
  await button('查看浏览器副本').click()
  await page.getByRole('listitem').getByText(current.words.old.gloss, {exact:true}).waitFor()
  await button('查看桌面副本').click()
  await page.getByRole('listitem').getByText(same.words.old.gloss, {exact:true}).waitFor()
  await button('保留原件并继续编辑').click()
  await page.getByRole('alertdialog', {name:'使用桌面副本？'}).waitFor()
  await button('取消').click()
  assert.equal(await readRawMirror(page, {flush:true}), a)
  assert.equal(await fs.readFile(latest, 'utf8'), b)
  await button('保留原件并继续编辑').click()
  await button('确认保留并继续').click()
  await page.getByRole('navigation').waitFor()
  const { state: result, raw: resolved } = await waitForSnapshot(page, 'disk', s => s.snapshotRevision > same.snapshotRevision)
  assert.ok(result.snapshotAt > same.snapshotAt)
  assert.equal(result.words.old.gloss, same.words.old.gloss)
  assert.equal(await readRawMirror(page), resolved)
  const originals = (await fs.readdir(backups)).filter(name => name.startsWith('protected-') && !saved.includes(name))
  assert.equal(originals.length, 2)
  for (const name of originals) assert.equal(await fs.readFile(path.join(backups, name), 'utf8'), name.endsWith('-desktop.json') ? b : a)
  await closeDesktop()
  ;({ page } = await launchDesktop())
  await page.getByRole('navigation').waitFor()
  await waitForSnapshot(page, 'disk', state => state.snapshotRevision > result.snapshotRevision && state.words.old.gloss === same.words.old.gloss)
  report.checks.push('A time difference never settles a same-revision conflict. Both originals survive selection and restart')
})
