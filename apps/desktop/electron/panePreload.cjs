// Runs before the individual editor preloads, including sandboxed readers.
const { contextBridge, ipcRenderer, webUtils } = require('electron')
if (process.isMainFrame && process.argv.includes('--mdtex-pane')) {
  const send = (action, data) => ipcRenderer.send('desk:action', action, data)
  let lastActivity = -Infinity
  const activity = (event) => {
    if (!event.isTrusted || performance.now() - lastActivity < 125) return
    lastActivity = performance.now()
    send('activity')
  }
  for (const name of ['keydown', 'beforeinput', 'wheel', 'pointerdown', 'touchmove', 'compositionupdate'])
    window.addEventListener(name, activity, { capture: true, passive: true })
  contextBridge.exposeInMainWorld('desk', {
    preparing: process.argv.includes('--mdtex-warm'),
    send,
    work:req=>ipcRenderer.invoke('desk:work',req),
    onWork:fn=>ipcRenderer.on('desk:work',(_,req)=>fn(req)),
    platform:process.platform,
    agentModels:()=>ipcRenderer.invoke('desk:models'),
    subscribe:key=>ipcRenderer.send('desk:subscribe',key),
    progress:fn=>{
      const handler=(_,data)=>fn(data)
      ipcRenderer.on('desk:progress',handler)
      return ()=>ipcRenderer.removeListener('desk:progress',handler)
    },
    dependencyProgress:fn=>{
      const handler=(_,data)=>fn(data)
      ipcRenderer.on('desk:dependency-progress',handler)
      return ()=>ipcRenderer.removeListener('desk:dependency-progress',handler)
    },
    agent:(action,data)=>ipcRenderer.invoke('desk:agent',action,data),
    agentTab:fn=>{
      const handler=(_,tab)=>fn(tab)
      ipcRenderer.on('desk:agentTab',handler)
      return ()=>ipcRenderer.removeListener('desk:agentTab',handler)
    },
    preferences: (patch) => ipcRenderer.sendSync('desk:preferences', patch),
    onMenu: (fn) => ipcRenderer.on('desk:menu', (_, ...args) => fn(...args)),
    publish: (state) => ipcRenderer.send('desk:state', state),
    listen: (fn) => {
      const handler = async (_, serial, action, data) => {
        try {
          ipcRenderer.send('desk:reply', serial, await fn(action, data))
        } catch (error) {
          ipcRenderer.send('desk:reply', serial, null, String(error))
        }
      }
      ipcRenderer.on('desk:command', handler)
      return () => ipcRenderer.removeListener('desk:command', handler)
    },
  })
  ipcRenderer.on('desk:deactivate', () => window.dispatchEvent(new Event('desk-deactivate')))
  ipcRenderer.on('desk:preferences', (_, detail) => window.dispatchEvent(new CustomEvent('desk-preferences', { detail })))
  function clearFileDrag() {
    document.documentElement.classList.remove('file-drag')
  }
  window.addEventListener(
    'dragleave',
    (e) => {
      if (!e.relatedTarget) clearFileDrag()
    },
    true,
  )
  window.addEventListener('desk-deactivate', clearFileDrag)
  window.addEventListener('dragend', clearFileDrag, true)
  window.addEventListener('blur', clearFileDrag)
  window.addEventListener(
    'dragover',
    (e) => {
      if (e.dataTransfer.types.includes('Files')) {
        e.preventDefault()
        e.stopImmediatePropagation()
        e.dataTransfer.dropEffect = 'copy'
        if (document.body.classList.contains('landing'))
          document.documentElement.classList.add('file-drag')
      }
    },
    true,
  )
  window.addEventListener(
    'drop',
    (e) => {
      clearFileDrag()
      if (!e.dataTransfer.files.length) return
      e.preventDefault()
      e.stopImmediatePropagation()
      if (e.isTrusted)
        send(
          'drop',
          Array.from(e.dataTransfer.files, (f) => webUtils.getPathForFile(f)),
        )
    },
    true,
  )
}

ipcRenderer.on('desk:appearance', () => window.dispatchEvent(new Event('desk-appearance')))
