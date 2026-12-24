const { contextBridge, ipcRenderer, webUtils } = require('electron')
const embedded = process.argv.includes('--mdtex-integrated')
if (!embedded)
  contextBridge.exposeInMainWorld('appearancePrefs', {
    read: () => ipcRenderer.sendSync('appearance:read'),
    save: (text) => ipcRenderer.sendSync('appearance:save', text),
  })
contextBridge.exposeInMainWorld('desktop', {
  platform:process.platform,
  run: (action, data) => ipcRenderer.send('desk:action', action, data),
  menuState: (fn) => ipcRenderer.on('desk:menuState', (_, id) => fn(id)),
  update: (fn) => ipcRenderer.on('desk:render', (_, model) => fn(model)),
})
if (embedded)
  ipcRenderer.on('desk:foreground', (_, visible) => {
    for (const id of ['workspace', 'bar']) {
      const el = document.getElementById(id)
      if (el) el.inert = !visible
    }
  })
if (!embedded) window.addEventListener('dragover', (e) => e.preventDefault())
if (!embedded)
  window.addEventListener('drop', (e) => {
    e.preventDefault()
    if (e.isTrusted && e.dataTransfer.files.length)
      ipcRenderer.send(
        'desk:action',
        'drop',
        Array.from(e.dataTransfer.files, (f) => webUtils.getPathForFile(f)),
      )
  })

if (!embedded){
  contextBridge.exposeInMainWorld('shellPrefs',{get:()=>ipcRenderer.sendSync('desk:shellPrefs')})
  ipcRenderer.on('desk:preferences',(_,detail)=>window.dispatchEvent(new CustomEvent('desk-preferences',{detail})))
}
if (!embedded) ipcRenderer.on('desk:appearance', () => window.dispatchEvent(new Event('desk-appearance')))

ipcRenderer.on('desk:notice', (_, message) => {
  let notice = document.querySelector('#notice')
  if (!notice) {
    notice = document.createElement('output')
    notice.id = 'notice'
    notice.setAttribute('role', 'status')
    document.body.append(notice)
  }
  notice.textContent = String(message)
  notice.hidden = false
  clearTimeout(notice.timer)
  notice.timer = setTimeout(() => {
    notice.hidden = true
  }, 3000)
})
