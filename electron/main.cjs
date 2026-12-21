const profiling = process.env.LEXICON_PROFILE === '1'
function phase(name) {
  if (profiling) console.info('[startup]', name, Date.now(), Math.round(process.uptime() * 1000))
}
phase('entry')
const { app, BrowserWindow, protocol, ipcMain, shell, dialog, nativeTheme } = require('electron')
const { readFile } = require('node:fs/promises')
const { guardWindowClose } = require('./close.cjs')
const { createSnapshotStore } = require('./snapshot.cjs')
const path = require('node:path')
const { dictionaryResponse } = require('../shared/dictionaryProxy.cjs')
const backgrounds = require('../shared/appearance.json')

if (process.env.LEXICON_TEST_DATA) app.setPath('userData', path.resolve(process.env.LEXICON_TEST_DATA))
protocol.registerSchemesAsPrivileged([{ scheme: 'lexicon', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }])
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) app.quit()
let win
const windowIcon = path.join(app.getAppPath(), 'assets', 'lexicon.ico')
const ORIGIN = 'lexicon://app'
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2' }
function trusted(event) { if (event.sender !== win?.webContents || !event.senderFrame?.url.startsWith(ORIGIN + '/')) throw new Error('Unknown caller') }
async function handleProtocol(request) {
  try {
    const url = new URL(request.url)
    if (url.hostname !== 'app' || request.method !== 'GET') return new Response('Forbidden', { status: 403 })
    const dictionary = dictionaryResponse(url, app.getVersion())
    if (dictionary) return await dictionary
    const root = path.join(app.getAppPath(), 'dist')
    const decoded = decodeURIComponent(url.pathname)
    const file = path.resolve(root, '.' + (decoded === '/' ? '/index.html' : decoded))
    if (!file.startsWith(root + path.sep)) return new Response('Forbidden', { status: 403 })
    const content = await readFile(file)
    return new Response(content, { headers: { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' https:; media-src 'self' https:; object-src 'none'; base-uri 'self'; frame-src 'none'", 'x-content-type-options': 'nosniff' } })
  } catch { return new Response('Unable to load resource', { status: 502 }) }
}
if (gotLock) app.whenReady().then(() => {
  phase('ready')
  protocol.handle('lexicon', handleProtocol)
  // Builder removes build.appId from the packaged manifest. The desktop contract test enforces parity.
  app.setAppUserModelId('local.lexicon.desktop')
  const snapshots = createSnapshotStore(app.getPath('userData'))
  async function chooseInterruptedImport() {
    const { response } = await dialog.showMessageBox(win, {
      type: 'question', message: '上次导入中断，使用哪一份恢复副本？',
      detail: '这只影响设置里的“恢复导入前副本”。当前词库不会改变。两份文件都会保留。稍后决定会暂停导入和恢复，重新打开应用时可再选。',
      buttons: ['使用新副本', '使用上一次副本', '稍后决定'], defaultId: 2, cancelId: 2, noLink: true,
    })
    return ['keep', 'restore', 'later'][response]
  }
  ipcMain.handle('snapshot:resume-before-import', (e, mirror) => {
    trusted(e)
    return snapshots.resumeBeforeImport(mirror, chooseInterruptedImport)
  })
  ipcMain.handle('snapshot:before-import', (e, raw) => { trusted(e); return snapshots.saveBeforeImport(raw) })
  ipcMain.handle('snapshot:finish-before-import', (e, request) => { trusted(e); return snapshots.finishBeforeImport(request) })
  ipcMain.handle('snapshot:has-before-import', e => { trusted(e); return snapshots.hasBeforeImport() })
  ipcMain.handle('snapshot:load-before-import', e => { trusted(e); return snapshots.loadBeforeImport() })
  ipcMain.handle('snapshot:preserve', (e, originals) => { trusted(e); return snapshots.preserveSnapshots(originals) })
  ipcMain.handle('snapshot:save', (e, raw) => { trusted(e); return snapshots.save(raw) })
  ipcMain.handle('snapshot:load', e => { trusted(e); return snapshots.load() })
  ipcMain.handle('data:open', e => { trusted(e); return shell.openPath(app.getPath('userData')) })
  function syncWindowBackground() {
    if (!win || win.isDestroyed()) return
    win.setBackgroundColor(nativeTheme.shouldUseDarkColors ? backgrounds.dark : backgrounds.light)
  }
  ipcMain.handle('appearance:set', (e, theme) => {
    trusted(e)
    if (typeof theme !== 'string' || !Object.hasOwn(backgrounds, theme)) throw new Error('Unknown appearance')
    nativeTheme.themeSource = theme
    // Reapplying a saved mode can leave the native effective theme unchanged.
    syncWindowBackground()
  })
  nativeTheme.on('updated', syncWindowBackground)
  win = new BrowserWindow({ width: 1320, height: 900, minWidth: 780, minHeight: 620, backgroundColor: backgrounds.dark, title: 'Lexicon', icon: windowIcon, show: true, autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false } })
  phase('window')
  const close = guardWindowClose(win, dialog)
  ipcMain.handle('window:monitor-close', (e, enabled) => { trusted(e); return close.monitor(enabled) })
  ipcMain.handle('window:confirm-close', (e, ticket, allow) => { trusted(e); return close.confirm(ticket, allow) })
  ipcMain.handle('window:save-failure', (e, reason) => { trusted(e); return close.failure(reason) })
  win.setMenu(null)
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-prevent-unload', event => {
    const choice = dialog.showMessageBoxSync(win, { type: 'question', buttons: ['继续编辑', '放弃更改'], defaultId: 0, cancelId: 0, noLink: true, message: '有尚未保存的修改', detail: '放弃后，本次编辑的内容不会保存。' })
    if (choice === 1) event.preventDefault()
  })
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(ORIGIN + '/')) e.preventDefault() })
  win.webContents.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))
  win.webContents.session.setPermissionCheckHandler(() => false)
  win.once('ready-to-show', () => phase('first-frame'))
  win.loadURL(ORIGIN + (profiling ? '/?profile=1' : '/'))
  app.on('second-instance', () => { if (win.isMinimized()) win.restore(); win.show(); win.focus() })
  app.on('window-all-closed', () => { snapshots.settled().finally(() => app.quit()) })
}).catch(e => { dialog.showErrorBox('Lexicon 无法启动', e.message); app.quit() })
