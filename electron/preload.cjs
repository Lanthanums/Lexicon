const { contextBridge, ipcRenderer } = require('electron')
// Keep the event and close ticket in the isolated preload. Only a decision
// for the original subscription may allow a pending close to proceed.
let checkClose
ipcRenderer.on('window:request-close', async (_event, ticket) => {
  const check = checkClose
  let allowed = false
  try { allowed = await check?.() === true && check === checkClose }
  catch { /* a failed check leaves the window open */ }
  await ipcRenderer.invoke('window:confirm-close', ticket, allowed).catch(() => {})
})

// The rollback ticket stays inside this isolated window.
let recoveryTicket
contextBridge.exposeInMainWorld('lexicon', {
  monitorClose: check => {
    checkClose = check
    return ipcRenderer.invoke('window:monitor-close', typeof check === 'function')
  },
  resolveSaveFailure: reason => ipcRenderer.invoke('window:save-failure', reason),
  saveBeforeImport: async raw => {
    const ticket = await ipcRenderer.invoke('snapshot:before-import', raw)
    if (ticket === null) return false
    recoveryTicket = ticket
  },
  finishBeforeImport: keep => {
    const ticket = recoveryTicket
    recoveryTicket = undefined
    return ipcRenderer.invoke('snapshot:finish-before-import', { ticket, keep })
  },
  preserveSnapshots: originals => ipcRenderer.invoke('snapshot:preserve', originals),
  saveSnapshot: raw => ipcRenderer.invoke('snapshot:save', raw),
  hasBeforeImport: () => ipcRenderer.invoke('snapshot:has-before-import'),
  resumeBeforeImport: mirror => ipcRenderer.invoke('snapshot:resume-before-import', mirror),
  loadBeforeImport: () => ipcRenderer.invoke('snapshot:load-before-import'),
  loadSnapshot: () => ipcRenderer.invoke('snapshot:load'),
  setTheme: theme => ipcRenderer.invoke('appearance:set', theme),
  openDataFolder: () => ipcRenderer.invoke('data:open'),
})
