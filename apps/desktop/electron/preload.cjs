const { contextBridge, ipcRenderer } = require('electron')
// Sandboxed preload: turn a local Windows path into URL segments without
// interpreting a literal percent, hash or question mark as URL syntax.
function localURL(raw) {
  const file = raw.replaceAll('\\', '/')
  const encoded = file
    .split('/')
    .map((segment, i) => (!i && /^[a-z]:$/i.test(segment) ? segment : encodeURIComponent(segment)))
    .join('/')
  if (file.startsWith('//')) return 'file:' + encoded
  if (/^[a-z]:\//i.test(file)) return 'file:///' + encoded
  return file.startsWith("/") ? "file://" + encoded : encoded
}

function isAbsoluteUrl(value) {
  return /^(?:[a-z]+:)?\/\//i.test(value) || /^(?:data|file):/i.test(value)
}

const openDocumentPathListeners = new Set()
let queuedOpenDocumentPaths = []

function normalizeOpenDocumentPaths(paths) {
  if (!Array.isArray(paths)) {
    return []
  }

  return paths.filter((filePath) => typeof filePath === 'string' && filePath.trim().length > 0)
}

ipcRenderer.on('document:openExternalPaths', (_event, paths) => {
  const nextPaths = normalizeOpenDocumentPaths(paths)
  if (nextPaths.length === 0) {
    return
  }

  if (openDocumentPathListeners.size === 0) {
    queuedOpenDocumentPaths = [...queuedOpenDocumentPaths, ...nextPaths]
    return
  }

  for (const listener of openDocumentPathListeners) {
    listener(nextPaths)
  }
})

let draftImageBase
let initial = process.argv.includes('--mdtex-pane')
  ? ipcRenderer
      .invoke('desk:first-markdown')
      .catch(() => null)
  : null
contextBridge.exposeInMainWorld('mdtex', {
  initialMarkdown: () => {
    const value = initial
    initial = null
    return value
  },
  paste: () => ipcRenderer.send('document:paste'),
  imageAction: (id,path,request)=>ipcRenderer.invoke('document:imageAction',id,path,request),
  pasteImage: (id, path, data) => ipcRenderer.invoke('document:pasteImage', id, path, data),
  chooseImage: (documentPath) => ipcRenderer.invoke('document:chooseImage', documentPath),
  openDocuments: () => ipcRenderer.invoke('document:open'),
  openDocumentPaths: (paths) => ipcRenderer.invoke('document:openPaths', paths),
  consumeExternalOpenPaths: () => ipcRenderer.invoke('document:consumeExternalOpenPaths'),
  onOpenDocumentPaths: (callback) => {
    if (typeof callback !== 'function') {
      return () => {}
    }

    openDocumentPathListeners.add(callback)
    if (queuedOpenDocumentPaths.length > 0) {
      const queuedPaths = queuedOpenDocumentPaths
      queuedOpenDocumentPaths = []
      window.setTimeout(() => callback(queuedPaths), 0)
    }

    return () => {
      openDocumentPathListeners.delete(callback)
    }
  },
  loadBundledDemoDocument: () => ipcRenderer.invoke('document:loadBundledDemo'),
  saveDocument: (payload) => ipcRenderer.invoke('document:save', payload),
  saveDocumentAs: (payload) => ipcRenderer.invoke('document:saveAs', payload),
  readTextFile: (payload) => ipcRenderer.invoke('document:readTextFile', payload),
  readBinaryFile: (payload) => ipcRenderer.invoke('document:readBinaryFile', payload),
  getPathInfo: (payload) => ipcRenderer.invoke('document:getPathInfo', payload),
  getExportToolStatus: () => ipcRenderer.invoke('export:getToolStatus'),
  exportPdf: (payload) => ipcRenderer.invoke('export:pdf', payload),
  printPdf: (payload) => ipcRenderer.invoke('print:pdf', payload),
  windowControls: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('window:toggleMaximize'),
    close: () => ipcRenderer.invoke('window:close'),
    isMaximized: () => ipcRenderer.invoke('window:isMaximized'),
    onMaximizedChange: (callback) => {
      const listener = (_event, isMaximized) => callback(Boolean(isMaximized))
      ipcRenderer.on('window:maximized-state', listener)
      return () => ipcRenderer.removeListener('window:maximized-state', listener)
    },
  },
  resolveAssetUrl: (documentPath, assetPath) => {
    if (!assetPath || isAbsoluteUrl(assetPath)) return assetPath
    const asset = localURL(assetPath)
    if (asset.startsWith('file:')) return new URL(asset).href
    if (!documentPath && /^(?:\.\/)?assets\/mdtex-[0-9a-f]{32}\./.test(assetPath)) {
      documentPath = draftImageBase ??= ipcRenderer.sendSync('document:draftImageBase')
    }
    if (!documentPath) return assetPath
    return new URL(asset, localURL(documentPath)).href
  },
})
contextBridge.exposeInMainWorld('appearancePrefs', {
  read: () => ipcRenderer.sendSync('appearance:read'),
  save: (text) => ipcRenderer.sendSync('appearance:save', text),
})
