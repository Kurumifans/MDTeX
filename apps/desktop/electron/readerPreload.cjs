const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('appearancePrefs', {
  read: () => ipcRenderer.sendSync('appearance:read'),
  save: (text) => ipcRenderer.sendSync('appearance:save', text),
})
contextBridge.exposeInMainWorld('reader', {
  empty: process.argv.includes('--mdtex-empty'),
  peek: (id) => ipcRenderer.invoke('reader:peek', id),
  chunk: (id) => ipcRenderer.invoke('reader:chunk', id),
  sample: (id) => ipcRenderer.send('reader:sample', id),
  load: (id, legacy) => ipcRenderer.invoke('reader:load', id, legacy),
  review: (id,action,data) => ipcRenderer.invoke('reader:review',id,action,data),
  save: (id, data, as) => ipcRenderer.invoke('reader:save', id, data, as),
  action: (action) => ipcRenderer.send('desk:action', action),
  onEvent: (fn) => ipcRenderer.on('reader:event', (_, key, value) => fn(key, value)),
})
