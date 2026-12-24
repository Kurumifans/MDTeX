require('./appearance.cjs')
const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron')
const { execFile } = require('node:child_process')
const fs = require('node:fs/promises')
const fsSync = require('node:fs')
const path = require('node:path')
const { fileURLToPath, pathToFileURL } = require('node:url')
const { promisify } = require('node:util')
const preparePdfExport = (...args) => require('./exportPipeline.cjs').preparePdfExport(...args)
const summarizeProcessOutput = (...args) => require('./exportPipeline.cjs').summarizeProcessOutput(...args)
const { saveDocumentAtomically } = require('./documentStorage.cjs')
const { installSessionCloseGuard } = require('./sessionCloseGuard.cjs')

const isDev = Boolean(process.env.VITE_DEV_SERVER_URL)
const execFileAsync = promisify(execFile)
const { workspaceRoot, executable, resolve: resolveBinary } = require('./platform.cjs')
const bundledDemoPath = path.join(workspaceRoot, 'samples', 'm5-hybrid-editing.md')
const appIconDir = isDev ? path.join(workspaceRoot, 'apps', 'desktop', 'public') : path.join(__dirname, '..', 'dist')
const windowsIcon = path.join(appIconDir, 'app-icon.ico')
const appIconPath = process.platform === 'win32' && fsSync.existsSync(windowsIcon)
  ? windowsIcon
  : path.join(appIconDir, 'app-icon.png')

app.setName('MDTeX')
if (process.platform === 'win32') {
  app.setAppUserModelId('com.mdtex.desktop')
}

const TOOL_CONFIG = {
  pandoc: {
    localDir: path.join(workspaceRoot, 'tools', 'pandoc'),
    preferredPath: path.join(workspaceRoot, 'tools', 'pandoc', 'pandoc-3.9', executable('pandoc')),
    binaryName: executable('pandoc'),
    fallbackCommand: 'pandoc',
  },
  pandocCrossref: {
    localDir: path.join(workspaceRoot, 'tools', 'pandoc-crossref'),
    binaryName: executable('pandoc-crossref'),
    fallbackCommand: 'pandoc-crossref',
  },
  tectonic: {
    localDir: path.join(workspaceRoot, 'tools', 'tectonic'),
    binaryName: executable('tectonic'),
    fallbackCommand: 'tectonic',
  },
}

const { readerExtensions, readerExtension,bookExtensions } = require('./readerLaunch.cjs')
const OPENABLE_DOCUMENT_EXTENSIONS = new Set(['.md', '.markdown', '.tex', ...readerExtensions])
const OPEN_DOCUMENT_PATHS_EVENT = 'document:openExternalPaths'

let mainWindow = null
let rendererReady = false
let pendingOpenFilePaths = []

function normalizeFileArg(candidatePath, workingDirectory) {
  if (typeof candidatePath !== 'string') {
    return null
  }

  const trimmedPath = candidatePath.trim()
  if (!trimmedPath || trimmedPath.startsWith('--')) {
    return null
  }

  let resolvedCandidate = trimmedPath
  if (/^file:/i.test(resolvedCandidate)) {
    try {
      resolvedCandidate = fileURLToPath(resolvedCandidate)
    } catch {
      return null
    }
  }

  if (!isOpenableDocumentPath(resolvedCandidate)) {
    return null
  }

  return path.isAbsolute(resolvedCandidate)
    ? path.normalize(resolvedCandidate)
    : path.resolve(workingDirectory || process.cwd(), resolvedCandidate)
}

function collectOpenableDocumentPaths(candidates, workingDirectory = process.cwd()) {
  const paths = []
  const seen = new Set()

  for (const candidate of candidates) {
    const resolvedPath = normalizeFileArg(candidate, workingDirectory)
    if (!resolvedPath) {
      continue
    }

    const dedupeKey = process.platform === 'win32' ? resolvedPath.toLowerCase() : resolvedPath
    if (seen.has(dedupeKey)) {
      continue
    }

    seen.add(dedupeKey)
    paths.push(resolvedPath)
  }

  return paths
}

function queueOpenFilePaths(filePaths) {
  pendingOpenFilePaths = collectOpenableDocumentPaths(
    [...pendingOpenFilePaths, ...filePaths],
    process.cwd(),
  )
}

function focusMainWindow() {
  const targetWindow = mainWindow ?? BrowserWindow.getAllWindows()[0] ?? createWindow()
  if (!targetWindow || targetWindow.isDestroyed()) {
    return null
  }

  if (targetWindow.isMinimized()) {
    targetWindow.restore()
  }

  targetWindow.show()
  targetWindow.focus()
  return targetWindow
}

function sendOpenFilePaths(filePaths) {
  const openablePaths = collectOpenableDocumentPaths(filePaths, process.cwd())
  if (openablePaths.length === 0) {
    return
  }

  const targetWindow = focusMainWindow()
  if (!targetWindow || !rendererReady || targetWindow.webContents.isLoadingMainFrame()) {
    queueOpenFilePaths(openablePaths)
    return
  }

  targetWindow.webContents.send(OPEN_DOCUMENT_PATHS_EVENT, openablePaths)
}

function consumeQueuedOpenFilePaths() {
  if (pendingOpenFilePaths.length === 0) {
    return []
  }

  const queuedPaths = pendingOpenFilePaths
  pendingOpenFilePaths = []
  return queuedPaths
}

function createWindow() {
  const createdWindow = new BrowserWindow({
    show: !process.argv.includes('--mdtex-rollback-probe'),
    title: 'MDTeX',
    width: 1560,
    height: 980,
    minWidth: 800,
    minHeight: 600,
    frame: false,
    icon: appIconPath,
    backgroundColor: '#0c0d11',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  })

  mainWindow = createdWindow
  rendererReady = false
  installSessionCloseGuard(createdWindow, dialog)

  const publishMaximizedState = () => {
    createdWindow.webContents.send('window:maximized-state', createdWindow.isMaximized())
  }

  createdWindow.on('maximize', publishMaximizedState)
  createdWindow.on('unmaximize', publishMaximizedState)
  createdWindow.on('closed', () => {
    if (mainWindow === createdWindow) {
      mainWindow = null
      rendererReady = false
    }
  })
  createdWindow.webContents.once('did-finish-load', () => {
    rendererReady = true
    publishMaximizedState()
  })

  createdWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })

  if (isDev) {
    void createdWindow.loadURL(process.env.VITE_DEV_SERVER_URL)
  } else {
    void createdWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'))
  }

  return createdWindow
}

async function getDefaultSavePath(existingPath, format, draftName) {
  if (existingPath) return existingPath
  const ext = format === 'tex' ? '.tex' : '.md'
  const name = typeof draftName === 'string' && /^(未命名|untitled)( [0-9]+)?\.(tex|md)$/.test(draftName)
    && draftName.endsWith(ext) ? draftName : '未命名' + ext
  return path.join(await getDefaultOpenPath(), name)
}

function isOpenableDocumentPath(filePath) {
  return OPENABLE_DOCUMENT_EXTENSIONS.has(readerExtension(filePath))
}

async function getDefaultOpenPath() {
  try {
    const settings = JSON.parse(await fs.readFile(path.join(app.getPath('userData'), 'file-dialog-settings.json'), 'utf8'))
    const directory = settings.lastOpenDirectory
    if (typeof directory === 'string' && path.isAbsolute(directory) && (await fs.stat(directory)).isDirectory()) {
      return directory
    }
  } catch {
    // Missing settings, a removed directory, or a disconnected drive use the fallback.
  }
  return app.getPath('documents')
}

async function rememberOpenedDirectory(filePath) {
  try {
    const settingsDirectory = app.getPath('userData')
    await fs.mkdir(settingsDirectory, { recursive: true })
    await saveDocumentAtomically(
      path.join(settingsDirectory, 'file-dialog-settings.json'),
      JSON.stringify({ lastOpenDirectory: path.dirname(filePath) }),
    )
  } catch (error) {
    // A preference write failure must not prevent the document from opening.
    console.warn('Unable to remember the last document directory:', error.message)
  }
}

async function readOpenableDocuments(filePaths, background = false) {
  const documents = []
  let lastOpened
  const seen = new Set()

  for (const candidatePath of filePaths) {
    if (typeof candidatePath !== 'string' || candidatePath.trim().length === 0) {
      continue
    }

    const resolvedPath = path.resolve(candidatePath)
    const dedupeKey = process.platform === 'win32' ? resolvedPath.toLowerCase() : resolvedPath
    if (seen.has(dedupeKey) || !isOpenableDocumentPath(resolvedPath)) {
      continue
    }
    seen.add(dedupeKey)

    try {
      const stats = await fs.stat(resolvedPath)
      if (!stats.isFile()) {
        continue
      }

      if (readerExtensions.includes(readerExtension(resolvedPath))) continue
      documents.push({
        path: resolvedPath,
        content: await fs.readFile(resolvedPath, 'utf8'),
      })
      lastOpened = resolvedPath
    } catch {
      // Ignore unreadable paths so the renderer can still open the remaining files.
    }
  }

  if (lastOpened && !background) {
    if (process.argv.includes('--mdtex-host'))void rememberOpenedDirectory(lastOpened)
    else await rememberOpenedDirectory(lastOpened)
  }
  return documents
}

function resolveDocumentPath(documentPath, targetPath) {
  if (!targetPath) {
    throw new Error('Target path is required.')
  }

  if (path.isAbsolute(targetPath)) {
    return targetPath
  }

  if (!documentPath) {
    throw new Error('Save the Markdown document first so relative paths can be resolved.')
  }

  return path.resolve(path.dirname(documentPath), targetPath)
}

async function findBinaryRecursive(directory, binaryName) {
  try {
    const entries = await fs.readdir(directory, { withFileTypes: true })

    for (const entry of entries) {
      const fullPath = path.join(directory, entry.name)
      if (entry.isFile() && entry.name.toLowerCase() === binaryName.toLowerCase()) {
        return fullPath
      }
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) {
        continue
      }

      const found = await findBinaryRecursive(path.join(directory, entry.name), binaryName)
      if (found) {
        return found
      }
    }
  } catch {
    return null
  }

  return null
}

async function resolveToolCommand(toolKey) {
  const config = TOOL_CONFIG[toolKey]
  const tool=resolveBinary(config.fallbackCommand)
  if (tool.found) return tool.path
  if (tool.path) throw Error('指定的工具不可用，请检查「功能与依赖」')
  if (config.preferredPath) {
    try {
      const stats = await fs.stat(config.preferredPath)
      if (stats.isFile()) {
        return config.preferredPath
      }
    } catch {
      // Fall back to recursive discovery below.
    }
  }

  const localBinary = await findBinaryRecursive(config.localDir, config.binaryName)
  if(!localBinary) throw Error('找不到 '+config.fallbackCommand)
  return localBinary
}

async function probeTool(toolKey) {
  let command
  try {
    command = await resolveToolCommand(toolKey)
    const { stdout, stderr } = await execFileAsync(command, ['--version'], {
      windowsHide: true,
      timeout: 15000,
    })
    const versionLine = `${stdout || stderr}`.split(/\r?\n/).find(Boolean) ?? null
    return {
      available: true,
      version: versionLine,
      error: null,
      path: command,
    }
  } catch (error) {
    return {
      available: false,
      version: null,
      error: error instanceof Error ? error.message : String(error),
      path: typeof command === 'string' ? command : null,
    }
  }
}

async function getExportToolStatus() {
  const [pandoc, pandocCrossref, tectonic] = await Promise.all([
    probeTool('pandoc'),
    probeTool('pandocCrossref'),
    probeTool('tectonic'),
  ])

  return {
    pandoc,
    pandocCrossref,
    tectonic,
  }
}

async function getPathInfo(documentPath, targetPath) {
  const resolvedPath = resolveDocumentPath(documentPath, targetPath)

  try {
    const stats = await fs.stat(resolvedPath)
    return {
      path: resolvedPath,
      exists: true,
      isFile: stats.isFile(),
    }
  } catch {
    return {
      path: resolvedPath,
      exists: false,
      isFile: false,
    }
  }
}

function buildExportEnvironment(toolPaths) {
  const pathEntries = [
    ...new Set([
      path.dirname(toolPaths.pandoc),
      path.dirname(toolPaths.pandocCrossref),
      path.dirname(toolPaths.tectonic),
      process.env.PATH ?? '',
    ]),
  ]

  return {
    ...process.env,
    PATH: pathEntries.join(path.delimiter),
  }
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function sanitizeFileBaseName(value) {
  const sanitized = String(value || 'MDTeX')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()

  return sanitized || 'MDTeX'
}

function getKatexCssLink() {
  try {
    const cssPath = require.resolve('katex/dist/katex.min.css')
    return `<link rel="stylesheet" href="${pathToFileURL(cssPath).toString()}">`
  } catch {
    return ''
  }
}

// Resolve Vite's hashed stylesheet names from its print entry. Packaged builds
// contain the compiled fonts and KaTeX, not the development npm packages.
async function printStyles() {
  if (isDev) return getKatexCssLink() + getDocumentFontLinks()
  const dist = path.resolve(__dirname, '../dist')
  const entry = await fs.readFile(path.join(dist, 'print.html'), 'utf8')
  const links = Array.from(entry.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*href="([^"]+)"/g),
    ([, href]) => '<link rel="stylesheet" href="' + pathToFileURL(path.resolve(dist, href)).href + '">')
  if (!links.length) throw Error('找不到打印样式')
  return links.join('\n')
}

// Match the renderer's document surface and text colors. The legacy IDs warm
// and graphite remain stable so existing saved preferences retain their colors.
function getPrintTheme(themeMode) {
  const themes = {
    paper: { id: 'paper', colorScheme: 'light', background: '#ffffff', text: '#181818', codeBackground: '#f3f3f3', border: '#dedede' },
    warm: { id: 'warm', colorScheme: 'light', background: '#fffefa', text: '#29352e', codeBackground: '#e9ede7', border: '#dce2d9' },
    graphite: { id: 'graphite', colorScheme: 'dark', background: '#202a27', text: '#e3eae4', codeBackground: '#2a3630', border: '#34423a' },
    ivory: { id: 'ivory', colorScheme: 'light', background: '#fffdf8', text: '#38332d', codeBackground: '#efe9df', border: '#dfd8cc' },
    slate: { id: 'slate', colorScheme: 'dark', background: '#1c1e24', text: '#d7deea', codeBackground: '#282b32', border: '#363a44' },
  }
  return Object.hasOwn(themes, themeMode) ? themes[themeMode] : themes.warm
}

function getDocumentFontLinks() {
  return [
    '@fontsource-variable/jetbrains-mono/index.css',
    '@fontsource-variable/jetbrains-mono/wght-italic.css',
    '@fontsource-variable/stix-two-text/index.css',
    '@fontsource-variable/stix-two-text/wght-italic.css',
    '@fontsource-variable/noto-sans-sc/index.css',
    '@fontsource-variable/noto-serif-sc/index.css',
  ].map(name => `<link rel="stylesheet" href="${pathToFileURL(require.resolve(name)).toString()}">`).join('\n')
}

function buildPrintHtml(payload, styles = getKatexCssLink() + getDocumentFontLinks()) {
  const title = escapeHtml(payload.title || 'MDTeX')
  const theme = getPrintTheme(payload.themeMode)
  const baseHref = payload.documentPath
    ? `<base href="${pathToFileURL(path.dirname(payload.documentPath) + path.sep).toString()}">`
    : ''

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src file: 'unsafe-inline'; font-src file: data:; img-src file: https: http: data:">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  ${baseHref}
  ${styles}
  <style>
    @page {
      size: A4;
      margin: 17mm 16mm;
    }

    :root {
      color-scheme: ${theme.colorScheme};
      font-family: "STIX Two Text Variable", "Noto Serif SC Variable", "Times New Roman", "SimSun", serif;
    }

    * {
      box-sizing: border-box;
    }

    body {
      margin: 0;
      background: ${theme.background};
      color: ${theme.text};
      font-family: "STIX Two Text Variable", "Noto Serif SC Variable", "Times New Roman", "SimSun", serif;
      text-rendering: optimizeLegibility;
      -webkit-font-smoothing: antialiased;
    }

    .print-page {
      width: min(100%, 178mm);
      margin: 0 auto;
      padding: 0;
    }

    .markdown-body {
      width: 100%;
      font-size: 15px;
      line-height: 1.76;
    }

    .markdown-body h1,
    .markdown-body h2,
    .markdown-body h3,
    .markdown-body h4 {
      line-height: 1.14;
      margin: 1.6em 0 0.65em;
      page-break-after: avoid;
    }

    .markdown-body h1 {
      font-size: 2.1rem;
      letter-spacing: -0.04em;
    }

    .markdown-body h2 {
      font-size: 1.55rem;
    }

    .markdown-body h3 {
      font-size: 1.35rem;
    }

    /* Keep page-edge margins inside the actual content length. A viewport-
       height body plus collapsed heading margins otherwise creates a blank page. */
    .markdown-body > :first-child {
      margin-top: 0;
    }

    .markdown-body > :last-child {
      margin-bottom: 0;
    }

    .markdown-body p,
    .markdown-body li {
      overflow-wrap: anywhere;
    }

    .markdown-body a {
      color: inherit;
      text-decoration: underline;
      text-underline-offset: 0.16em;
    }

    .markdown-body hr {
      border: 0;
      border-top: 1px solid currentColor;
      opacity: 0.25;
      margin: 2rem 0;
    }

    .mdtex-tex-monospace {
      font-family: "JetBrains Mono Variable", "Noto Sans SC Variable", Consolas, monospace;
      font-variant-ligatures: none;
      font-size: 0.88em;
    }

    .markdown-body code {
      background: ${theme.codeBackground};
      border-radius: 0.25em;
      padding: 0.08em 0.28em;
      font-family: "JetBrains Mono Variable", "Noto Sans SC Variable", Consolas, monospace;
      font-variant-ligatures: none;
      font-size: 0.92em;
    }

    .markdown-body pre {
      background: ${theme.codeBackground};
      color: ${theme.text};
      border: 1px solid ${theme.border};
      margin: 1.1rem 0;
      padding: 1rem;
      border-radius: 0.4rem;
      overflow: visible;
      white-space: pre-wrap;
      word-break: break-word;
      page-break-inside: avoid;
    }

    .markdown-body table {
      border-collapse: collapse;
      width: 100%;
      margin: 1rem 0;
    }

    .markdown-body th,
    .markdown-body td {
      border: 1px solid rgba(128, 128, 128, 0.35);
      padding: 0.45rem 0.55rem;
      vertical-align: top;
    }

    .mdtex-equation,
    .mdtex-figure,
    .mdtex-table {
      page-break-inside: avoid;
    }

    .mdtex-figure {
      text-align: center;
      margin: 1.4rem auto;
    }

    .mdtex-figure img,
    .markdown-body img {
      display: block;
      max-width: 100%;
      height: auto;
      margin: 0 auto;
      object-fit: contain;
    }

    .mdtex-figure-controls,
    .mdtex-figure-toolbar,
    .mdtex-figure-control,
    .mdtex-anchor,
    mdtex-raw-block,
    .mdtex-hidden-raw-block {
      display: none !important;
    }

    .markdown-body { overflow-wrap: anywhere; }
    .markdown-body > h1:first-of-type { margin-top: 0; }
    .mdtex-figure-media { margin-inline: auto; }
    .markdown-body img { max-height: 236mm; }
    tr, figure { break-inside: avoid; }
    .mdtex-equation { display: flex; align-items: center; justify-content: space-between; }
    .mdtex-equation-body { flex: 1; min-width: 0; text-align: center; }
    .mdtex-equation-number { white-space: nowrap; padding-left: 6px; }
    .katex-display {
      overflow: visible;
      page-break-inside: avoid;
    }
  </style>
</head>
<body class="theme-${theme.id}">
  <main class="print-page">
    <article class="${payload.tex ? 'tex-preview tex-print' : 'markdown-body'}">${payload.html}</article>
  </main>
</body>
</html>`
}

async function waitForPrintAssets(printWindow) {
  await printWindow.webContents.executeJavaScript(`
    Promise.all([
      document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve(),
      Promise.all(Array.from(document.images).map((image) => {
        if (image.complete) {
          return Promise.resolve(true);
        }

        return new Promise((resolve) => {
          const done = () => resolve(true);
          image.addEventListener('load', done, { once: true });
          image.addEventListener('error', done, { once: true });
          setTimeout(done, 5000);
        });
      }))
    ]).then(() => {
      // Keep wide display equations inside the A4 text area without scaling
      // the rest of the document. Measure only after the KaTeX fonts load.
      const widths = Array.from(document.querySelectorAll('.katex-display'), el => {
        const math = el.querySelector('.katex-html')
        if (!math) return null
        const range = document.createRange()
        range.selectNodeContents(math)
        const width = range.getBoundingClientRect().width
        return width > el.clientWidth ? [el, el.clientWidth / width] : null
      })
      for (const item of widths) if (item) item[0].style.zoom = String(item[1] * .99)
      return true
    })
  `)
}

async function printPreviewToPdf(payload, parent) {
  const mode = payload?.mode ?? 'export'
  const snapshot = mode === 'save' && payload.pdf instanceof Uint8Array &&
    Buffer.from(payload.pdf.buffer, payload.pdf.byteOffset, payload.pdf.byteLength).toString('ascii', 0, 5) === '%PDF-'
  if (!snapshot && (!['export', 'preview', 'printer'].includes(mode) || !payload?.html?.trim())) {
    return { ok: false, reason: 'missing-preview', message: '没有可打印的内容' }
  }
  let printWindow, directory, outputPath
  try {
    if (mode === 'export' || snapshot) {
      const name = payload.documentPath ? path.basename(payload.documentPath) : sanitizeFileBaseName(payload.title)
      const folder = payload.documentPath ? path.dirname(payload.documentPath) : app.getPath('documents')
      const options = {
        title: payload.en ? 'Export PDF' : '导出 PDF',
        defaultPath: path.join(folder, name.replace(/\.(md|markdown|txt|tex)$/i, '') + (payload.tex ? '.preview.pdf' : '.pdf')),
        filters: [{ name: 'PDF', extensions: ['pdf'] }],
      }
      const result = await (parent ? dialog.showSaveDialog(parent, options) : dialog.showSaveDialog(options))
      if (result.canceled || !result.filePath) return { ok: false, reason: 'user-cancelled', message: '' }
      outputPath = result.filePath
      if (path.extname(outputPath).toLowerCase() !== '.pdf') {
        throw Error(payload.en ? 'Choose a .pdf file.' : '请选择扩展名为 .pdf 的文件')
      }
      if (snapshot) {
        await fs.writeFile(outputPath, payload.pdf)
        return { ok: true, outputPath, log: 'PDF' }
      }
    }
    printWindow = new BrowserWindow({
      show: false, width: 1280, height: 1600, parent,
      backgroundColor: getPrintTheme(payload.themeMode).background,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
    })
    const wc = printWindow.webContents
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    wc.on('will-navigate', event => event.preventDefault())
    directory = await fs.mkdtemp(path.join(app.getPath('temp'), 'mdtex-print-'))
    const tempHtmlPath = path.join(directory, 'print.html')
    await fs.writeFile(tempHtmlPath, buildPrintHtml(payload, await printStyles()), 'utf8')
    await printWindow.loadFile(tempHtmlPath)
    await waitForPrintAssets(printWindow)

    if (mode === 'printer') {
      return await new Promise((resolve, reject) => {
        wc.print({ silent: false, printBackground: true, pageSize: 'A4' }, (ok, message) => {
          if (ok) resolve({ ok: true, printed: true })
          else if (/cancel/i.test(message)) resolve({ ok: false, reason: 'user-cancelled', message: '' })
          else reject(Error(message || (payload.en ? 'Printing failed' : '打印失败')))
        })
      })
    }
    const pdf = await wc.printToPDF({ printBackground: true, preferCSSPageSize: true, pageSize: 'A4' })
    if (mode === 'preview') return { ok: true, pdf }
    await fs.writeFile(outputPath, pdf)
    return { ok: true, outputPath, log: 'PDF' }
  } catch (error) {
    return { ok: false, reason: 'print-failed', message: error instanceof Error ? error.message : String(error) }
  } finally {
    if (printWindow && !printWindow.isDestroyed()) printWindow.destroy()
    if (directory) await fs.rm(directory, { recursive: true, force: true, maxRetries: 3 })
  }
}

function registerIpcHandlers(host) {
  ipcMain.handle('window:minimize', (event) => {
    BrowserWindow.fromWebContents(event.sender)?.minimize()
  })

  ipcMain.handle('window:toggleMaximize', (event) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window) {
      return false
    }

    if (window.isMaximized()) {
      window.unmaximize()
    } else {
      window.maximize()
    }

    return window.isMaximized()
  })

  ipcMain.handle('window:isMaximized', (event) => {
    return BrowserWindow.fromWebContents(event.sender)?.isMaximized() ?? false
  })

  ipcMain.handle('window:close', (event) => {
    BrowserWindow.fromWebContents(event.sender)?.close()
  })

  ipcMain.on('document:paste', event => {
    if (event.senderFrame === event.sender.mainFrame) event.sender.paste()
  })
  ipcMain.on('document:draftImageBase', event => {
    event.returnValue = require('./markdownPaste.cjs').draftPath()
  })
  let imageActions
  ipcMain.handle('document:imageAction', async (event, id, documentPath, request) => {
    if (event.senderFrame !== event.sender.mainFrame) throw Error('无效的图片请求。')
    const tab = host?.markdownTab(event.sender, id)
    if (!tab || (tab.file || null) !== documentPath) throw Error('文稿已切换。')
    imageActions ??= require('./imageActions.cjs')
    return imageActions.run(host.window,event.sender,documentPath,request)
  })

  ipcMain.handle('document:pasteImage', async (event, id, documentPath, bytes) => {
    if (event.senderFrame !== event.sender.mainFrame) throw Error('无效的图片插入请求。')
    if (host) {
      const tab = host.markdownTab(event.sender,id)
      if (!tab || (tab.file || null) !== documentPath) throw Error('文稿已切换，请重新粘贴。')
    }
    if (documentPath && !/\.(?:md|markdown)$/i.test(documentPath)) throw Error('请在 Markdown 文稿中粘贴。')
    return require('./markdownPaste.cjs').saveImage(documentPath, bytes)
  })

  ipcMain.handle('document:chooseImage', async (event, documentPath) => {
    const parent = host?.window ?? BrowserWindow.fromWebContents(event.sender)
    if (!parent) return null
    const directory = documentPath ? path.dirname(documentPath) : undefined
    const result = await dialog.showOpenDialog(parent, {
      defaultPath: directory,
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'bmp', 'avif', 'ico'] }],
      properties: ['openFile'],
    })
    const file = result.filePaths[0]
    if (result.canceled || !file) return null
    const relative = directory && path.relative(directory, file)
    if (!relative || path.isAbsolute(relative)) return pathToFileURL(file).href
    // Angle brackets keep spaces and non-ASCII names readable in the source.
    return relative.split(path.sep).join('/').replace(/[%#&`]/g, encodeURIComponent)
  })

  ipcMain.handle('document:open', async () => {
    if (host) {host.choose();return null}
    const result = await dialog.showOpenDialog({
      title: 'Open Document',
      defaultPath: await getDefaultOpenPath(),
      filters: [
        { name: 'All Supported Formats', extensions: Array.from(OPENABLE_DOCUMENT_EXTENSIONS, extension => extension.slice(1)) },
        { name: 'Markdown', extensions: ['md', 'markdown'] },
        { name: 'LaTeX', extensions: ['tex'] },
        { name: 'Text', extensions: ['txt'] },
        { name: 'Word', extensions: ['docx'] },
        { name: '电子书', extensions: bookExtensions.map(ext=>ext.slice(1)) },
      ],
      properties: ['openFile', 'multiSelections'],
    })

    if (result.canceled || result.filePaths.length === 0) {
      return null
    }

    return readOpenableDocuments(result.filePaths)
  })

  ipcMain.handle('document:openPaths', async (_event, filePaths) => {
    if (!Array.isArray(filePaths) || filePaths.length === 0) {
      return []
    }

    return readOpenableDocuments(filePaths, host?.background?.(_event.sender))
  })

  ipcMain.handle('document:consumeExternalOpenPaths', () => consumeQueuedOpenFilePaths())

  ipcMain.handle('document:loadBundledDemo', async () => {
    const content = await fs.readFile(bundledDemoPath, 'utf8')
    return { path: bundledDemoPath, content }
  })

  ipcMain.handle('document:save', async (_event, payload) => {
    let filePath = payload.path
    const format = payload.format === 'tex' ? 'tex' : 'markdown'

    if (!filePath) {
      const result = await dialog.showSaveDialog({
        title: '保存文稿',
        defaultPath: await getDefaultSavePath(null, format, payload.draftName),
        filters:
          format === 'tex'
            ? [{ name: 'LaTeX', extensions: ['tex'] }]
            : [{ name: 'Markdown', extensions: ['md'] }],
      })

      if (result.canceled || !result.filePath) {
        return null
      }

      filePath = result.filePath
    }

    if (!payload.path && format === 'markdown' && payload.content.includes('assets/mdtex-')) {
      const images = require('./markdownPaste.cjs')
      await images.copyImages(images.draftPath(),filePath,payload.content)
    }
    const result = await saveDocumentAtomically(filePath, payload.content, payload.path ? payload.expectedContent : undefined)
    if (format === 'markdown' && imageActions) await imageActions.afterSave(_event.sender,filePath,payload.content)
    return result
  })

  ipcMain.handle('document:saveAs', async (_event, payload) => {
    const format = payload.format === 'tex' ? 'tex' : 'markdown'
    const result = await dialog.showSaveDialog({
      title: '另存为',
      defaultPath: await getDefaultSavePath(payload.path, format, payload.draftName),
      filters:
        format === 'tex'
          ? [{ name: 'LaTeX', extensions: ['tex'] }]
          : [{ name: 'Markdown', extensions: ['md'] }],
    })

    if (result.canceled || !result.filePath) {
      return null
    }

    if (format === 'markdown' && payload.content.includes('assets/mdtex-')) {
      const images = require('./markdownPaste.cjs')
      await images.copyImages(payload.path || images.draftPath(),result.filePath,payload.content)
    }
    return saveDocumentAtomically(result.filePath, payload.content)
  })

  ipcMain.handle('document:readTextFile', async (_event, payload) => {
    const filePath = resolveDocumentPath(payload.documentPath, payload.targetPath)
    const content = await fs.readFile(filePath, 'utf8')
    return { path: filePath, content }
  })

  ipcMain.handle('document:readBinaryFile', async (_event, payload) => {
    const filePath = resolveDocumentPath(payload.documentPath, payload.targetPath)
    const content = await fs.readFile(filePath)
    return { path: filePath, data: Uint8Array.from(content) }
  })

  ipcMain.handle('document:getPathInfo', async (_event, payload) =>
    getPathInfo(payload.documentPath, payload.targetPath),
  )

  ipcMain.handle('export:getToolStatus', async () => getExportToolStatus())

  ipcMain.handle('export:pdf', async (_event, payload) => {
    if (!payload.documentPath) {
      return {
        ok: false,
        reason: 'missing-document-path',
        message:
          'Save the Markdown document before exporting PDF so bibliography and media paths can be resolved.',
      }
    }

    const dependencies = await getExportToolStatus()
    if (
      !dependencies.pandoc.available ||
      !dependencies.pandocCrossref.available ||
      !dependencies.tectonic.available
    ) {
      return {
        ok: false,
        reason: 'missing-dependencies',
        message:
          'PDF export requires Pandoc, pandoc-crossref and Tectonic. Install the missing tools and try again.',
        dependencies,
      }
    }

    const documentDir = path.dirname(payload.documentPath)
    const defaultPdfPath = payload.documentPath.replace(/\.(md|markdown|txt)$/i, '.pdf')
    const result = await dialog.showSaveDialog({
      title: 'Export PDF',
      defaultPath: defaultPdfPath,
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    })

    if (result.canceled || !result.filePath) {
      return {
        ok: false,
        reason: 'user-cancelled',
        message: 'PDF export canceled.',
      }
    }

    const exportPlan = await preparePdfExport(payload.content, payload.documentPath)
    if (exportPlan.diagnostics.some((diagnostic) => diagnostic.severity === 'error')) {
      return {
        ok: false,
        reason: 'preflight-failed',
        message: 'PDF export is blocked until the document issues below are resolved.',
        diagnostics: exportPlan.diagnostics,
      }
    }

    const tempInputPath = path.join(
      documentDir,
      `.mdtex-export-${Date.now()}-${path.basename(payload.documentPath)}`,
    )

    const toolPaths = {
      pandoc: dependencies.pandoc.path,
      pandocCrossref: dependencies.pandocCrossref.path,
      tectonic: dependencies.tectonic.path,
    }

    const args = [
      tempInputPath,
      '--standalone',
      '--citeproc',
      '--filter',
      toolPaths.pandocCrossref,
      '--pdf-engine',
      toolPaths.tectonic,
      '--resource-path',
      documentDir,
      '--output',
      result.filePath,
    ]

    try {
      await fs.writeFile(tempInputPath, exportPlan.content, 'utf8')

      const { stdout, stderr } = await execFileAsync(toolPaths.pandoc, args, {
        cwd: documentDir,
        env: buildExportEnvironment(toolPaths),
        windowsHide: true,
        maxBuffer: 32 * 1024 * 1024,
      })

      return {
        ok: true,
        outputPath: result.filePath,
        log: [stdout, stderr].filter(Boolean).join('\n'),
        stdout,
        stderr,
        command: [toolPaths.pandoc, ...args].join(' '),
        diagnostics: [
          ...exportPlan.diagnostics,
          ...summarizeProcessOutput(stdout, stderr),
        ],
      }
    } catch (error) {
      return {
        ok: false,
        reason: 'export-failed',
        message: 'Pandoc PDF export failed.',
        details: error instanceof Error ? error.message : String(error),
        dependencies,
        stdout: error?.stdout ?? '',
        stderr: error?.stderr ?? '',
        command: [toolPaths.pandoc, ...args].join(' '),
        diagnostics: [
          ...exportPlan.diagnostics,
          ...summarizeProcessOutput(error?.stdout ?? '', error?.stderr ?? ''),
        ],
      }
    } finally {
      await fs.rm(tempInputPath, { force: true })
    }
  })

  ipcMain.handle('print:pdf', async (event, payload) => {
    if (payload?.tex) {
      payload.documentPath = host?.texPath?.(event.sender, payload.token) ?? null
    }
    return printPreviewToPdf(payload, host?.window)
  })
}

if (process.argv.includes('--mdtex-host')) {
  module.exports={registerIpcHandlers,getDefaultOpenPath,rememberOpenedDirectory,readOpenableDocuments}
} else {
const initialOpenFilePaths = collectOpenableDocumentPaths(process.argv, process.cwd())
const gotSingleInstanceLock = app.requestSingleInstanceLock()

if (!gotSingleInstanceLock) {
  app.exit(0)
} else {
  app.on('second-instance', (_event, commandLine, workingDirectory) => {
    const openFilePaths = collectOpenableDocumentPaths(commandLine, workingDirectory)
    if (openFilePaths.length > 0) {
      sendOpenFilePaths(openFilePaths)
      return
    }

    focusMainWindow()
  })

  app.on('open-file', (event, filePath) => {
    event.preventDefault()
    const openFilePaths = collectOpenableDocumentPaths([filePath], process.cwd())
    if (openFilePaths.length === 0) {
      return
    }

    if (app.isReady()) {
      sendOpenFilePaths(openFilePaths)
    } else {
      queueOpenFilePaths(openFilePaths)
    }
  })

  app.whenReady().then(() => {
    registerIpcHandlers()
    createWindow()

    if (initialOpenFilePaths.length > 0) {
      queueOpenFilePaths(initialOpenFilePaths)
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow()
      }
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
}
