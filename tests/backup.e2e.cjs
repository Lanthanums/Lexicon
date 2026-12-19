const { desktopFixture } = require('./desktopFixture.cjs')
const { out, skipGuide } = require('./pageFixture.cjs')
const { launchDesktop, profile } = desktopFixture('backup')
const path = require('node:path'), fs = require('node:fs/promises'), assert = require('node:assert/strict')

const legacy = { words: { old: { id: 'old', text: 'accept', gloss: '接受', phonetic: '/əkˈsept/', meanings: [{ pos: 'v.', en: 'to receive willingly', zh: '接受' }], source: 'manual', groupId: 'g', addedAt: 1 } }, groups: { g: { id: 'g', wordIds: ['old'], manual: false, createdAt: 1 } }, stats: { old: { correct: 4, wrong: 2, level: 2 } } }
const report = { checks: [], errors: [] }
let app
;(async()=>{
  app = await launchDesktop()
  const page = await app.firstWindow()
  page.on('pageerror',e=>report.errors.push(e.message))
  await page.locator('nav[aria-label=主导航]').waitFor()
  await skipGuide(page)
  await page.getByRole('navigation').getByRole('button',{name:'设置与备份',exact:true}).click()
  assert.equal(await page.getByRole('button',{name:'从旧版浏览器迁移',exact:true}).count(),0)
  assert.equal(await page.evaluate(()=>typeof window.lexicon.migrateLegacy),'undefined')
  await page.locator('input[type=file]').setInputFiles({name:'v1-backup.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(legacy))})
  await page.getByRole('alertdialog').getByRole('button',{name:'确认导入',exact:true}).click()
  await page.getByText('备份已导入',{exact:true}).last().waitFor()
  await page.waitForTimeout(300)
  let migrated = await page.evaluate(()=>JSON.parse(localStorage.getItem('lexicon-state-v1')))
  assert.deepEqual(migrated.words,legacy.words);assert.deepEqual(migrated.stats,legacy.stats)
  assert.deepEqual(migrated.synonymSets,{})
  report.checks.push('JSON v1 import keeps IDs/history; removed browser migration is unavailable')
  await page.locator('input[type=file]').setInputFiles({name:'invalid.json',mimeType:'application/json',buffer:Buffer.from('{"words":{},"groups":[],"stats":{}}')})
  await page.getByRole('alertdialog').getByRole('button',{name:'确认导入',exact:true}).click()
  await page.getByText('导入失败：文件格式不正确',{exact:true}).waitFor()
  // First file may be waiting for the intentional replacement confirmation.
  await page.waitForTimeout(200)
  await page.evaluate(()=>true)
  let after = await page.evaluate(()=>JSON.parse(localStorage.getItem('lexicon-state-v1')))
  assert.deepEqual(after.words,legacy.words)
  report.checks.push('Malformed import leaves existing library intact')
  // Force a worker cycle via mocked dictionary lookup at the 50th shape-word add.
  const next={...migrated,learning:{enabled:true,addCount:49,traces:[]}}
  for(let i=0;i<12;i++){let id='w'+i,gid='g'+Math.floor(i/3);next.words[id]={id,text:'testing'+String.fromCharCode(97+i),gloss:'测试'+i,meanings:[],source:'manual',groupId:gid,addedAt:100+i};if(!next.groups[gid])next.groups[gid]={id:gid,wordIds:[],manual:false,createdAt:1};next.groups[gid].wordIds.push(id)}
  await page.locator('input[type=file]').setInputFiles({name:'worker-fixture.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(next))})
  await page.getByRole('alertdialog').getByRole('button',{name:'取消',exact:true}).click()
  assert.deepEqual((await page.evaluate(()=>JSON.parse(localStorage.getItem('lexicon-state-v1')))).words,legacy.words)
  report.checks.push('Cancel import leaves library intact')
  await page.locator('input[type=file]').setInputFiles({name:'worker-fixture.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(next))})
  await page.getByRole('alertdialog').getByRole('button',{name:'确认导入',exact:true}).click()
  await page.getByText('备份已导入',{exact:true}).last().waitFor()
  await page.waitForTimeout(250)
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
  await page.waitForFunction(()=>{const s=JSON.parse(localStorage.getItem('lexicon-state-v1'));return s.learning.addCount===50&&s.learning.traces.length===1},null,{timeout:15000})
  const learned = await page.evaluate(()=>JSON.parse(localStorage.getItem('lexicon-state-v1')))
  assert.ok(learned.learning.traces[0].wordCount>0)
  report.checks.push('Desktop custom protocol loads background threshold worker and records 50th-add suggestion')
  await page.getByRole('navigation').getByRole('button',{name:'设置与备份',exact:true}).click()
  await page.getByRole('button',{name:'恢复导入前副本',exact:true}).click()
  await page.getByRole('alertdialog').getByRole('button',{name:'确认恢复',exact:true}).click()
  await page.getByText('词库已恢复',{exact:true}).waitFor()
  await page.waitForTimeout(300)
  assert.deepEqual((await page.evaluate(()=>JSON.parse(localStorage.getItem('lexicon-state-v1')))).words,legacy.words)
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
  const protectedWords = await page.evaluate(() => JSON.parse(localStorage.getItem('lexicon-state-v1')).words)
  assert.deepEqual(protectedWords, legacy.words)
  report.checks.push('Valid import reports a recovery write failure and keeps the original library')
  // The file exists but this one startup cannot inspect it. Do not replace it with the mirror.
  const latest = path.join(profile, 'backups', 'latest.json')
  await page.waitForFunction(enabled =>
    JSON.parse(localStorage.getItem('lexicon-state-v1')).learning.enabled === enabled, !originalSetting)
  const mirror = await page.evaluate(() => localStorage.getItem('lexicon-state-v1'))
  await page.waitForFunction(async raw => await window.lexicon.loadSnapshot() === raw, mirror)
  const newer = JSON.parse(mirror)
  newer.snapshotAt += 1000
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
  await page.getByText('未能读取桌面备份，已打开浏览器副本。请在编辑前核对词库。', { exact: true }).waitFor()
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  assert.equal(await page.evaluate(() => localStorage.getItem('lexicon-state-v1')), mirror)
  assert.equal(await fs.readFile(latest, 'utf8'), protectedDisk)
  await page.reload()
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('lexicon-state-v1')).words.old.gloss === '较新的磁盘副本')
  report.checks.push('A locked desktop snapshot survives startup and wins on the next successful read')

  // Reverse the fault. A newer browser copy must also survive an inaccessible first read.
  const disk = await page.evaluate(() => localStorage.getItem('lexicon-state-v1'))
  await page.waitForFunction(async raw => await window.lexicon.loadSnapshot() === raw, disk)
  const local = JSON.parse(disk)
  local.snapshotAt += 1000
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
  await page.getByText('未能读取浏览器副本，已打开桌面备份。请在编辑前核对词库。', { exact: true }).waitFor()
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  assert.equal(await page.evaluate(() => localStorage.getItem('lexicon-state-v1')), protectedMirror)
  assert.equal(await fs.readFile(latest, 'utf8'), disk)
  await page.reload()
  await page.waitForFunction(async () =>
    JSON.parse(await window.lexicon.loadSnapshot()).words.old.gloss === '较新的浏览器副本')
  report.checks.push('A blocked browser mirror is reported, remains intact and wins on a later read')
  assert.equal(report.errors.length,0)
  report.passed=true
})().catch(e=>{report.passed=false;report.failure=e.stack;console.error(e);process.exitCode=1}).finally(async()=>{
  if(app)await app.close()
  await fs.writeFile(path.join(out,'backup-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2))
})
