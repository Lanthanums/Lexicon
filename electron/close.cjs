const { randomUUID } = require('node:crypto')

// One request per window. The renderer knows which immutable library is
// current. The host can close only after that renderer approves this request.
function guardWindowClose(win, dialog) {
  let monitoring = false
  let pending
  let approved = false

  function monitor(enabled) {
    monitoring = enabled === true
    pending = undefined
    approved = false
  }

  win.webContents.on('did-navigate', () => monitor(false))
  win.webContents.on('render-process-gone', () => monitor(false))
  win.on('close', event => {
    if (!monitoring) return
    if (approved) {
      approved = false
      return
    }
    event.preventDefault()
    if (pending) return
    pending = randomUUID()
    win.webContents.send('window:request-close', pending)
  })

  function confirm(ticket, allow) {
    if (!pending || ticket !== pending) return
    pending = undefined
    if (allow !== true || win.isDestroyed()) return
    // close() still runs beforeunload, including any unsaved editor prompt.
    approved = true
    win.close()
  }

  async function failure(reason) {
    const ticket = pending
    if (!ticket || !['backup-failed', 'storage-failed'].includes(reason)) return 'cancel'
    const mirrored = reason === 'backup-failed'
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning', message: mirrored ? '桌面备份未能更新' : '词库未能保存',
      detail: (mirrored
        ? '最新修改仅保存在浏览器副本中。'
        : '最新修改未写入桌面或浏览器副本，直接退出会丢失这些修改。') +
        '可重试或先导出普通备份。普通备份不含服务配置和密钥，导出后窗口会保持打开。',
      buttons: ['重试保存', '导出普通备份', '继续使用', mirrored ? '使用浏览器副本退出' : '放弃未保存的修改并退出'],
      defaultId: 0, cancelId: 2, noLink: true,
    })
    if (ticket !== pending) return 'cancel'
    return ['retry', 'export', 'cancel', 'leave'][response] ?? 'cancel'
  }

  return { monitor, confirm, failure }
}

module.exports = { guardWindowClose }
