const { contextBridge, ipcRenderer } = require('electron')
// The rollback ticket stays inside this isolated window.
let recoveryTicket
contextBridge.exposeInMainWorld('lexicon', {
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
