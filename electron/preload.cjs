const { contextBridge, ipcRenderer } = require('electron')
// The rollback ticket stays inside this isolated window.
let recoveryTicket
contextBridge.exposeInMainWorld('lexicon', {
  saveBeforeImport: async raw => {
    recoveryTicket = await ipcRenderer.invoke('snapshot:before-import', raw)
  },
  finishBeforeImport: keep => {
    const ticket = recoveryTicket
    recoveryTicket = undefined
    return ipcRenderer.invoke('snapshot:finish-before-import', { ticket, keep })
  },
  saveSnapshot: raw => ipcRenderer.invoke('snapshot:save', raw),
  hasBeforeImport: () => ipcRenderer.invoke('snapshot:has-before-import'),
  loadBeforeImport: () => ipcRenderer.invoke('snapshot:load-before-import'),
  loadSnapshot: () => ipcRenderer.invoke('snapshot:load'),
  setTheme: theme => ipcRenderer.invoke('appearance:set', theme),
  openDataFolder: () => ipcRenderer.invoke('data:open'),
})
