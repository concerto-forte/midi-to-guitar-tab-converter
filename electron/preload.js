const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('guitarBridge', {
  openProject: () => ipcRenderer.invoke('project:open'),
  saveProject: text => ipcRenderer.invoke('project:save', text),
  openMidi: () => ipcRenderer.invoke('midi:open'),
  saveMidi: bytes => ipcRenderer.invoke('midi:save', bytes)
})
