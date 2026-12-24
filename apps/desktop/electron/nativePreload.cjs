const { contextBridge, ipcRenderer, webUtils } = require('electron')
window.addEventListener('dragover', (e) => e.preventDefault())
window.addEventListener(
  'drop',
  (e) => {
    if (!e.dataTransfer.files.length) return
    e.preventDefault()
    e.stopImmediatePropagation()
    if(process.argv.includes('--mdtex-pane')){
      if(e.isTrusted)ipcRenderer.send('desk:action','drop',Array.from(e.dataTransfer.files,f=>webUtils.getPathForFile(f)))
      return
    }
    const file = webUtils.getPathForFile(e.dataTransfer.files[0])
    if (e.isTrusted && file) ipcRenderer.send('native:drop', file)
  },
  true,
)
contextBridge.exposeInMainWorld('nativeTex', {
  fixture: location.search ? ipcRenderer.sendSync('native:fixture') : null,
  build: ipcRenderer.sendSync('native:build'),
  caption: (action) => ipcRenderer.send('caption:command', action),
  onMaximized: (handler) => {
    ipcRenderer.on('caption:state', (_, value) => handler(value))
    ipcRenderer.send('caption:command', 'sync')
  },
  onOpen: (handler) => {
    // Open requests from Explorer can arrive together while the prior dialog is still loading.
    let chain = Promise.resolve()
    let composing = false
    document.addEventListener(
      'compositionstart',
      () => {
        composing = true
      },
      true,
    )
    document.addEventListener(
      'compositionend',
      () => {
        composing = false
      },
      true,
    )
    ipcRenderer.on('native:request', (_, ticket) => {
      chain = chain
        .then(async () => {
          while (
            document.querySelector('main')?.inert ||
            document.getElementById('save')?.disabled ||
            composing
          )
            await new Promise((resolve) => setTimeout(resolve, 50))
          handler(ticket)
        })
        .catch((error) => console.error('Open request failed', error))
    })
  },
  open: (ticket) => ipcRenderer.invoke('native:open', ticket),
  commit: (token, files) => ipcRenderer.invoke('native:commit', token, files),
  discard: () => ipcRenderer.invoke('native:discard'),
  active: (token) => ipcRenderer.send('native:active', token),
  release: (token) => ipcRenderer.send('native:close', token),
  references:(token,source)=>ipcRenderer.invoke('native:references',token,source),
  proof:(token,query)=>ipcRenderer.invoke('native:proof',token,query),
  printPdf: (payload) => ipcRenderer.invoke('print:pdf', { ...payload, tex: true }),
  image: (key) => ipcRenderer.invoke('native:image', key),
  save: (raw, firstEntry) => ipcRenderer.invoke('native:save', raw, firstEntry),
})
contextBridge.exposeInMainWorld('appearancePrefs', {
  read: () => ipcRenderer.sendSync('appearance:read'),
  save: (text) => ipcRenderer.sendSync('appearance:save', text),
})
