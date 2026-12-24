import {modalOpen} from './lib/commands'
import {installPictures} from './lib/imageMenu'
import { disclosures, expanded, setExpanded, revealDisclosures } from './lib/markdownFolds'
import './lib/disclosures.css'
import { capture, restore, sourceView, keepPreviewPosition } from './lib/readingSync'
import { watchFormulas } from './lib/previewViewport'
import { attachSplit } from './lib/splitHandle'
import {prepareCitations} from './lib/citationRuntime'
import { preferences } from './lib/preferences'
import {

  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react'
import 'katex/dist/katex.min.css'
import {
  CodeEditor,
  type CodeEditorHandle,
  type EditorHistoryCache,
  type CodeEditorViewState,
} from './components/CodeEditor'
import { AppMenu, type AppMenuEditorCommandId } from './components/AppMenu'
import { AppIcon } from './components/AppIcon'
import { ScrollSyncControl } from './components/ScrollSyncControl'
import { currentPalette,themeName,showAppearance } from './lib/appearance'
import {dark} from './lib/palette'
import type {ThemeMode} from './lib/themes'
import {flushSync} from 'react-dom'
import {extensions as DROP_OPENABLE_EXTENSIONS, isReader} from './lib/formats'
import { installBar, paintLock, paintSource } from './lib/documentBar'
import {reviewing,reviewInfo,reviewSlot,reviewSnapshot} from './lib/reviewSlot'
import {desk,type PaneState} from './desk'
import { DEFAULT_DOCUMENT } from './defaultDocument'
import type { DocumentFormat } from './lib/documentFormat'
import { detectDocumentFormat, getDefaultUntitledName } from './lib/documentFormat'
import { parseSourceByFormat } from './lib/documentParser'
import { useTexProject } from './hooks/useTexProject'
import { useParsedDocument } from './hooks/useParsedDocument'
import { loadTexProject, normalizeTexPath, parseTexProject } from './lib/texProject'
import { renderMarkdown, renderMarkdownAsync, type PreviewDiagnostic, type PreviewUiText } from './lib/renderMarkdown'
import {
  UI_TEXT,
  LANGUAGE_STORAGE_KEY,
  getStoredLanguageMode,
  type LanguageMode,
} from './lib/uiText'
import { validatePreviewImages } from './lib/previewImages'
import { buildTexFigure, TEX_COMMAND_WRAPPERS } from './lib/texCommands'
import { findPreviewAnchorTarget, findSourceAnchorForPreviewTarget, mapPreviewSourceRange, rankPreviewAnchors } from './lib/sourcePreviewNavigation'
import { SourceCodePreview } from './components/SourceCodePreview'
import { TextInputDialog } from './components/TextInputDialog'
import { updatePreviewDom } from './lib/previewDom'
import { createDocumentSaveQueue } from './lib/documentSaveQueue'
import { hasUnsavedChanges } from './lib/documentDirtyState'
import { chooseDocumentReopen } from './lib/documentReopen'
import { persistSessionRecovery, preventUnrecoverableUnload, type SessionRecoveryResult } from './lib/sessionRecovery'
import './App.css'
import './AppChrome.css'
import './Interaction.css'
import { useVisualEffects, usePresence } from './hooks/useVisualEffects'
import { useSelectionIndicators } from './hooks/useSelectionIndicators'
import { useContextMenu } from './hooks/useContextMenu'
import { motionEnabled } from './lib/visualEffects'

type ExportReport = {
  status: 'success' | 'error'
  summary: string
  details: string[]
}

type PdfOperationResult = MdtexPdfExportResult | MdtexPdfPrintResult

type WorkspaceMode = 'source' | 'writing' | 'reading'
type TexSourceViewMode = 'raw' | 'adapter' | 'diagnostics'
type PreviewPaneMode = 'preview' | 'diagnostics'
type EditorCommandId = AppMenuEditorCommandId

type EditorContextMenuState = {
  x: number
  y: number
}

type PreviewContextMenuState =
  | {
      kind: 'figure'
      x: number
      y: number
      href: string | null
      downloadName: string | null
      copyText: string | null
    }
  | {
      kind: 'equation'
      x: number
      y: number
      latex: string | null
    }
  | {
      kind: 'reference' | 'citation'
      x: number
      y: number
      href: string | null
      text: string
    }

type WindowDropState = {
  supportedCount: number
  totalCount: number
}

type DocumentViewState = {
  currentMode: WorkspaceMode
  source: {
    scrollSyncEnabled: boolean
    editor: CodeEditorViewState
    previewScrollTop: number
    previewPaneMode: PreviewPaneMode
    previewDiagnosticsScrollTop: number
    texViewMode: TexSourceViewMode
    adapterScrollTop: number
    diagnosticsScrollTop: number
  }
  writing: {
    editor: CodeEditorViewState
    previewPaneMode: PreviewPaneMode
    previewScrollTop: number
    previewDiagnosticsScrollTop: number
  }
  reading: {
    previewScrollTop: number
    previewPaneMode: PreviewPaneMode
    previewDiagnosticsScrollTop: number
  }
}

type DocumentTab = {
  locked?: boolean
  draftName?: string
  id: string
  format: DocumentFormat
  source: string
  documentPath: string | null
  resourceBasePath: string | null
  lastSavedSource: string
  exportReport: ExportReport | null
  viewState: DocumentViewState
}

type ActiveRuntimeSnapshot = {
  tabId: string
  mode: WorkspaceMode
  editorState: CodeEditorViewState | null
  rightPaneScrollTop: number | null
  sourceSubviewScrollTop: number | null
}

type TexSourceSubviewRestoreMode = 'saved' | 'preview-ratio'

const EMPTY_EDITOR_VIEW_STATE: CodeEditorViewState = {
  selection: null,
  scrollTop: 0,
}
const INITIAL_TAB_ID = 'initial-buffer'
const SESSION_STORAGE_KEY = 'mdtex-open-session-v1'
const DEFAULT_TEX_DOCUMENT = String.raw`\documentclass{article}
\begin{document}

\end{document}
`

type StoredSession = {
  activeTabId: string
  tabs: Array<{
    id: string
    format: DocumentFormat
    source: string
    documentPath: string | null
    resourceBasePath: string | null
    lastSavedSource: string
    viewState: DocumentViewState
    reviewData?:unknown
  }>
}

function cloneEditorViewState(state: CodeEditorViewState | null | undefined): CodeEditorViewState {
  return {
    selection: state?.selection
      ? {
          anchor: state.selection.anchor,
          head: state.selection.head,
        }
      : null,
    scrollTop: state?.scrollTop ?? 0,
  }
}

function createDocumentViewState(initialMode: WorkspaceMode = 'source'): DocumentViewState {
  return {
    currentMode: initialMode,
    source: {
      scrollSyncEnabled: true,
      editor: cloneEditorViewState(EMPTY_EDITOR_VIEW_STATE),
      previewScrollTop: 0,
      previewPaneMode: 'preview',
      previewDiagnosticsScrollTop: 0,
      texViewMode: 'raw',
      adapterScrollTop: 0,
      diagnosticsScrollTop: 0,
    },
    writing: {
      editor: cloneEditorViewState(EMPTY_EDITOR_VIEW_STATE),
      previewPaneMode: 'preview',
      previewScrollTop: 0,
      previewDiagnosticsScrollTop: 0,
    },
    reading: {
      previewScrollTop: 0,
      previewPaneMode: 'preview',
      previewDiagnosticsScrollTop: 0,
    },
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
}

function sanitizeNumber(value: unknown, fallback = 0) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function sanitizeWorkspaceMode(value: unknown): WorkspaceMode {
  return value === 'source' ? 'source' : 'writing'
}

function sanitizePreviewPaneMode(value: unknown): PreviewPaneMode {
  return value === 'diagnostics' ? 'diagnostics' : 'preview'
}

function sanitizeTexSourceViewMode(value: unknown): TexSourceViewMode {
  return value === 'diagnostics' ? value : 'raw'
}

function sanitizeEditorViewState(value: unknown): CodeEditorViewState {
  const record = asRecord(value)
  const selectionRecord = asRecord(record?.selection)
  const anchor = selectionRecord?.anchor
  const head = selectionRecord?.head

  return {
    selection:
      typeof anchor === 'number' && Number.isFinite(anchor) && typeof head === 'number' && Number.isFinite(head)
        ? { anchor, head }
        : null,
    scrollTop: sanitizeNumber(record?.scrollTop, 0),
  }
}

function sanitizeDocumentViewState(value: unknown): DocumentViewState {
  const record = asRecord(value)
  const currentMode = sanitizeWorkspaceMode(record?.currentMode)
  const sourceRecord = asRecord(record?.source)
  const writingRecord = asRecord(record?.writing)
  const readingRecord = asRecord(record?.reading)

  return {
    currentMode,
    source: {
      scrollSyncEnabled: sourceRecord?.scrollSyncEnabled !== false,
      editor: sanitizeEditorViewState(sourceRecord?.editor),
      previewScrollTop: sanitizeNumber(sourceRecord?.previewScrollTop, 0),
      previewPaneMode: sanitizePreviewPaneMode(sourceRecord?.previewPaneMode),
      previewDiagnosticsScrollTop: sanitizeNumber(sourceRecord?.previewDiagnosticsScrollTop, 0),
      texViewMode: sanitizeTexSourceViewMode(sourceRecord?.texViewMode),
      adapterScrollTop: sanitizeNumber(sourceRecord?.adapterScrollTop, 0),
      diagnosticsScrollTop: sanitizeNumber(sourceRecord?.diagnosticsScrollTop, 0),
    },
    writing: {
      editor: sanitizeEditorViewState(writingRecord?.editor),
      previewPaneMode: sanitizePreviewPaneMode(writingRecord?.previewPaneMode),
      previewScrollTop: sanitizeNumber(writingRecord?.previewScrollTop, 0),
      previewDiagnosticsScrollTop: sanitizeNumber(writingRecord?.previewDiagnosticsScrollTop, 0),
    },
    reading: {
      previewScrollTop: sanitizeNumber(readingRecord?.previewScrollTop, 0),
      previewPaneMode: sanitizePreviewPaneMode(readingRecord?.previewPaneMode),
      previewDiagnosticsScrollTop: sanitizeNumber(readingRecord?.previewDiagnosticsScrollTop, 0),
    },
  }
}

function createTabId(prefix = 'tab') {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function createDocumentTab(options: {
  id?: string
  format?: DocumentFormat
  source: string
  documentPath: string | null
  resourceBasePath: string | null
  lastSavedSource: string
  initialMode?: WorkspaceMode
  exportReport?: ExportReport | null
  viewState?: DocumentViewState
}): DocumentTab {
  return {
    id: options.id ?? createTabId(options.documentPath ? 'doc' : 'buffer'),
    format: options.format ?? detectDocumentFormat(options.documentPath),
    source: options.source,
    documentPath: options.documentPath,
    resourceBasePath: options.resourceBasePath,
    lastSavedSource: options.lastSavedSource,
    exportReport: options.exportReport ?? null,
    viewState: options.viewState ?? createDocumentViewState(options.initialMode ?? (options.format === 'tex' ? 'source' : 'writing')),
  }
}

function getStoredSession(): { tabs: DocumentTab[]; activeTabId: string; histories?:EditorHistoryCache } | null {
  if (typeof window === 'undefined') {
    return null
  }

  try {
    const rawSession = window.localStorage.getItem(SESSION_STORAGE_KEY)
    if (!rawSession) {
      return null
    }

    const parsed = asRecord(JSON.parse(rawSession))
    const rawTabs = Array.isArray(parsed?.tabs) ? parsed.tabs : []
    const nextTabs: DocumentTab[] = []
    const histories:EditorHistoryCache=new Map()
    const seenIds = new Set<string>()

    for (const rawTab of rawTabs) {
      const tabRecord = asRecord(rawTab)
      if (!tabRecord) {
        continue
      }

      const documentPath =
        typeof tabRecord.documentPath === 'string' && tabRecord.documentPath.trim()
          ? tabRecord.documentPath
          : null
      const resourceBasePath =
        typeof tabRecord.resourceBasePath === 'string' && tabRecord.resourceBasePath.trim()
          ? tabRecord.resourceBasePath
          : null
      const formatCandidate =
        tabRecord.format === 'tex' || tabRecord.format === 'markdown'
          ? tabRecord.format
          : detectDocumentFormat(documentPath ?? resourceBasePath)
      const source = typeof tabRecord.source === 'string' ? tabRecord.source : ''
      const lastSavedSource =
        typeof tabRecord.lastSavedSource === 'string' ? tabRecord.lastSavedSource : source

      if (desk && !hasUnsavedChanges(source, lastSavedSource)) continue

      let nextId =
        typeof tabRecord.id === 'string' && tabRecord.id.trim()
          ? tabRecord.id
          : createTabId(documentPath ? 'doc' : 'buffer')
      if (seenIds.has(nextId)) {
        nextId = createTabId(documentPath ? 'doc' : 'buffer')
      }
      seenIds.add(nextId)
      if(tabRecord.reviewData&&reviewSlot.recover){
        try{histories.set(nextId,reviewSlot.recover(source,tabRecord.reviewData))}
        catch{ /* Keep incompatible drafts as untitled copies, never overwrite their originals. */ }
      }
      const detached=!!tabRecord.reviewData&&!histories.has(nextId)

      nextTabs.push(
        createDocumentTab({
          id: nextId,
          format: formatCandidate,
          source,
          documentPath:detached?null:documentPath,
          resourceBasePath,
          lastSavedSource:detached?'':lastSavedSource,
          viewState: sanitizeDocumentViewState(tabRecord.viewState),
        }),
      )
    }

    if (nextTabs.length === 0) {
      return null
    }

    const requestedActiveId =
      typeof parsed?.activeTabId === 'string' && parsed.activeTabId.trim() ? parsed.activeTabId : nextTabs[0].id
    const activeTabId = nextTabs.some((tab) => tab.id === requestedActiveId)
      ? requestedActiveId
      : nextTabs.at(-1)?.id ?? nextTabs[0].id

    return {
      tabs: nextTabs,
      histories,
      activeTabId,
    }
  } catch {
    return null
  }
}

function createInitialWorkspaceState(initialMarkdown?:MdtexDocument) {
  const restoredSession = getStoredSession()
  if (restoredSession) {
    return restoredSession
  }
  if(initialMarkdown){
    const {path,content}=initialMarkdown
    const tab=createDocumentTab({format:'markdown',source:content,documentPath:path,resourceBasePath:path,lastSavedSource:content})
    return {tabs:[tab],activeTabId:tab.id}
  }

  return {
    tabs: [
      createDocumentTab({
        id: INITIAL_TAB_ID,
        format: 'markdown',
        source: DEFAULT_DOCUMENT,
        documentPath: null,
        resourceBasePath: null,
        lastSavedSource: DEFAULT_DOCUMENT,
      }),
    ],
    activeTabId: INITIAL_TAB_ID,
  }
}

function isDropOpenablePath(filePath: string) {
  const lowerPath = filePath.toLowerCase()
  return DROP_OPENABLE_EXTENSIONS.some((extension) => lowerPath.endsWith(extension))
}

function hasFileDrag(dataTransfer: DataTransfer | null) {
  return (
    Array.from(dataTransfer?.types ?? []).includes('Files') ||
    Array.from(dataTransfer?.items ?? []).some((item) => item.kind === 'file')
  )
}

function getDroppedDocumentPaths(dataTransfer: DataTransfer | null) {
  const seen = new Set<string>()
  const paths: string[] = []
  const pushPath = (candidatePath: string | null | undefined) => {
    if (!candidatePath) {
      return
    }

    const normalizedPath = candidatePath.trim().replace(/\//g, '\\')
    if (!normalizedPath) {
      return
    }

    const dedupeKey = normalizedPath.toLowerCase()
    if (seen.has(dedupeKey)) {
      return
    }

    seen.add(dedupeKey)
    paths.push(normalizedPath)
  }

  const fromFileUrl = (rawValue: string) => {
    try {
      const parsed = new URL(rawValue)
      if (parsed.protocol !== 'file:') {
        return null
      }

      const decodedPath = decodeURIComponent(parsed.pathname)
      return decodedPath.replace(/^\/([A-Za-z]:[\\/])/, '$1')
    } catch {
      return null
    }
  }

  for (const file of Array.from(dataTransfer?.files ?? [])) {
    pushPath((file as File & { path?: string }).path)
  }

  for (const type of ['text/uri-list', 'text/plain']) {
    const payload = dataTransfer?.getData(type)
    if (!payload) {
      continue
    }

    for (const line of payload.split(/\r?\n/)) {
      const candidate = line.trim()
      if (!candidate || candidate.startsWith('#')) {
        continue
      }

      if (/^file:/i.test(candidate)) {
        pushPath(fromFileUrl(candidate))
        continue
      }

      if (/^[A-Za-z]:[\\/]/.test(candidate) || /^\\\\/.test(candidate)) {
        pushPath(candidate)
      }
    }
  }

  return paths
}

function getDroppedFileCount(dataTransfer: DataTransfer | null) {
  const itemCount = Array.from(dataTransfer?.items ?? []).filter((item) => item.kind === 'file').length
  return itemCount || Array.from(dataTransfer?.files ?? []).length
}

function getTabFileName(tab: DocumentTab, languageMode: LanguageMode = 'en') {
  if (tab.documentPath) {
    return tab.documentPath.split(/[\\/]/).at(-1) ?? tab.documentPath
  }

  if (tab.resourceBasePath) {
    return `${tab.resourceBasePath.split(/[\\/]/).at(-1) ?? tab.resourceBasePath} ${UI_TEXT[languageMode].demoSuffix}`
  }

  return tab.draftName ?? (languageMode === 'zh' ? (tab.format === 'tex' ? '未命名.tex' : '未命名.md') : getDefaultUntitledName(tab.format))
}

function isAbsoluteFilesystemPath(value: string) {
  return /^(?:[A-Za-z]:[\\/]|\\\\|\/)/.test(value)
}

function formatExportDiagnostic(diagnostic: MdtexExportDiagnostic) {
  const segments = [`[${diagnostic.severity}]`, diagnostic.code]

  if (typeof diagnostic.line === 'number') {
    segments.push(`Line ${diagnostic.line}`)
  }

  segments.push(diagnostic.message)

  if (diagnostic.path) {
    segments.push(`Path: ${diagnostic.path}`)
  }

  return segments.join(' ')
}

function buildExportReport(result: PdfOperationResult, successSummary: string): ExportReport {
  if (result.ok) {
    const diagnosticDetails = (result.diagnostics ?? []).map(formatExportDiagnostic)
    const details = [
      `Output: ${result.outputPath}`,
      ...(result.command ? [`Command: ${result.command}`] : []),
      ...diagnosticDetails,
      ...((result.stderr ?? result.stdout ?? '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, 12)),
    ]

    return {
      status: 'success',
      summary: successSummary,
      details,
    }
  }

  if (result.reason === 'preflight-failed' && result.diagnostics?.length) {
    return {
      status: 'error',
      summary: result.message,
      details: result.diagnostics.map(formatExportDiagnostic),
    }
  }

  if (result.reason === 'missing-dependencies' && result.dependencies) {
    const details = [
      `pandoc: ${result.dependencies.pandoc.available ? 'available' : 'missing'} (${result.dependencies.pandoc.path ?? 'unresolved'})`,
      ...(result.dependencies.pandoc.error ? [result.dependencies.pandoc.error] : []),
      `pandoc-crossref: ${result.dependencies.pandocCrossref.available ? 'available' : 'missing'} (${result.dependencies.pandocCrossref.path ?? 'unresolved'})`,
      ...(result.dependencies.pandocCrossref.error ? [result.dependencies.pandocCrossref.error] : []),
      `tectonic: ${result.dependencies.tectonic.available ? 'available' : 'missing'} (${result.dependencies.tectonic.path ?? 'unresolved'})`,
      ...(result.dependencies.tectonic.error ? [result.dependencies.tectonic.error] : []),
    ]

    return {
      status: 'error',
      summary: result.message,
      details,
    }
  }

  const stderrLines = (result.stderr ?? result.details ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 20)

  return {
    status: 'error',
    summary: result.message,
    details: [
      ...(result.command ? [`Command: ${result.command}`] : []),
      ...((result.diagnostics ?? []).map(formatExportDiagnostic)),
      ...stderrLines,
    ],
  }
}

function getTexSourceSubviewScrollTop(viewState: DocumentViewState) {
  return viewState.source.texViewMode === 'adapter'
    ? viewState.source.adapterScrollTop
    : viewState.source.texViewMode === 'diagnostics'
      ? viewState.source.diagnosticsScrollTop
      : 0
}

function getPreviewPaneMode(viewState: DocumentViewState, mode: WorkspaceMode): PreviewPaneMode {
  if (mode === 'source') {
    return viewState.source.previewPaneMode
  }

  if (mode === 'writing') {
    return viewState.writing.previewPaneMode
  }

  return viewState.reading.previewPaneMode
}

function getPreviewPaneScrollTop(viewState: DocumentViewState, mode: WorkspaceMode) {
  const paneMode = getPreviewPaneMode(viewState, mode)

  if (mode === 'source') {
    return paneMode === 'diagnostics'
      ? viewState.source.previewDiagnosticsScrollTop
      : viewState.source.previewScrollTop
  }

  if (mode === 'writing') {
    return paneMode === 'diagnostics'
      ? viewState.writing.previewDiagnosticsScrollTop
      : viewState.writing.previewScrollTop
  }

  return paneMode === 'diagnostics'
    ? viewState.reading.previewDiagnosticsScrollTop
    : viewState.reading.previewScrollTop
}

function shouldRestoreTexSourceSubview(tab: DocumentTab | null | undefined, mode?: WorkspaceMode) {
  if (!tab || tab.format !== 'tex') {
    return false
  }

  const effectiveMode = mode ?? tab.viewState.currentMode
  return effectiveMode === 'source' && tab.viewState.source.texViewMode !== 'raw'
}

function App({seed}:{seed?:{document?:MdtexDocument}}) {
  const [initialWorkspaceState] = useState(() => createInitialWorkspaceState(seed?.document))
  const editorHistoryCacheRef = useRef<EditorHistoryCache>(initialWorkspaceState.histories??new Map())
  useLayoutEffect(()=>{if(seed)delete seed.document},[seed])
  const [tabs, setTabs] = useState<DocumentTab[]>(initialWorkspaceState.tabs)
  const [activeTabId, setActiveTabId] = useState(initialWorkspaceState.activeTabId)
  const { effects, setEffects, animate } = useVisualEffects()
  const [themeLabel, setThemeLabel] = useState(themeName)
  const [themeMode, setThemeMode] = useState<ThemeMode>(()=>dark(currentPalette())?'slate':'ivory')
  const [languageMode, setLanguageMode] = useState<LanguageMode>(() => desk ? preferences().language : getStoredLanguageMode())
  useLayoutEffect(() => {
    if (!desk) return
    const update = () => {
      setLanguageMode(preferences().language)
      setEffects(preferences().effects)
    }
    update()
    window.addEventListener('preferences-changed', update)
    return () => window.removeEventListener('preferences-changed', update)
  }, [setEffects])
  const [isWindowMaximized, setIsWindowMaximized] = useState(false)
  const [disabledEditorCommands, setDisabledEditorCommands] = useState<string[]>([])
  const [editorContextMenu, setEditorContextMenu] = useState<EditorContextMenuState | null>(null)
  const [previewContextMenu, setPreviewContextMenu] = useState<PreviewContextMenuState | null>(null)
  const [previewInspectOpen, setPreviewInspectOpen] = useState(false)
  const [windowDropState, setWindowDropState] = useState<WindowDropState | null>(null)
  useEffect(() => {
    const dismiss = () => {
      setEditorContextMenu(null)
      setPreviewContextMenu(null)
      setPreviewInspectOpen(false)
    }
    window.addEventListener('mdtex-dismiss',dismiss)
    return () => window.removeEventListener('mdtex-dismiss',dismiss)
  }, [])
  const editorMenuPresence = usePresence(editorContextMenu, animate)
  const previewMenuPresence = usePresence(previewContextMenu, animate)
  useContextMenu(Boolean(editorContextMenu), '.editor-context-menu-shell', () => setEditorContextMenu(null))
  useContextMenu(Boolean(previewContextMenu), '.preview-context-menu', () => setPreviewContextMenu(null))
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const statusPresence = usePresence(statusMessage, animate)
  const inspectorPresence = usePresence(previewInspectOpen ? true : null, animate)
  const [sessionRecoveryError, setSessionRecoveryError] = useState<string | null>(null)
  const [documentOperationError, setDocumentOperationError] = useState<{ tabId: string; message: string } | null>(null)
  const [previewSource, setPreviewSource] = useState<{ tabId: string; source: string } | null>(null)
  const [sourceJump, setSourceJump] = useState<{ tabId: string; source: string; line: number } | null>(null)
  const handledSourceJumpRef = useRef<typeof sourceJump>(null)
  const sourceJumpAnimationRef = useRef<Animation | null>(null)
  const [reverseJump, setReverseJump] = useState<{ tabId: string; source: string; from: number; to: number } | null>(null)
  const handledReverseJumpRef = useRef<typeof reverseJump>(null)
  const [preview, setPreview] = useState<ReturnType<typeof renderMarkdown>>({
    html:'',diagnostics:[],stats:{equations:0,figures:0,tables:0,crossReferences:0,citations:0,bibliographyEntries:0}
  })
  const [resolvedBibliographyFiles, setResolvedBibliographyFiles] = useState<MdtexResolvedTextFile[]>([])
  const [resolvedCslFile, setResolvedCslFile] = useState<MdtexResolvedTextFile | null>(null)
  const [resourceDiagnostics, setResourceDiagnostics] = useState<PreviewDiagnostic[]>([])
  const [resourceRefreshRevision, setResourceRefreshRevision] = useState(0)
  const preparingPrint = useRef(false)
  useEffect(() => () => {
    document.querySelector<HTMLDialogElement>('#md-print')?.close()
  }, [activeTabId])

  const bibliographyCacheRef = useRef(new Map<string, MdtexResolvedTextFile>())
  const cslCacheRef = useRef(new Map<string, MdtexResolvedTextFile>())
  const tabsRef = useRef(tabs)
  const activeTabIdRef = useRef(activeTabId)
  const editorRef = useRef<CodeEditorHandle | null>(null)
  const sourceSubviewScrollRef = useRef<HTMLDivElement | null>(null)
  const previewScrollRef = useRef<HTMLDivElement | null>(null)
  const previewDocumentRef = useRef<HTMLDivElement | null>(null)
  const statusToastTimerRef = useRef<number | null>(null)
  const sessionPersistTimerRef = useRef<number | null>(null)
  const sourceCommitTimerRef = useRef<number | null>(null)
  const persistOpenSessionRef = useRef<() => SessionRecoveryResult>(() => ({ ok: true, hasUnsavedDrafts: false, error: null }))
  const windowDropDepthRef = useRef(0)
  const openDocumentPathsRef = useRef<(paths: string[]) => Promise<void>>(async () => {})
  const pendingPreviewRestoreRef = useRef(false)
  const pendingSourceSubviewRestoreRef = useRef(false)
  const pendingSourceSubviewRestoreModeRef = useRef<TexSourceSubviewRestoreMode>('saved')
  const pendingEditorSourceRef = useRef<{ tabId: string; value: string } | null>(null)
  const externalOpenStartedRef = useRef(false)
  const saveDocumentQueueRef = useRef(createDocumentSaveQueue())

  useEffect(() => {
    tabsRef.current = tabs
  }, [tabs])

  useEffect(() => {
    activeTabIdRef.current = activeTabId
  }, [activeTabId])

  useEffect(() => {
    return () => {
      cancelScheduledSourceCommit()
    }
  }, [])

  function applyRuntimeSnapshotToTab(tab: DocumentTab, snapshot: ActiveRuntimeSnapshot | null) {
    if (!snapshot || tab.id !== snapshot.tabId) {
      return tab
    }

    if (snapshot.mode === 'source') {
      const nextSourcePreviewState =
        tab.viewState.source.previewPaneMode === 'diagnostics'
          ? {
              previewDiagnosticsScrollTop:
                snapshot.rightPaneScrollTop ?? tab.viewState.source.previewDiagnosticsScrollTop,
            }
          : {
              previewScrollTop: snapshot.rightPaneScrollTop ?? tab.viewState.source.previewScrollTop,
            }
      const nextSourceState =
        tab.format === 'tex'
          ? tab.viewState.source.texViewMode === 'adapter'
            ? {
                ...tab.viewState.source,
                editor: cloneEditorViewState(snapshot.editorState ?? tab.viewState.source.editor),
                ...nextSourcePreviewState,
                adapterScrollTop:
                  snapshot.sourceSubviewScrollTop ?? tab.viewState.source.adapterScrollTop,
              }
            : tab.viewState.source.texViewMode === 'diagnostics'
              ? {
                  ...tab.viewState.source,
                  editor: cloneEditorViewState(snapshot.editorState ?? tab.viewState.source.editor),
                  ...nextSourcePreviewState,
                  diagnosticsScrollTop:
                    snapshot.sourceSubviewScrollTop ?? tab.viewState.source.diagnosticsScrollTop,
                }
              : {
                  ...tab.viewState.source,
                  editor: cloneEditorViewState(snapshot.editorState ?? tab.viewState.source.editor),
                  ...nextSourcePreviewState,
                }
          : {
              ...tab.viewState.source,
              editor: cloneEditorViewState(snapshot.editorState ?? tab.viewState.source.editor),
              ...nextSourcePreviewState,
            }

      return {
        ...tab,
        viewState: {
          ...tab.viewState,
          source: nextSourceState,
        },
      }
    }

    if (snapshot.mode === 'writing') {
      return {
        ...tab,
        viewState: {
          ...tab.viewState,
          writing: {
            editor: cloneEditorViewState(snapshot.editorState ?? tab.viewState.writing.editor),
            previewPaneMode: tab.viewState.writing.previewPaneMode,
            previewScrollTop:
              tab.viewState.writing.previewPaneMode === 'diagnostics'
                ? tab.viewState.writing.previewScrollTop
                : snapshot.rightPaneScrollTop ?? tab.viewState.writing.previewScrollTop,
            previewDiagnosticsScrollTop:
              tab.viewState.writing.previewPaneMode === 'diagnostics'
                ? snapshot.rightPaneScrollTop ?? tab.viewState.writing.previewDiagnosticsScrollTop
                : tab.viewState.writing.previewDiagnosticsScrollTop,
          },
        },
      }
    }

    return {
      ...tab,
      viewState: {
        ...tab.viewState,
        reading: {
          previewPaneMode: tab.viewState.reading.previewPaneMode,
          previewScrollTop:
            tab.viewState.reading.previewPaneMode === 'diagnostics'
              ? tab.viewState.reading.previewScrollTop
              : snapshot.rightPaneScrollTop ?? tab.viewState.reading.previewScrollTop,
          previewDiagnosticsScrollTop:
            tab.viewState.reading.previewPaneMode === 'diagnostics'
              ? snapshot.rightPaneScrollTop ?? tab.viewState.reading.previewDiagnosticsScrollTop
              : tab.viewState.reading.previewDiagnosticsScrollTop,
        },
      },
    }
  }

  useLayoutEffect(() => {
    const sync=()=>{setThemeLabel(themeName());setThemeMode(dark(currentPalette())?'slate':'ivory')}
    window.addEventListener('mdtex-appearance',sync)
    return ()=>window.removeEventListener('mdtex-appearance',sync)
  },[])

  useEffect(() => {
    document.documentElement.lang = languageMode === 'zh' ? 'zh-CN' : 'en'
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, languageMode)
  }, [languageMode])

  useEffect(() => {
    if (sessionPersistTimerRef.current !== null) {
      window.clearTimeout(sessionPersistTimerRef.current)
    }

    sessionPersistTimerRef.current = window.setTimeout(() => {
      sessionPersistTimerRef.current = null
      persistOpenSessionRef.current()
    }, 250)

    return () => {
      if (sessionPersistTimerRef.current !== null) {
        window.clearTimeout(sessionPersistTimerRef.current)
        sessionPersistTimerRef.current = null
      }
    }
  }, [tabs, activeTabId])

  useEffect(() => {
    function handleBeforeUnload(event: BeforeUnloadEvent) {
      preventUnrecoverableUnload(event, persistOpenSessionRef.current())
    }

    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload)
    }
  }, [])

  useEffect(() => {
    if (!editorContextMenu) {
      return
    }

    function handlePointerDown(event: PointerEvent) {
      if (event.target instanceof Element && event.target.closest('.editor-context-menu-shell')) {
        return
      }
      setEditorContextMenu(null)
    }

    function handleScroll() {
      setEditorContextMenu(null)
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setEditorContextMenu(null)
      }
    }

    window.addEventListener('pointerdown', handlePointerDown)
    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('scroll', handleScroll, true)
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown)
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('scroll', handleScroll, true)
    }
  }, [editorContextMenu])

  useEffect(() => {
    if (!previewContextMenu && !previewInspectOpen) {
      return
    }

    function handlePointerDown(event: Event) {
      const target = event.target
      if (
        target instanceof HTMLElement &&
        target.closest(
          '.preview-inspector-popover, .preview-inspect-trigger, .preview-context-menu',
        )
      ) {
        return
      }

      setPreviewContextMenu(null)
      setPreviewInspectOpen(false)
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setPreviewContextMenu(null)
        setPreviewInspectOpen(false)
      }
    }

    window.addEventListener('pointerdown', handlePointerDown)
    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('scroll', handlePointerDown, true)
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown)
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('scroll', handlePointerDown, true)
    }
  }, [previewContextMenu, previewInspectOpen])

  const activeTab = useMemo(
    () => tabs.find((tab) => tab.id === activeTabId) ?? tabs[0] ?? null,
    [activeTabId, tabs],
  )

  useEffect(() => {
    const openIds = new Set(tabs.map(tab => tab.id))
    for (const id of editorHistoryCacheRef.current.keys()) {
      if (!openIds.has(id)) editorHistoryCacheRef.current.delete(id)
    }
  }, [tabs])

  const workspaceMode = activeTab?.viewState.currentMode ?? 'source'
  const ui = UI_TEXT[languageMode]
  const documentFormat = activeTab?.format ?? 'markdown'
  const isTexDocument = documentFormat === 'tex'
  const isSourceMode = workspaceMode === 'source'
  const isWritingMode = workspaceMode === 'writing'
  const isReadingMode = workspaceMode === 'reading'
  const isTexSourceMode = isTexDocument && isSourceMode
  const isTexWritingMode = isWritingMode && isTexDocument
  const currentPreviewPaneMode = activeTab
    ? getPreviewPaneMode(activeTab.viewState, workspaceMode)
    : 'preview'
  const editorSurfaceMode = isSourceMode ? 'source' : 'writing'
  const source = activeTab?.source ?? ''
  const documentPath = activeTab?.documentPath ?? null
  const resourceBasePath = activeTab?.resourceBasePath ?? null
  const exportReport = activeTab?.exportReport ?? null
  const resolutionBasePath = documentPath ?? resourceBasePath
  const pictureTab = activeTab?.id
  const picturesLocked = !!activeTab?.locked
  useEffect(() => {
    if (!pictureTab || documentFormat !== 'markdown' || !editorRef.current) return
    return installPictures(pictureTab, documentPath, resolutionBasePath, picturesLocked, editorRef.current, setStatusMessage)
  }, [pictureTab, documentFormat, documentPath, resolutionBasePath, picturesLocked, workspaceMode])
  const isElectronBridgeReady = typeof window.mdtex !== 'undefined'
  const openTexFiles = useMemo(() => tabs.filter(tab => tab.format === 'tex' && tab.documentPath)
    .reverse() // Prefer the newly opened disk version over a preserved older draft.
    .map(tab => ({ path: tab.documentPath!, content: tab.source })), [tabs])
  const { project: texProject, pending: texProjectPending } = useTexProject(source, resolutionBasePath, isTexDocument, openTexFiles)
  const parseInput = useMemo(
    () => ({ source, format: documentFormat, project: texProject }),
    [documentFormat, source, texProject],
  )
  const { document: parsedDocument, pending: parserPending } = useParsedDocument(parseInput, !texProjectPending)
  const renderedDocument = parsedDocument
  const [foldRevision, setFoldRevision] = useState(0)
  const foldAnchor = useRef<{ key: string; top: number; focus: boolean; tab: string } | null>(null)
  const folding = useMemo(() => {
    if (isWritingMode || documentFormat !== 'markdown') return
    const unmatched = new Set<number>()
    const folds = disclosures(parsedDocument.body, unmatched)
    if (folds.length || unmatched.size) return { folds, unmatched, path: resolutionBasePath ?? activeTabId }
  }, [isWritingMode, documentFormat, parsedDocument.body, resolutionBasePath, activeTabId])
  useLayoutEffect(() => {
    const root = previewDocumentRef.current
    if (!folding || !root || currentPreviewPaneMode !== 'preview') return
    const { folds, path } = folding
    const reveal = (event: Event) => {
      const line = (event as CustomEvent<number>).detail - parsedDocument.bodyLineOffset - 1
      if (revealDisclosures(path, folds, line)) setFoldRevision(v => v + 1)
    }
    const toggle = (event: MouseEvent) => {
      const summary = event.target instanceof Element && event.target.closest('details.mdtex-disclosure > summary')
      if (!summary) return
      const fold = folds.find(f => f.key === summary.parentElement?.dataset.foldKey)
      if (!fold) return
      event.preventDefault()
      event.stopPropagation()
      foldAnchor.current = { key: fold.key, top: summary.getBoundingClientRect().top, focus: !event.detail, tab: activeTabId }
      setExpanded(path, fold, !expanded(path, fold))
      setFoldRevision(v => v + 1)
    }
    root.addEventListener('click', toggle)
    window.addEventListener('mdtex-reveal-line', reveal)
    return () => {
      root.removeEventListener('click', toggle)
      window.removeEventListener('mdtex-reveal-line', reveal)
    }
  }, [folding, currentPreviewPaneMode, parsedDocument.bodyLineOffset, activeTabId])
  const texSourceViewMode = activeTab?.viewState.source.texViewMode ?? 'raw'
  const isNavigableSourceMode = isSourceMode && (!isTexDocument || texSourceViewMode === 'raw')
  const texCompatibilityDebug = parsedDocument.compatibilityDebug
  const bibliographyTargetsKey = renderedDocument.metadata.bibliography.join('\u0001')
  const cslTarget = renderedDocument.metadata.csl ?? ''
  const bibliographyHintLine = renderedDocument.metadataLineHints.bibliography
  const cslHintLine = renderedDocument.metadataLineHints.csl
  const diagnosticCount = preview.diagnostics.length
  const fileName = activeTab
    ? getTabFileName(activeTab, languageMode)
    : getDefaultUntitledName('markdown')

  const previewUiText = useMemo<PreviewUiText>(
    () => ({
      openLabel: ui.openLabel,
      downloadLabel: ui.downloadLabel,
      copyLinkLabel: ui.copyLinkLabel,
      loadingPdfPreview: ui.loadingPdfPreview,
      figurePrefix: ui.figurePrefix,
      tablePrefix: ui.tablePrefix,
      equationPrefix: ui.equationPrefix,
      referencesLabel: ui.referencesLabel,
    }),
    [ui],
  )
  const editorInitialViewState = activeTab
    ? isSourceMode
      ? activeTab.viewState.source.editor
      : activeTab.viewState.writing.editor
    : EMPTY_EDITOR_VIEW_STATE

  useEffect(() => {
    document.title = fileName ? `${fileName} · ${ui.appName}` : ui.appName
  }, [fileName, ui.appName])

  useEffect(() => {
    document.querySelector<HTMLElement>('.document-strip-scroll .document-tab.active')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeTabId])

  useEffect(() => {
    const windowControls = window.mdtex?.windowControls
    if (!windowControls) {
      return undefined
    }

    void windowControls.isMaximized().then(setIsWindowMaximized).catch(() => {
      setIsWindowMaximized(false)
    })

    return windowControls.onMaximizedChange(setIsWindowMaximized)
  }, [])

  function updateTabState(tabId: string, updater: (tab: DocumentTab) => DocumentTab) {
    setTabs((previous) => previous.map((tab) => (tab.id === tabId ? updater(tab) : tab)))
  }

  function cancelScheduledSourceCommit() {
    if (sourceCommitTimerRef.current !== null) {
      window.clearTimeout(sourceCommitTimerRef.current)
      sourceCommitTimerRef.current = null
    }
  }

  function commitTabSource(tabId: string, nextSource: string) {
    const currentTab = tabsRef.current.find((tab) => tab.id === tabId)
    if (!currentTab || currentTab.source === nextSource) {
      return
    }

    setTabs((previous) =>
      previous.map((tab) =>
        tab.id === tabId && tab.source !== nextSource
          ? {
              ...tab,
              source: nextSource,
            }
          : tab,
      ),
    )
  }

  function getDraftSourceForTab(tabId: string) {
    // During a queued tab switch, the mounted editor still belongs to the
    // rendered tab, even if an open request already updated the active ref.
    if (tabId === activeTabIdRef.current && tabId === activeTabId) {
      const liveSource = editorRef.current?.getDocumentValue()
      if (typeof liveSource === 'string') {
        return liveSource
      }
    }

    const pendingSource = pendingEditorSourceRef.current
    return pendingSource?.tabId === tabId ? pendingSource.value : null
  }

  function getEffectiveTab(tab: DocumentTab | null | undefined) {
    if (!tab) {
      return null
    }

    const draftSource = getDraftSourceForTab(tab.id)
    if (draftSource === null || draftSource === tab.source) {
      return tab
    }

    return {
      ...tab,
      source: draftSource,
    }
  }

  function flushPendingEditorSource(tabId = activeTabIdRef.current) {
    if (!tabId) {
      return
    }

    const nextSource = getDraftSourceForTab(tabId)
    cancelScheduledSourceCommit()

    if (pendingEditorSourceRef.current?.tabId === tabId) {
      pendingEditorSourceRef.current = null
    }

    if (nextSource === null) {
      return
    }

    commitTabSource(tabId, nextSource)
  }

  function scheduleEditorSourceCommit(tabId: string, nextSource: string) {
    const currentTab = tabsRef.current.find((tab) => tab.id === tabId)
    if (currentTab && currentTab.source === nextSource) {
      pendingEditorSourceRef.current = null
      cancelScheduledSourceCommit()
      return
    }

    pendingEditorSourceRef.current = { tabId, value: nextSource }
    cancelScheduledSourceCommit()

    const commitDelay =
      currentTab?.viewState.currentMode === 'writing'
        ? 180
        : currentTab?.viewState.currentMode === 'source'
          ? 90
          : 150

    sourceCommitTimerRef.current = window.setTimeout(() => {
      sourceCommitTimerRef.current = null
      const pendingSource = pendingEditorSourceRef.current
      if (!pendingSource) {
        return
      }

      pendingEditorSourceRef.current = null
      commitTabSource(pendingSource.tabId, pendingSource.value)
    }, commitDelay)
  }

  function createFreshTab(sourceValue = '', format: DocumentFormat = 'markdown') {
    return createDocumentTab({
      format,
      source: sourceValue,
      documentPath: null,
      resourceBasePath: null,
      lastSavedSource: sourceValue,
    })
  }

  function applyOpenedDocuments(documents: MdtexDocument[], skippedCount = 0) {
    // An asynchronous open can finish after the user has resumed typing.
    const snapshot = captureActiveRuntimeState()
    const currentTabs = tabsRef.current.map(tab => getEffectiveTab(applyRuntimeSnapshotToTab(tab, snapshot)) ?? tab)
    rememberActiveRuntimeState()
    const workingTabs = [...currentTabs]
    const newTabs: DocumentTab[] = []
    const replacements = new Map<string, DocumentTab>()
    let nextActiveId = activeTabIdRef.current
    let reusedExisting = 0
    let refreshed = 0
    let preservedDrafts = 0

    for (const document of documents) {
      const decision = chooseDocumentReopen(workingTabs, document)
      if (decision.kind === 'reuse') {
        nextActiveId = decision.tab.id
        reusedExisting += 1
        continue
      }

      const nextTab = createDocumentTab({
        format: detectDocumentFormat(document.path),
        source: document.content,
        documentPath: document.path,
        resourceBasePath: document.path,
        lastSavedSource: document.content,
        // A new identity resets the editor's undo/cache state to the new disk
        // version, while retaining the user's mode, selection and scroll.
        ...(decision.kind === 'refresh' ? { viewState: decision.tab.viewState } : {}),
      })
      if (decision.kind === 'refresh') {
        const oldId = decision.tab.id
        const slot = workingTabs.findIndex(tab => tab.id === oldId)
        workingTabs[slot] = nextTab
        // A repeated path in one open batch may refresh a tab just created
        // by that batch. Keep the replacement tied to the original slot.
        const newSlot = newTabs.findIndex(tab => tab.id === oldId)
        if (newSlot >= 0) newTabs[newSlot] = nextTab
        else {
          const originalId = [...replacements].find(([, tab]) => tab.id === oldId)?.[0] ?? oldId
          replacements.set(originalId, nextTab)
        }
        refreshed += 1
      } else {
        newTabs.push(nextTab)
        workingTabs.push(nextTab)
        if (decision.preservesDraft) preservedDrafts += 1
      }
      nextActiveId = nextTab.id
    }

    if (newTabs.length > 0 || replacements.size > 0) {
      tabsRef.current = workingTabs
      setTabs((previous) => [...previous.map(tab => replacements.get(tab.id) ?? tab), ...newTabs])
    }

    if (nextActiveId) {
      const nextTab = workingTabs.find((tab) => tab.id === nextActiveId)
      pendingPreviewRestoreRef.current = (nextTab?.viewState.currentMode ?? 'source') !== 'writing'
      pendingSourceSubviewRestoreRef.current = shouldRestoreTexSourceSubview(nextTab)
      activeTabIdRef.current = nextActiveId
      setActiveTabId(nextActiveId)
    }

    if (documents.length > 0) {
      bibliographyCacheRef.current.clear()
      cslCacheRef.current.clear()
      setResourceRefreshRevision(value => value + 1)
      window.dispatchEvent(new Event('mdtex:reopen-document'))
    }
    if (preservedDrafts > 0) {
      setStatusMessage(languageMode === 'zh' ? '已打开磁盘新版，原标签页的未保存修改已保留。' : 'Opened the disk version; unsaved changes remain in the original tab.')
    } else if (refreshed > 0) {
      setStatusMessage(languageMode === 'zh' ? '已重新读取磁盘文件并刷新标签页。' : 'Reloaded the file from disk.')
    } else if (skippedCount > 0 && newTabs.length === 0 && reusedExisting === 0) {
      setStatusMessage(ui.dropUnsupported(skippedCount))
    }
  }

  function createNewDocument(format: DocumentFormat,template?:string) {
    rememberActiveRuntimeState()

    const templateSource = template || (format === 'tex' ? DEFAULT_TEX_DOCUMENT : '')
    const nextTab = createDocumentTab({
      format,
      source: templateSource,
      documentPath: null,
      resourceBasePath: null,
      lastSavedSource: '',
    })

    const used = new Set(tabsRef.current.filter(t => t.id !== INITIAL_TAB_ID).map(t => getTabFileName(t, languageMode)))
    const stem = languageMode === 'zh' ? '未命名' : 'untitled'
    const extension = format === 'tex' ? '.tex' : '.md'
    nextTab.draftName = stem + extension
    for (let n = 2; used.has(nextTab.draftName); n++) nextTab.draftName = stem + ' ' + n + extension
    pendingPreviewRestoreRef.current = nextTab.viewState.currentMode !== 'writing'
    pendingSourceSubviewRestoreRef.current = shouldRestoreTexSourceSubview(nextTab)

    setTabs((previous) => [...previous, nextTab])
    setActiveTabId(nextTab.id)
  }

  function closeOtherTabs() {
    const currentTab = tabsRef.current.find((tab) => tab.id === activeTabIdRef.current)
    if (!currentTab) {
      return
    }

    const tabsToClose = tabsRef.current.filter((tab) => tab.id !== currentTab.id)
    if (tabsToClose.length === 0) {
      return
    }

    const dirtyTabs = tabsToClose.filter((tab) => hasUnsavedChanges(tab.source, tab.lastSavedSource))
    if (
      dirtyTabs.length > 0 &&
      !window.confirm(ui.closeUnsavedOtherTabs(dirtyTabs.length))
    ) {
      return
    }

    rememberActiveRuntimeState()
    pendingPreviewRestoreRef.current = currentTab.viewState.currentMode !== 'writing'
    pendingSourceSubviewRestoreRef.current = shouldRestoreTexSourceSubview(currentTab)
    // Preserve the source/runtime updates queued by rememberActiveRuntimeState.
    setTabs((previous) => previous.filter((tab) => tab.id === currentTab.id))
    setActiveTabId(currentTab.id)
  }

  async function runEditorCommand(command: EditorCommandId) {
    const editor = editorRef.current
    if (!editor || !hasEditableEditorSurface) {
      setStatusMessage(ui.commandNeedsEditor)
      return
    }

    try {
      if (isTexDocument) {
        const wrapper = TEX_COMMAND_WRAPPERS[command]
        if (wrapper) {
          editor.wrapSelection(...wrapper)
          return
        }
        if (command === 'task-list' || command === 'heading-6') {
          setStatusMessage(languageMode === 'zh' ? '此操作暂不支持 LaTeX。' : 'This action is not supported for LaTeX yet.')
          return
        }
      }
      switch (command) {
        case 'undo':
          editor.undo()
          return
        case 'redo':
          editor.redo()
          return
        case 'select-all':
          editor.selectAll()
          return
        case 'bold':
          editor.wrapSelection('**', '**', 'bold text')
          return
        case 'italic':
          editor.wrapSelection('*', '*', 'italic text')
          return
        case 'inline-code':
          editor.wrapSelection('`', '`', 'code')
          return
        case 'paragraph':
          editor.setParagraph()
          return
        case 'heading-1':
          editor.setHeading(1)
          return
        case 'heading-2':
          editor.setHeading(2)
          return
        case 'heading-3':
          editor.setHeading(3)
          return
        case 'heading-4':
          editor.setHeading(4)
          return
        case 'heading-5':
          editor.setHeading(5)
          return
        case 'heading-6':
          editor.setHeading(6)
          return
        case 'blockquote':
          editor.toggleBlockquote()
          return
        case 'bullet-list':
          editor.toggleBulletList()
          return
        case 'ordered-list':
          editor.toggleOrderedList()
          return
        case 'task-list':
          editor.toggleTaskList()
          return
        case 'copy': {
          const selectedText = editor.getSelectedText()
          if (!selectedText) {
            return
          }

          await navigator.clipboard.writeText(selectedText)
          return
        }
        case 'cut': {
          const selectedText = editor.getSelectedText()
          if (!selectedText) {
            return
          }

          await navigator.clipboard.writeText(selectedText)
          editor.replaceSelection('', false)
          return
        }
        case 'paste':
        case 'paste-plain': {
          if (command === 'paste' && !isTexDocument && window.mdtex?.paste) {
            if (!activeTab?.locked) { editor.focus(); window.mdtex.paste() }
            return
          }
          const text = await navigator.clipboard.readText()
          if (!text) {
            return
          }

          editor.replaceSelection(text, false)
          return
        }
        case 'link':
          editor.wrapSelection(isTexDocument ? '\\href{https://}{' : '[', isTexDocument ? '}' : '](https://)', 'link text')
          return
        case 'insert-image': {
          if (isTexDocument) {
            editor.replaceSelection(buildTexFigure('./figure.png', ui.imageLabel), true)
            return
          }
          const target = window.mdtex ? await window.mdtex.chooseImage(resolutionBasePath) : './figure.png'
          if (target && activeTabIdRef.current === activeTabId && editorRef.current === editor) {
            editor.replaceSelection('![' + ui.imageLabel + '](<' + target + '>)', true)
          }
          return
        }
        case 'insert-table':
          editor.replaceSelection(
            '| Column 1 | Column 2 |\n| --- | --- |\n| Value | Value |',
            true,
          )
          return
        case 'insert-code-block':
          editor.wrapSelection('```text\n', '\n```', '')
          return
        case 'insert-formula-block':
          editor.wrapSelection('$$\n', '\n$$', '')
          return
        case 'insert-inline-formula':
          editor.wrapSelection('$', '$', 'formula')
          return
        case 'insert-citation':
          editor.wrapSelection(isTexDocument ? '\\cite{' : '[@', isTexDocument ? '}' : ']', 'key')
          return
        case 'insert-xref':
          editor.wrapSelection(isTexDocument ? '\\ref{' : '@', isTexDocument ? '}' : '', 'eq:label')
          return
        case 'insert-rule':
          editor.replaceSelection('\n---\n', false)
          return
        default:
          return
      }
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : String(error))
    }
  }

  function runEditorCommandAndClose(command: EditorCommandId) {
    const commandResult = runEditorCommand(command)
    setEditorContextMenu(null)
    void commandResult
  }

  function runEditorContextMenuCommand(
    command: EditorCommandId,
    event?: ReactMouseEvent<HTMLButtonElement>,
  ) {
    event?.preventDefault()
    event?.stopPropagation()
    const commandResult = runEditorCommand(command)
    setEditorContextMenu(null)
    void commandResult
  }

  function captureActiveRuntimeState(): ActiveRuntimeSnapshot | null {
    const currentTab = getEffectiveTab(tabsRef.current.find((tab) => tab.id === activeTabIdRef.current))
    if (!currentTab) {
      return null
    }

    const mode = currentTab.viewState.currentMode
    const hasRightPane = mode !== 'writing' || currentTab.format === 'tex'
    return {
      tabId: currentTab.id,
      mode,
      editorState:
        mode === 'reading' || (mode === 'source' && currentTab.format === 'tex' && currentTab.viewState.source.texViewMode !== 'raw')
          ? null
          : cloneEditorViewState(editorRef.current?.getViewState() ?? currentTab.viewState[mode].editor),
      rightPaneScrollTop:
        hasRightPane
          ? previewScrollRef.current?.scrollTop ?? getPreviewPaneScrollTop(currentTab.viewState, mode)
          : null,
      sourceSubviewScrollTop:
        mode === 'source' && currentTab.format === 'tex' && currentTab.viewState.source.texViewMode !== 'raw'
          ? sourceSubviewScrollRef.current?.scrollTop ?? getTexSourceSubviewScrollTop(currentTab.viewState)
          : null,
    }
  }

  function commitRuntimeSnapshot(snapshot: ActiveRuntimeSnapshot | null) {
    if (!snapshot) {
      return
    }

    setTabs((previous) => previous.map((tab) => applyRuntimeSnapshotToTab(tab, snapshot)))
  }

  function rememberActiveRuntimeState() {
    flushPendingEditorSource(activeTabIdRef.current)
    commitRuntimeSnapshot(captureActiveRuntimeState())
  }

  useEffect(() => {
    persistOpenSessionRef.current = () => {
      if (typeof window === 'undefined') {
        return { ok: true, hasUnsavedDrafts: false, error: null }
      }

      const snapshot = captureActiveRuntimeState()
      const sessionTabs = tabsRef.current.map((tab) => {
        const nextTab = getEffectiveTab(applyRuntimeSnapshotToTab(tab, snapshot)) ?? tab
        return {
          id: nextTab.id,
          format: nextTab.format,
          source: nextTab.source,
          documentPath: nextTab.documentPath,
          resourceBasePath: nextTab.resourceBasePath,
          lastSavedSource: nextTab.lastSavedSource,
          viewState: nextTab.viewState,
          reviewData:reviewSnapshot(nextTab.id===activeTabIdRef.current?editorRef.current?.imageView()?.state:editorHistoryCacheRef.current.get(nextTab.id)),
        }
      })

      const session: StoredSession = {
        activeTabId: activeTabIdRef.current,
        tabs: desk ? sessionTabs.filter(t => hasUnsavedChanges(t.source, t.lastSavedSource)) : sessionTabs,
      }

      const result = persistSessionRecovery(session, (serialized) =>
        window.localStorage.setItem(SESSION_STORAGE_KEY, serialized),
      )
      setSessionRecoveryError(result.error)
      return result
    }
  })

  useEffect(()=>{
    if(!desk)return
    const checkpoint=()=>{persistOpenSessionRef.current()}
    window.addEventListener('mdtex-review-changed',checkpoint)
    return ()=>window.removeEventListener('mdtex-review-changed',checkpoint)
  },[])
  async function openDocumentPaths(paths: string[]) {
    if (!window.mdtex) {
      setStatusMessage(ui.bridgeBrowserWarning)
      return
    }

    const requestedPaths = paths.filter(isDropOpenablePath)
    const unsupportedCount = Math.max(0, paths.length - requestedPaths.length)
    if (requestedPaths.length === 0) {
      setStatusMessage(ui.dropUnsupported(paths.length || 1))
      return
    }

    rememberActiveRuntimeState()
    setEditorContextMenu(null)
    setPreviewContextMenu(null)

    const documents = await window.mdtex.openDocumentPaths(requestedPaths)
    if (!documents || documents.length === 0) {
      if (!requestedPaths.some(isReader)) setStatusMessage(ui.dropUnsupported(requestedPaths.length))
      return
    }

    applyOpenedDocuments(documents, unsupportedCount)
  }

  useEffect(() => {
    openDocumentPathsRef.current = openDocumentPaths
  })

  useEffect(() => {
    const unsubscribe = window.mdtex?.onOpenDocumentPaths?.((paths) => {
      externalOpenStartedRef.current = true
      void openDocumentPathsRef.current(paths)
    })

    return () => {
      unsubscribe?.()
    }
  }, [])

  useEffect(() => {
    let cancelled = false

    async function consumeExternalOpenPaths() {
      const paths = await window.mdtex?.consumeExternalOpenPaths?.()
      if (!cancelled && paths && paths.length > 0) {
        externalOpenStartedRef.current = true
        await openDocumentPathsRef.current(paths)
      }
    }

    void consumeExternalOpenPaths()

    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    // The workspace preload owns file drops and consumes the drop event.
    // A second dragenter listener here would leave the shared editor covered.
    if (desk) return

    function showDropOverlay(dataTransfer: DataTransfer | null) {
      const droppedPaths = getDroppedDocumentPaths(dataTransfer)
      const supportedCount = droppedPaths.filter(isDropOpenablePath).length
      const fallbackCount = getDroppedFileCount(dataTransfer)

      if (supportedCount === 0 && fallbackCount === 0) {
        return false
      }

      setWindowDropState({
        supportedCount: supportedCount || fallbackCount,
        totalCount: droppedPaths.length || fallbackCount,
      })
      return true
    }

    function handleGlobalDragEnter(event: DragEvent) {
      if (!hasFileDrag(event.dataTransfer)) {
        return
      }

      event.preventDefault()
      event.stopPropagation()
      windowDropDepthRef.current += 1
      void showDropOverlay(event.dataTransfer)
    }

    function handleGlobalDragOver(event: DragEvent) {
      if (!hasFileDrag(event.dataTransfer)) {
        return
      }

      event.preventDefault()
      event.stopPropagation()
      event.dataTransfer!.dropEffect = 'copy'
      void showDropOverlay(event.dataTransfer)
    }

    function handleGlobalDragLeave(event: DragEvent) {
      if (!hasFileDrag(event.dataTransfer)) {
        return
      }

      event.preventDefault()
      event.stopPropagation()
      windowDropDepthRef.current = Math.max(0, windowDropDepthRef.current - 1)
      if (windowDropDepthRef.current === 0) {
        windowDropDepthRef.current = 0
        setWindowDropState(null)
      }
    }

    function handleGlobalDrop(event: DragEvent) {
      if (!hasFileDrag(event.dataTransfer)) {
        return
      }

      event.preventDefault()
      event.stopPropagation()

      const droppedPaths = getDroppedDocumentPaths(event.dataTransfer)
      windowDropDepthRef.current = 0
      setWindowDropState(null)
      void openDocumentPathsRef.current(droppedPaths)
    }

    window.addEventListener('dragenter', handleGlobalDragEnter, true)
    window.addEventListener('dragover', handleGlobalDragOver, true)
    window.addEventListener('dragleave', handleGlobalDragLeave, true)
    window.addEventListener('drop', handleGlobalDrop, true)

    return () => {
      window.removeEventListener('dragenter', handleGlobalDragEnter, true)
      window.removeEventListener('dragover', handleGlobalDragOver, true)
      window.removeEventListener('dragleave', handleGlobalDragLeave, true)
      window.removeEventListener('drop', handleGlobalDrop, true)
    }
  }, [])

  function switchWorkspaceMode(nextMode: WorkspaceMode) {
    const currentTab = getEffectiveTab(tabsRef.current.find((tab) => tab.id === activeTabIdRef.current))
    if (!currentTab || currentTab.viewState.currentMode === nextMode) {
      return
    }

    const view = sourceView()
    const linked = currentTab.format === 'markdown' && (nextMode === 'source' || nextMode === 'writing')
    if (linked && view) restore(view, capture(view))
    rememberActiveRuntimeState()
    pendingPreviewRestoreRef.current = nextMode !== 'writing' && !(linked && currentTab.viewState.source.scrollSyncEnabled)
    pendingSourceSubviewRestoreRef.current = shouldRestoreTexSourceSubview(currentTab, nextMode)

    updateTabState(currentTab.id, (tab) => ({
      ...tab,
      viewState: {
        ...tab.viewState,
        currentMode: nextMode,
        source: nextMode === 'source' ? { ...tab.viewState.source, previewPaneMode: 'preview' } : tab.viewState.source,
      },
    }))

  }

  function switchTexSourceViewMode(nextMode: TexSourceViewMode) {
    const currentTab = getEffectiveTab(tabsRef.current.find((tab) => tab.id === activeTabIdRef.current))
    if (!currentTab || currentTab.format !== 'tex' || currentTab.viewState.source.texViewMode === nextMode) {
      return
    }

    rememberActiveRuntimeState()
    pendingSourceSubviewRestoreRef.current = nextMode !== 'raw'
    pendingSourceSubviewRestoreModeRef.current =
      currentTab.viewState.source.texViewMode === 'raw' && nextMode !== 'raw'
        ? 'preview-ratio'
        : 'saved'

    updateTabState(currentTab.id, (tab) => ({
      ...tab,
      viewState: {
        ...tab.viewState,
        source: {
          ...tab.viewState.source,
          texViewMode: nextMode,
        },
      },
    }))
  }

  function switchPreviewPaneMode(nextMode: PreviewPaneMode) {
    const currentTab = getEffectiveTab(tabsRef.current.find((tab) => tab.id === activeTabIdRef.current))
    if (!currentTab) {
      return
    }

    const currentMode = currentTab.viewState.currentMode
    if (getPreviewPaneMode(currentTab.viewState, currentMode) === nextMode) {
      return
    }

    rememberActiveRuntimeState()
    pendingPreviewRestoreRef.current = true

    updateTabState(currentTab.id, (tab) => {
      if (currentMode === 'source') {
        return {
          ...tab,
          viewState: {
            ...tab.viewState,
            source: {
              ...tab.viewState.source,
              previewPaneMode: nextMode,
            },
          },
        }
      }

      if (currentMode === 'writing') {
        return {
          ...tab,
          viewState: {
            ...tab.viewState,
            writing: {
              ...tab.viewState.writing,
              previewPaneMode: nextMode,
            },
          },
        }
      }

      return {
        ...tab,
        viewState: {
          ...tab.viewState,
          reading: {
            ...tab.viewState.reading,
            previewPaneMode: nextMode,
          },
        },
      }
    })
  }

  function activateTab(nextTabId: string) {
    if (nextTabId === activeTabIdRef.current) {
      return
    }

    const nextTab = getEffectiveTab(tabsRef.current.find((tab) => tab.id === nextTabId))
    if (!nextTab) {
      return
    }

    rememberActiveRuntimeState()
    pendingPreviewRestoreRef.current = nextTab.viewState.currentMode !== 'writing'
    pendingSourceSubviewRestoreRef.current = shouldRestoreTexSourceSubview(nextTab)
    setActiveTabId(nextTabId)
  }

  async function openDocuments() {
    if(desk){desk.send('open');return}
    if (!window.mdtex) {
      setStatusMessage(ui.bridgeBrowserWarning)
      return
    }

    rememberActiveRuntimeState()
    const result = await window.mdtex.openDocuments()
    if (!result || result.length === 0) {
      return
    }

    applyOpenedDocuments(result)
  }

  function pendingReview(){
    if(!reviewing(editorRef.current?.imageView()?.state))return false
    setStatusMessage('请先接受或拒绝 AI 助手修改，再保存。')
    return true
  }
  async function saveDocument() {
    if(pendingReview())return
    const currentTab = getEffectiveTab(tabsRef.current.find((tab) => tab.id === activeTabIdRef.current))
    if (!currentTab) {
      return
    }

    if (!window.mdtex) {
      setStatusMessage(
        languageMode === 'zh'
          ? '请在 MDTeX 中保存文件。'
          : 'Open MDTeX to save files.',
      )
      return
    }

    try {
      const result = await saveDocumentQueueRef.current(currentTab.id, {
        path: currentTab.documentPath,
        content: currentTab.source,
        format: currentTab.format,
        expectedContent: currentTab.lastSavedSource,
        draftName: currentTab.draftName,
      }, false, window.mdtex)

      if (!result) return

      updateTabState(currentTab.id, (tab) => ({
        ...tab,
        format: detectDocumentFormat(result.path),
        documentPath: result.path,
        resourceBasePath: result.path,
        lastSavedSource: result.content,
      }))
      setDocumentOperationError(previous => previous?.tabId === currentTab.id ? null : previous)
    } catch (error) {
      setDocumentOperationError({ tabId: currentTab.id, message: `${getTabFileName(currentTab, languageMode)} — ${languageMode === 'zh' ? '保存失败，修改仍保留在编辑器中：' : 'Save failed; your edits are still in the editor: '}${error instanceof Error ? error.message : String(error)}` })
    }
  }

  async function saveDocumentAs() {
    if(pendingReview())return
    const currentTab = getEffectiveTab(tabsRef.current.find((tab) => tab.id === activeTabIdRef.current))
    if (!currentTab) {
      return
    }

    if (!window.mdtex) {
      setStatusMessage(
        languageMode === 'zh'
          ? '请在 MDTeX 中另存文件。'
          : 'Open MDTeX to use Save As.',
      )
      return
    }

    try {
      const result = await saveDocumentQueueRef.current(currentTab.id, {
        path: currentTab.documentPath,
        content: currentTab.source,
        format: currentTab.format,
        expectedContent: currentTab.lastSavedSource,
        draftName: currentTab.draftName,
      }, true, window.mdtex)

      if (!result) return

      updateTabState(currentTab.id, (tab) => ({
        ...tab,
        format: detectDocumentFormat(result.path),
        documentPath: result.path,
        resourceBasePath: result.path,
        lastSavedSource: result.content,
      }))
      setDocumentOperationError(previous => previous?.tabId === currentTab.id ? null : previous)
    } catch (error) {
      setDocumentOperationError({ tabId: currentTab.id, message: `${getTabFileName(currentTab, languageMode)} — ${languageMode === 'zh' ? '另存为失败，修改仍保留在编辑器中：' : 'Save As failed; your edits are still in the editor: '}${error instanceof Error ? error.message : String(error)}` })
    }
  }

  function exportPdf() {
    return printPdf('export')
  }

  async function printPdf(mode: 'preview' | 'export' = 'preview') {
    const currentTab = getEffectiveTab(tabsRef.current.find((tab) => tab.id === activeTabIdRef.current))
    if (!currentTab) {
      return
    }

    if (!window.mdtex?.printPdf) {
      setStatusMessage(ui.printPdfBridgeUnavailable)
      return
    }

    if (preparingPrint.current || document.querySelector('#md-print')) return
    const en = languageMode === 'en'
    preparingPrint.current = true
    setStatusMessage(mode === 'export' ? (en ? 'Exporting PDF…' : '正在导出 PDF…') : ui.printPdfPreparing)
    try {
      // Writing mode does not update the side preview. Build the print output
      // from this exact draft, with resources belonging to this document.
      const printBasePath = currentTab.documentPath ?? currentTab.resourceBasePath
      const readTextFile = window.mdtex.readTextFile
      const printDocument = currentTab.format === 'tex' && printBasePath
        ? parseTexProject(await loadTexProject({ path: printBasePath, content: currentTab.source }, async (entryPath, targetPath) => {
          const file = await readTextFile({ documentPath: entryPath, targetPath })
          const open = tabsRef.current.findLast(tab => tab.documentPath && normalizeTexPath(tab.documentPath) === normalizeTexPath(file.path))
          return open ? { path: file.path, content: getDraftSourceForTab(open.id) ?? open.source } : file
        }, async (entryPath, targetPath) => (await window.mdtex!.getPathInfo({ documentPath: entryPath, targetPath })).isFile))
        : parseSourceByFormat(currentTab.source, currentTab.format)
      const [bibliographyFiles, cslFile] = await Promise.all([
        Promise.all(printDocument.metadata.bibliography.map((targetPath) =>
          readTextFile({ documentPath: printBasePath, targetPath }),
        )),
        printDocument.metadata.csl
          ? readTextFile({ documentPath: printBasePath, targetPath: printDocument.metadata.csl })
          : Promise.resolve(null),
      ])
      if(bibliographyFiles.length||cslFile)await prepareCitations()
      const printPreview = renderMarkdown({
        parsedDocument: printDocument,
        documentPath: printBasePath,
        bibliographyFiles,
        cslFile,
        uiText: previewUiText,
      })
      if (!printPreview.html.trim()) {
        setStatusMessage(ui.printPdfPreviewMissing)
        return
      }
      const html = printPreview.html.includes('data-pdf-src')
        ? await (await import('./lib/pdfFigurePreview')).resolvePrintFigures(printPreview.html, printBasePath)
        : printPreview.html
      const payload: MdtexPdfPrintPayload = {
        documentPath: currentTab.documentPath,
        title: getTabFileName(currentTab, languageMode),
        html, mode, en, themeMode: 'paper',
      }
      const result = await window.mdtex.printPdf(payload)
      if (!result.ok) {
        setStatusMessage(result.reason === 'user-cancelled' ? null : result.message)
        return
      }
      if ('pdf' in result) {
        const {openPrintPreview} = await import('./lib/printPreview')
        setStatusMessage(null)
        if (activeTabIdRef.current === currentTab.id) await openPrintPreview(result.pdf, payload)
      } else if ('outputPath' in result) {
        const report = buildExportReport(result, ui.lastExportSucceeded)
        updateTabState(currentTab.id, tab => ({ ...tab, exportReport: report }))
        setStatusMessage(en ? 'Exported PDF to ' + result.outputPath : '已导出 PDF 到 ' + result.outputPath)
      }
    } catch (error) {
      setStatusMessage((en ? 'PDF failed: ' : 'PDF 生成失败：') + (error instanceof Error ? error.message : String(error)))
    } finally {
      preparingPrint.current = false
    }
  }

  function closeTab(tabId: string, approvedByHost=false) {
    const currentTabs = tabsRef.current
    const targetTab = getEffectiveTab(currentTabs.find((tab) => tab.id === tabId))
    if (!targetTab) {
      return
    }

    if (tabId === activeTabIdRef.current) {
      rememberActiveRuntimeState()
    }

    const isTabDirty = hasUnsavedChanges(targetTab.source, targetTab.lastSavedSource)
    if (isTabDirty && !approvedByHost) {
      const confirmed = window.confirm(
        ui.closeUnsavedTab(getTabFileName(targetTab, languageMode)),
      )
      if (!confirmed) {
        return
      }
    }

    const targetIndex = currentTabs.findIndex((tab) => tab.id === tabId)
    const replacementTab = currentTabs.slice(targetIndex+1).find(t=>!approvedByHost||t.id!=='initial-buffer'||t.documentPath||t.source)
      ?? currentTabs.slice(0,targetIndex).findLast(t=>!approvedByHost||t.id!=='initial-buffer'||t.documentPath||t.source) ?? null

    if (replacementTab) {
      pendingPreviewRestoreRef.current = replacementTab.viewState.currentMode !== 'writing'
      pendingSourceSubviewRestoreRef.current = shouldRestoreTexSourceSubview(replacementTab)
      setActiveTabId((previous) => (previous === tabId ? replacementTab.id : previous))
      setTabs((previous) => previous.filter((tab) => tab.id !== tabId))
      return
    }

    const freshTab = createFreshTab('')
    if(approvedByHost)freshTab.id=INITIAL_TAB_ID
    pendingPreviewRestoreRef.current = true
    pendingSourceSubviewRestoreRef.current = false
    setTabs([freshTab])
    setActiveTabId(freshTab.id)
  }

  // Export checks its own dependencies. Do not spawn tool processes on startup.



  useEffect(() => {
    let cancelled = false

    async function resolveExternalResources() {
      const bibliographyTargets = bibliographyTargetsKey ? bibliographyTargetsKey.split('\u0001') : []
      const bibliographyFiles: MdtexResolvedTextFile[] = []
      let cslFile: MdtexResolvedTextFile | null = null
      const nextDiagnostics: PreviewDiagnostic[] = []

      for (const bibliographyTarget of bibliographyTargets) {
        if (!window.mdtex) {
          nextDiagnostics.push({
            severity: 'warning',
            line: bibliographyHintLine,
            message:
              'Open MDTeX to read bibliography files.',
          })
          continue
        }

        if (!resolutionBasePath && !isAbsoluteFilesystemPath(bibliographyTarget)) {
          nextDiagnostics.push({
            severity: 'warning',
            line: bibliographyHintLine,
            message: `Save the document to resolve relative bibliography path \`${bibliographyTarget}\`.`,
          })
          continue
        }

        try {
          const resolvedKey =
            resolutionBasePath && !/^(?:[a-z]+:)?\/\//i.test(bibliographyTarget)
              ? window.mdtex.resolveAssetUrl(resolutionBasePath, bibliographyTarget)
              : bibliographyTarget

          const cached = bibliographyCacheRef.current.get(resolvedKey)
          if (cached) {
            bibliographyFiles.push(cached)
            continue
          }

          const file = await window.mdtex.readTextFile({
            documentPath: resolutionBasePath,
            targetPath: bibliographyTarget,
          })
          if (!cancelled) bibliographyCacheRef.current.set(resolvedKey || file.path, file)
          bibliographyFiles.push(file)
        } catch (error) {
          nextDiagnostics.push({
            severity: 'error',
            line: bibliographyHintLine,
            message: `Failed to read bibliography file \`${bibliographyTarget}\`: ${
              error instanceof Error ? error.message : String(error)
            }`,
          })
        }
      }

      if (cslTarget) {
        if (!window.mdtex) {
          nextDiagnostics.push({
            severity: 'warning',
            line: cslHintLine,
            message:
              'Open MDTeX to read the CSL style file.',
          })
        } else if (!resolutionBasePath && !isAbsoluteFilesystemPath(cslTarget)) {
          nextDiagnostics.push({
            severity: 'warning',
            line: cslHintLine,
            message: `Save the document to resolve relative CSL path \`${cslTarget}\`.`,
          })
        } else {
          try {
            const resolvedKey =
              resolutionBasePath && !/^(?:[a-z]+:)?\/\//i.test(cslTarget)
                ? window.mdtex.resolveAssetUrl(resolutionBasePath, cslTarget)
                : cslTarget

            const cached = cslCacheRef.current.get(resolvedKey)
            if (cached) {
              cslFile = cached
            } else {
              cslFile = await window.mdtex.readTextFile({
                documentPath: resolutionBasePath,
                targetPath: cslTarget,
              })
              if (!cancelled) cslCacheRef.current.set(resolvedKey || cslFile.path, cslFile)
            }
          } catch (error) {
            nextDiagnostics.push({
              severity: 'error',
              line: cslHintLine,
              message: `Failed to read CSL file \`${cslTarget}\`: ${
                error instanceof Error ? error.message : String(error)
              }`,
            })
          }
        }
      }

      if(!cancelled && (bibliographyFiles.length||cslFile)){
        try{await prepareCitations()}catch{
          nextDiagnostics.push({severity:'error',line:1,message:'引用引擎加载失败'})
          bibliographyFiles.length=0
          cslFile=null
        }
      }
      if (!cancelled) {
        setResolvedBibliographyFiles(bibliographyFiles)
        setResolvedCslFile(cslFile)
        setResourceDiagnostics(nextDiagnostics)
      }
    }

    void resolveExternalResources()

    return () => {
      cancelled = true
    }
  }, [bibliographyHintLine, bibliographyTargetsKey, cslHintLine, cslTarget, resolutionBasePath, resourceRefreshRevision])

  useEffect(() => {
    if (isWritingMode) {
      setPreviewSource(null)
      setPreview(old => old.html ? { ...old, html: '', blocks: undefined, formulas: undefined } : old)
      return
    }
    if (texProjectPending || parserPending) {
      return
    }

    const controller = new AbortController()

    // Publish text and equations before waiting for filesystem diagnostics.
    void renderMarkdownAsync({
      folding,
      parsedDocument: renderedDocument,
      documentPath: resolutionBasePath,
      bibliographyFiles: resolvedBibliographyFiles,
      cslFile: resolvedCslFile,
      externalDiagnostics: resourceDiagnostics,
      uiText: previewUiText,
    }, controller.signal).then(rendered => {
      if (controller.signal.aborted) return
      setPreview(rendered)
      setPreviewSource({ tabId: activeTabId, source })

    if (window.mdtex) {
      void validatePreviewImages({
        renderedDocument,
        resolutionBasePath,
        readPathInfo: window.mdtex.getPathInfo,
        signal: controller.signal,
      }).then((diagnostics) => {
        if (!controller.signal.aborted && diagnostics.length > 0) {
          setPreview({ ...rendered, diagnostics: [...rendered.diagnostics, ...diagnostics] })
        }
      })
    }
    }).catch(error => {
      if (controller.signal.aborted) return
      setPreview(previous => ({ ...previous, diagnostics: [...previous.diagnostics,
        { severity: 'error', line: 1, message: `Preview update failed: ${error instanceof Error ? error.message : String(error)}` }],
      }))
    })

    return () => controller.abort()
  }, [
    activeTabId,
    source,
    folding,
    foldRevision,
    isWritingMode,
    texProjectPending,
    parserPending,
    isTexDocument,
    renderedDocument,
    resolutionBasePath,
    resolvedBibliographyFiles,
    resolvedCslFile,
    resourceDiagnostics,
    previewUiText,
  ])

  useEffect(() => {
    if (!sourceJump || handledSourceJumpRef.current === sourceJump || !isNavigableSourceMode || sourceJump.tabId !== activeTabId || source !== sourceJump.source ||
        previewSource?.tabId !== sourceJump.tabId || previewSource.source !== sourceJump.source ||
        currentPreviewPaneMode !== 'preview') return

    const frame = requestAnimationFrame(() => {
      const root = previewDocumentRef.current
      const scroller = previewScrollRef.current
      if (!root || !scroller) return
      const anchors = rankPreviewAnchors(parsedDocument.previewAnchors ?? [], sourceJump.line)
      let target: HTMLElement | null = null
      for (const anchor of anchors) {
        target = findPreviewAnchorTarget(root, anchor.id)
        if (target) break
      }
      if (target) {
        pendingPreviewRestoreRef.current = false
        scroller.scrollTo({
          top: Math.max(0, scroller.scrollTop + target.getBoundingClientRect().top -
            scroller.getBoundingClientRect().top - scroller.clientHeight * 0.2),
          behavior: 'instant',
        })
        sourceJumpAnimationRef.current?.cancel()
        const accent = getComputedStyle(document.documentElement).getPropertyValue('--ui-accent').trim()
        const frame = { outline: `2px solid ${accent}`, outlineOffset: '3px' }
        sourceJumpAnimationRef.current = target.animate(
          motionEnabled() ? [frame, { outline: '2px solid transparent', outlineOffset: '3px' }] : [frame, frame],
          { duration: motionEnabled() ? 700 : 500, easing: 'ease-out', id: 'mdtex-source-jump' },
        )
      }
      handledSourceJumpRef.current = sourceJump
    })
    return () => cancelAnimationFrame(frame)
  }, [sourceJump, activeTabId, source, previewSource, preview.html, isNavigableSourceMode, currentPreviewPaneMode, parsedDocument])

  useEffect(() => {
    if (!activeTab || (isWritingMode && !isTexDocument) || !pendingPreviewRestoreRef.current) {
      return
    }

    const previewNode = previewScrollRef.current
    if (!previewNode) {
      return
    }

    const targetScrollTop = getPreviewPaneScrollTop(activeTab.viewState, workspaceMode)

    requestAnimationFrame(() => {
      if (previewScrollRef.current === previewNode) {
        previewNode.scrollTop = targetScrollTop
        pendingPreviewRestoreRef.current = false
      }
    })
  }, [activeTab, currentPreviewPaneMode, isTexDocument, isWritingMode, preview.html, workspaceMode])

  useLayoutEffect(() => {
    const root = previewDocumentRef.current
    if (!root) return
    updatePreviewDom(root, preview.html, preview.blocks)
    const anchor = foldAnchor.current
    foldAnchor.current = null
    if (anchor && anchor.tab === activeTabId && previewScrollRef.current) {
      const el = root.querySelector<HTMLElement>('[data-fold-key="' + anchor.key + '"] > summary')
      if (el) {
        const scroller = previewScrollRef.current
        scroller.scrollTop += el.getBoundingClientRect().top - anchor.top
        if (scroller.closest('.mdtex-scroll-linked')) keepPreviewPosition(scroller)
        if (anchor.focus) el.focus({ preventScroll: true })
      }
    }
    const toggleLayout = () => root.classList.toggle('long-preview',
      !document.hidden && (preview.blocks?.length ?? 0) > 320)
    toggleLayout()
    document.addEventListener('visibilitychange', toggleLayout)
    const stop = preview.formulas && watchFormulas(root, preview.formulas)
    return () => {
      document.removeEventListener('visibilitychange', toggleLayout)
      stop?.()
    }
  }, [activeTabId, workspaceMode, currentPreviewPaneMode, preview.html, preview.blocks, preview.formulas])

  useEffect(() => {
    if (currentPreviewPaneMode !== 'preview') {
      return
    }

    const previewDocumentNode = previewDocumentRef.current
    if (!previewDocumentNode) {
      return
    }

    let cancelled = false
    const frame = requestAnimationFrame(() => {
      if (!previewDocumentNode.querySelector('.mdtex-pdf-preview')) return
      void import('./lib/pdfFigurePreview').then(({ hydratePdfFigurePreviews }) => {
        if (cancelled || !previewDocumentNode.isConnected) return
        hydratePdfFigurePreviews({
          root: previewDocumentNode,
          documentPath: resolutionBasePath,
          uiText: {
            pdfFigureLabel: ui.pdfFigureLabel,
            pdfPreviewUnavailable: ui.pdfPreviewUnavailable,
          },
        })
      })
    })

    return () => {
      cancelled = true
      cancelAnimationFrame(frame)
    }
  // A mode/tab switch can replace the preview root without changing its HTML.
  // Hydrate the new placeholders even when the document itself is unchanged.
  }, [activeTabId, workspaceMode, currentPreviewPaneMode, preview.html, resolutionBasePath, ui.pdfFigureLabel, ui.pdfPreviewUnavailable])

  useEffect(() => {
    if (
      !activeTab ||
      !isTexSourceMode ||
      texSourceViewMode === 'raw' ||
      !pendingSourceSubviewRestoreRef.current
    ) {
      return
    }

    const sourceSubviewNode = sourceSubviewScrollRef.current
    if (!sourceSubviewNode) {
      return
    }

    const targetScrollTop =
      pendingSourceSubviewRestoreModeRef.current === 'preview-ratio'
        ? (() => {
            const previewNode = previewScrollRef.current
            if (!previewNode) {
              return 0
            }

            const previewScrollable = Math.max(
              previewNode.scrollHeight - previewNode.clientHeight,
              0,
            )
            const previewRatio =
              previewScrollable > 0 ? previewNode.scrollTop / previewScrollable : 0
            const sourceScrollable = Math.max(
              sourceSubviewNode.scrollHeight - sourceSubviewNode.clientHeight,
              0,
            )

            return previewRatio * sourceScrollable
          })()
        : texSourceViewMode === 'adapter'
          ? activeTab.viewState.source.adapterScrollTop
          : activeTab.viewState.source.diagnosticsScrollTop

    requestAnimationFrame(() => {
      if (sourceSubviewScrollRef.current === sourceSubviewNode) {
        sourceSubviewNode.scrollTop = targetScrollTop
        pendingSourceSubviewRestoreRef.current = false
        pendingSourceSubviewRestoreModeRef.current = 'saved'
      }
    })
  }, [activeTab, isTexSourceMode, preview.html, texSourceViewMode])

  const showEditorPanel = !isReadingMode
  const showPreviewPanel = !isWritingMode
  const hasEditableEditorSurface =
    showEditorPanel && !activeTab?.locked && !(isTexSourceMode && texSourceViewMode !== 'raw')
  const canRunSemanticCommands = hasEditableEditorSurface
  const unsupportedTexBlocks =
    texCompatibilityDebug?.blocks.filter((block) => block.unsupported) ?? []
  const previewStats = [
    { label: ui.metricEq, value: preview.stats.equations },
    { label: ui.metricFig, value: preview.stats.figures },
    { label: ui.metricTbl, value: preview.stats.tables },
    { label: ui.metricXref, value: preview.stats.crossReferences },
    { label: ui.metricCite, value: preview.stats.citations },
    { label: ui.metricBib, value: preview.stats.bibliographyEntries },
  ]
  if (isTexSourceMode) {
    previewStats.push({ label: ui.metricRaw, value: unsupportedTexBlocks.length })
  }
  const previewPanelLabel =
    currentPreviewPaneMode === 'diagnostics'
      ? ui.diagnosticsLabel
      : isReadingMode
        ? ui.readingLabel
        : isTexWritingMode
          ? ui.writingPreviewLabel
          : ui.previewLabel
  const previewPanelTitle =
    currentPreviewPaneMode === 'diagnostics'
      ? diagnosticCount === 0
        ? ui.noIssuesDetected
        : ui.reviewIssues
      : isTexSourceMode
        ? ui.translatedTexPreview
        : isReadingMode
          ? ui.renderedDocument
          : isTexWritingMode
            ? ui.translatedTexPreview
            : ui.liveRender

  const previewHeaderTools = diagnosticCount === 0 && currentPreviewPaneMode === 'preview' ? null : (
    <div className="panel-header-tools">
      <div className="preview-metrics">
        <div className="preview-inspector-shell">
          <button
            type="button"
            className={`status-pill preview-inspect-trigger ${previewInspectOpen ? 'active-toggle' : ''}`}
            onClick={(event) => {
              event.stopPropagation()
              setPreviewContextMenu(null)
              setPreviewInspectOpen((current) => !current)
            }}
            aria-expanded={previewInspectOpen}
            aria-haspopup="dialog"
          >
            {ui.inspectLabel}
            {diagnosticCount > 0 ? <span className="preview-inspect-count">{diagnosticCount}</span> : null}
          </button>
          {inspectorPresence.value ? (
            <div inert={inspectorPresence.closing} aria-hidden={inspectorPresence.closing || undefined} className={`preview-inspector-popover${inspectorPresence.closing ? ' is-closing' : ''}`} role="dialog" aria-label={ui.inspectLabel} onClick={(event) => event.stopPropagation()}>
              <div className="preview-inspector-stats">
                {previewStats.map((stat) => (
                  <span className="status-pill" key={stat.label}>
                    {stat.value} {stat.label}
                  </span>
                ))}
              </div>
              <div className="preview-inspector-actions">
                <button
                  type="button"
                  className={`status-pill ${currentPreviewPaneMode === 'preview' ? 'active-toggle' : ''}`}
                  onClick={() => {
                    switchPreviewPaneMode('preview')
                    setPreviewInspectOpen(false)
                  }}
                >
                  {ui.previewLabel}
                </button>
                <button
                  type="button"
                  className={
                    currentPreviewPaneMode === 'diagnostics' || diagnosticCount > 0
                      ? 'status-pill warning active-toggle'
                      : 'status-pill active-toggle'
                  }
                  onClick={() => {
                    switchPreviewPaneMode(
                      currentPreviewPaneMode === 'diagnostics' ? 'preview' : 'diagnostics',
                    )
                    setPreviewInspectOpen(false)
                  }}
                  aria-pressed={currentPreviewPaneMode === 'diagnostics'}
                >
                  {diagnosticCount} {ui.diagnosticsShort}
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )

  useSelectionIndicators(`${workspaceMode}:${texSourceViewMode}:${activeTabId}:${languageMode}`)
  useEffect(() => {
    if (!animate) return
    const node = document.querySelector('.workspace')
    const animation = node?.animate([{ opacity: 0.7 }, { opacity: 1 }], { duration: 140, easing: 'ease-out', id: 'mdtex-workspace' })
    return () => animation?.cancel()
  }, [workspaceMode, texSourceViewMode, animate])

  useEffect(() => {
    if (!previewInspectOpen) return
    const panel = document.querySelector<HTMLElement>('.preview-inspector-popover')
    panel?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true })
    return () => {
      if (panel?.contains(document.activeElement) || document.activeElement === document.body) document.querySelector<HTMLButtonElement>('.preview-inspect-trigger')?.focus({ preventScroll: true })
    }
  }, [previewInspectOpen])

  const sourceSubviewTools = isTexSourceMode ? (
    <div className="subview-switch" role="group" aria-label={ui.texSourceLeftPane}>
      <button
        type="button"
        className={texSourceViewMode === 'raw' ? 'active' : ''}
        aria-pressed={texSourceViewMode === 'raw'}
        onClick={() => switchTexSourceViewMode('raw')}
      >
        {ui.rawTeX}
      </button>
      
      <button
        type="button"
        className={texSourceViewMode === 'diagnostics' ? 'active' : ''}
        aria-pressed={texSourceViewMode === 'diagnostics'}
        onClick={() => switchTexSourceViewMode('diagnostics')}
      >
        {ui.diagnosticsLabel}
      </button>
    </div>
  ) : null


  function openEditorContextMenu(event: ReactMouseEvent<HTMLDivElement>) {
    if (!hasEditableEditorSurface) {
      return
    }

    event.preventDefault()
    event.stopPropagation()

    editorRef.current?.focusAtCoords(event.clientX, event.clientY)

    setDisabledEditorCommands(editorRef.current?.getDisabledCommands() ?? [])
    const menuWidth = 264
    const menuHeight = 300
    setEditorContextMenu({
      x: Math.min(event.clientX, Math.max(24, window.innerWidth - menuWidth - 24)),
      y: Math.min(event.clientY, Math.max(24, window.innerHeight - menuHeight - 24)),
    })
  }

  async function copyPreviewText(text: string, fallbackMessage: string) {
    if (!text) {
      setStatusMessage(fallbackMessage)
      return
    }

    try {
      await navigator.clipboard.writeText(text)
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : String(error))
    }
  }

  function openPreviewTarget(href: string | null) {
    if (!href) {
      setStatusMessage(ui.previewTargetUnavailable)
      return
    }

    if (href.startsWith('#')) {
      const targetId = href.slice(1)
      const targetNode = previewDocumentRef.current?.querySelector<HTMLElement>(`#${CSS.escape(targetId)}`)
      if (!targetNode) {
        setStatusMessage(ui.previewTargetMissing)
        return
      }

      targetNode.scrollIntoView({
        behavior: motionEnabled() ? 'smooth' : 'instant',
        block: 'center',
      })
      return
    }

    window.open(href, '_blank', 'noopener,noreferrer')
  }

  function triggerPreviewDownload(href: string | null, downloadName: string | null) {
    if (!href) {
      setStatusMessage(ui.downloadUnavailable)
      return
    }

    const link = document.createElement('a')
    link.href = href
    if (downloadName) {
      link.download = downloadName
    }
    link.rel = 'noreferrer'
    link.click()
  }

  function handlePreviewContextMenu(event: ReactMouseEvent<HTMLDivElement>) {
    const target = event.target
    if (!(target instanceof HTMLElement)) {
      return
    }

    const figure = target.closest<HTMLElement>('.mdtex-figure')
    if (figure) {
      event.preventDefault()
      event.stopPropagation()

      const openLink = figure.querySelector<HTMLAnchorElement>('.mdtex-figure-control[href]:not([download])')
      const downloadLink = figure.querySelector<HTMLAnchorElement>('.mdtex-figure-control[download]')
      const copyNode = figure.querySelector<HTMLElement>('[data-mdtex-action="copy-figure-source"]')
      setPreviewInspectOpen(false)
      setPreviewContextMenu({
        kind: 'figure',
        x: Math.min(event.clientX, Math.max(24, window.innerWidth - 276 - 24)),
        y: Math.min(event.clientY, Math.max(24, window.innerHeight - 224 - 24)),
        href: openLink?.href ?? null,
        downloadName: downloadLink?.getAttribute('download') ?? null,
        copyText: copyNode?.dataset.copyText ?? null,
      })
      return
    }

    const equation = target.closest<HTMLElement>('.mdtex-equation')
    if (equation) {
      event.preventDefault()
      event.stopPropagation()

      const latex =
        equation.querySelector('annotation')?.textContent?.trim() ??
        equation.querySelector('.katex-mathml annotation')?.textContent?.trim() ??
        null
      setPreviewInspectOpen(false)
      setPreviewContextMenu({
        kind: 'equation',
        x: Math.min(event.clientX, Math.max(24, window.innerWidth - 256 - 24)),
        y: Math.min(event.clientY, Math.max(24, window.innerHeight - 164 - 24)),
        latex,
      })
      return
    }

    const reference = target.closest<HTMLAnchorElement>('.mdtex-ref')
    if (reference) {
      event.preventDefault()
      event.stopPropagation()

      setPreviewInspectOpen(false)
      setPreviewContextMenu({
        kind: 'reference',
        x: Math.min(event.clientX, Math.max(24, window.innerWidth - 260 - 24)),
        y: Math.min(event.clientY, Math.max(24, window.innerHeight - 176 - 24)),
        href: reference.getAttribute('href'),
        text: reference.textContent?.trim() ?? '',
      })
      return
    }

    const citation = target.closest<HTMLElement>('.mdtex-citation')
    if (citation) {
      event.preventDefault()
      event.stopPropagation()

      const primaryLink = citation.querySelector<HTMLAnchorElement>('.mdtex-citation-link')
      setPreviewInspectOpen(false)
      setPreviewContextMenu({
        kind: 'citation',
        x: Math.min(event.clientX, Math.max(24, window.innerWidth - 260 - 24)),
        y: Math.min(event.clientY, Math.max(24, window.innerHeight - 176 - 24)),
        href: primaryLink?.getAttribute('href') ?? null,
        text: citation.textContent?.trim() ?? '',
      })
    }
  }

  const editorContextMenuNode = editorMenuPresence.value ? (
    <div
      className={`context-menu-layer${editorMenuPresence.closing ? ' is-closing' : ''}`}
      inert={editorMenuPresence.closing}
      aria-hidden={editorMenuPresence.closing || undefined}
      onClick={() => setEditorContextMenu(null)}
      onContextMenu={(event) => {
        event.preventDefault()
        setEditorContextMenu(null)
      }}
    >
      <div
        className="editor-context-menu-shell"
        style={{ left: editorMenuPresence.value.x, top: editorMenuPresence.value.y }}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="editor-context-menu">
          <div className="context-menu-grid">
            <button type="button" className="context-menu-icon" disabled={disabledEditorCommands.includes('undo')} aria-label={ui.undo} title={ui.undo} onMouseDown={(event) => event.preventDefault()} onClick={() => runEditorContextMenuCommand('undo')}>
              <AppIcon name="undo" size={16} />
            </button>
            <button type="button" className="context-menu-icon" disabled={disabledEditorCommands.includes('redo')} aria-label={ui.redo} title={ui.redo} onMouseDown={(event) => event.preventDefault()} onClick={() => runEditorContextMenuCommand('redo')}>
              <AppIcon name="redo" size={16} />
            </button>
            <button type="button" className="context-menu-icon" disabled={disabledEditorCommands.includes('copy')} aria-label={ui.copy} title={ui.copy} onMouseDown={(event) => event.preventDefault()} onClick={() => runEditorContextMenuCommand('copy')}>
              <AppIcon name="copy" size={16} />
            </button>
            <button type="button" className="context-menu-icon" aria-label={ui.paste} title={ui.paste} onMouseDown={(event) => event.preventDefault()} onClick={() => runEditorContextMenuCommand('paste')}>
              <AppIcon name="paste" size={16} />
            </button>
          </div>

          <button type="button" className="context-menu-row" disabled={disabledEditorCommands.includes('cut')} onMouseDown={(event) => event.preventDefault()} onClick={() => runEditorContextMenuCommand('cut')}>
            {ui.cut}
          </button>
          <button type="button" className="context-menu-row" disabled={disabledEditorCommands.includes('copy')} onMouseDown={(event) => event.preventDefault()} onClick={() => runEditorContextMenuCommand('copy')}>
            {ui.copy}
          </button>
          <button type="button" className="context-menu-row" onMouseDown={(event) => event.preventDefault()} onClick={() => runEditorContextMenuCommand('paste-plain')}>
            {ui.pastePlain}
          </button>

          <div className="context-menu-divider" />

          <div className="context-menu-grid">
            <button type="button" className="context-menu-icon" aria-label={ui.bold ?? 'Bold'} title={ui.bold ?? 'Bold'} onMouseDown={(event) => event.preventDefault()} onClick={() => runEditorContextMenuCommand('bold')}>
              <AppIcon name="bold" size={16} />
            </button>
            <button type="button" className="context-menu-icon" aria-label={ui.italic ?? 'Italic'} title={ui.italic ?? 'Italic'} onMouseDown={(event) => event.preventDefault()} onClick={() => runEditorContextMenuCommand('italic')}>
              <AppIcon name="italic" size={16} />
            </button>
            <button type="button" className="context-menu-icon" aria-label={ui.inlineCode ?? 'Inline code'} title={ui.inlineCode ?? 'Inline code'} onMouseDown={(event) => event.preventDefault()} onClick={() => runEditorContextMenuCommand('inline-code')}>
              <AppIcon name="source" size={16} />
            </button>
            <button type="button" className="context-menu-icon" aria-label={ui.insertLink} title={ui.insertLink} onMouseDown={(event) => event.preventDefault()} onClick={() => runEditorContextMenuCommand('link')}>
              <AppIcon name="link" size={16} />
            </button>
            <button type="button" className="context-menu-icon" aria-label={ui.quoteLabel} title={ui.quoteLabel} onMouseDown={(event) => event.preventDefault()} onClick={() => runEditorContextMenuCommand('blockquote')}>
              <AppIcon name="quote" size={16} />
            </button>
            <button type="button" className="context-menu-icon" aria-label={ui.bulletListLabel} title={ui.bulletListLabel} onMouseDown={(event) => event.preventDefault()} onClick={() => runEditorContextMenuCommand('bullet-list')}>
              <AppIcon name="bullet-list" size={16} />
            </button>
            <button type="button" className="context-menu-icon" aria-label={ui.orderedListLabel} title={ui.orderedListLabel} onMouseDown={(event) => event.preventDefault()} onClick={() => runEditorContextMenuCommand('ordered-list')}>
              <AppIcon name="ordered-list" size={16} />
            </button>
            {!isTexDocument && (
            <button type="button" className="context-menu-icon" aria-label={ui.taskListLabel} title={ui.taskListLabel} onMouseDown={(event) => event.preventDefault()} onClick={() => runEditorContextMenuCommand('task-list')}>
              <AppIcon name="task-list" size={16} />
            </button>
            )}
          </div>

          <div className="context-submenu-group">
            <button type="button" className="context-menu-row with-submenu">
              {ui.paragraphSection}
              <AppIcon name="chevron-right" size={15} />
            </button>
            <div className="context-submenu">
            <button type="button" className="context-menu-row" onMouseDown={(event) => event.preventDefault()} onClick={() => runEditorContextMenuCommand('paragraph')}>
              {ui.paragraphLabel}
            </button>
            <button type="button" className="context-menu-row" onMouseDown={(event) => event.preventDefault()} onClick={() => runEditorContextMenuCommand('heading-1')}>
              {ui.headingLabel(1)}
            </button>
            <button type="button" className="context-menu-row" onMouseDown={(event) => event.preventDefault()} onClick={() => runEditorContextMenuCommand('heading-2')}>
              {ui.headingLabel(2)}
            </button>
            <button type="button" className="context-menu-row" onMouseDown={(event) => event.preventDefault()} onClick={() => runEditorContextMenuCommand('heading-3')}>
              {ui.headingLabel(3)}
            </button>
            <button type="button" className="context-menu-row" onMouseDown={(event) => event.preventDefault()} onClick={() => runEditorContextMenuCommand('heading-4')}>
              {ui.headingLabel(4)}
            </button>
            <button type="button" className="context-menu-row" onMouseDown={(event) => event.preventDefault()} onClick={() => runEditorContextMenuCommand('heading-5')}>
              {ui.headingLabel(5)}
            </button>
            {!isTexDocument && (
            <button type="button" className="context-menu-row" onMouseDown={(event) => event.preventDefault()} onClick={() => runEditorContextMenuCommand('heading-6')}>
              {ui.headingLabel(6)}
            </button>
            )}
            </div>
          </div>

          <div className="context-submenu-group">
            <button type="button" className="context-menu-row with-submenu">
              {ui.insertSection}
              <AppIcon name="chevron-right" size={15} />
            </button>
            <div className="context-submenu">
            <button type="button" className="context-menu-row" onMouseDown={(event) => event.preventDefault()} onClick={() => runEditorContextMenuCommand('insert-image')}>
              {ui.imageLabel}
            </button>
            <button type="button" className="context-menu-row" onMouseDown={(event) => event.preventDefault()} onClick={() => runEditorContextMenuCommand('insert-table')}>
              {ui.tableLabel}
            </button>
            <button type="button" className="context-menu-row" onMouseDown={(event) => event.preventDefault()} onClick={() => runEditorContextMenuCommand('insert-code-block')}>
              {ui.codeBlockLabel}
            </button>
            <button type="button" className="context-menu-row" onMouseDown={(event) => event.preventDefault()} onClick={() => runEditorContextMenuCommand('insert-formula-block')}>
              {ui.formulaBlockLabel}
            </button>
            <button type="button" className="context-menu-row" onMouseDown={(event) => event.preventDefault()} onClick={() => runEditorContextMenuCommand('insert-inline-formula')}>
              {ui.inlineFormulaLabel}
            </button>
            <button type="button" className="context-menu-row" onMouseDown={(event) => event.preventDefault()} onClick={() => runEditorContextMenuCommand('insert-citation')}>
              {ui.citationLabel}
            </button>
            <button type="button" className="context-menu-row" onMouseDown={(event) => event.preventDefault()} onClick={() => runEditorContextMenuCommand('insert-xref')}>
              {ui.crossReferenceLabel}
            </button>
            <button type="button" className="context-menu-row" onMouseDown={(event) => event.preventDefault()} onClick={() => runEditorContextMenuCommand('insert-rule')}>
              {ui.horizontalRuleLabel}
            </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  ) : null

  const displayedPreviewMenu = previewMenuPresence.value
  const previewContextMenuNode = displayedPreviewMenu ? (
    <div
      className={`context-menu-layer${previewMenuPresence.closing ? ' is-closing' : ''}`}
      inert={previewMenuPresence.closing}
      aria-hidden={previewMenuPresence.closing || undefined}
      onClick={() => setPreviewContextMenu(null)}
      onContextMenu={(event) => {
        event.preventDefault()
        setPreviewContextMenu(null)
      }}
    >
      <div
        className="editor-context-menu preview-context-menu"
        style={{ left: displayedPreviewMenu.x, top: displayedPreviewMenu.y }}
        onClick={(event) => event.stopPropagation()}
      >
        {displayedPreviewMenu.kind === 'figure' ? (
          <>
            <button
              type="button"
              className="context-menu-row"
              onClick={() => {
                openPreviewTarget(displayedPreviewMenu.href)
                setPreviewContextMenu(null)
              }}
            >
              {ui.openLabel}
            </button>
            <button
              type="button"
              className="context-menu-row"
              onClick={() => {
                triggerPreviewDownload(displayedPreviewMenu.href, displayedPreviewMenu.downloadName)
                setPreviewContextMenu(null)
              }}
            >
              {ui.downloadLabel}
            </button>
            <button
              type="button"
              className="context-menu-row"
              onClick={() => {
                void copyPreviewText(
                  displayedPreviewMenu.copyText ?? '',
                  ui.figureSourceUnavailable,
                )
                setPreviewContextMenu(null)
              }}
            >
              {ui.copyLinkLabel}
            </button>
          </>
        ) : null}
        {displayedPreviewMenu.kind === 'equation' ? (
          <>
            <button
              type="button"
              className="context-menu-row"
              onClick={() => {
                void copyPreviewText(
                  displayedPreviewMenu.latex ?? '',
                  ui.equationLatexUnavailable,
                )
                setPreviewContextMenu(null)
              }}
            >
              {ui.copyLatexLabel}
            </button>
          </>
        ) : null}
        {displayedPreviewMenu.kind === 'reference' || displayedPreviewMenu.kind === 'citation' ? (
          <>
            <button
              type="button"
              className="context-menu-row"
              onClick={() => {
                openPreviewTarget(displayedPreviewMenu.href)
                setPreviewContextMenu(null)
              }}
            >
              {ui.jumpTargetLabel}
            </button>
            <button
              type="button"
              className="context-menu-row"
              onClick={() => {
                void copyPreviewText(
                  displayedPreviewMenu.text,
                  ui.copyUnavailable,
                )
                setPreviewContextMenu(null)
              }}
            >
              {ui.copyTextLabel}
            </button>
          </>
        ) : null}
      </div>
    </div>
  ) : null

  function handlePreviewDoubleClick(event: ReactMouseEvent<HTMLDivElement>) {
    const root = previewDocumentRef.current
    if (!activeTab || !root || !(event.target instanceof Node) ||
        previewSource?.tabId !== activeTab.id) return
    const marker = findSourceAnchorForPreviewTarget(root, event.target)
    if (!marker) return
    const originPath = marker.dataset.sourceFile
    if (originPath && resolutionBasePath && normalizeTexPath(originPath) !== normalizeTexPath(resolutionBasePath)) {
      const file = texProject?.files.find(file => normalizeTexPath(file.path) === normalizeTexPath(originPath))
      if (!file) return
      event.preventDefault()
      rememberActiveRuntimeState()
      const existing = tabsRef.current.find(tab => tab.documentPath && normalizeTexPath(tab.documentPath) === normalizeTexPath(originPath))
      const target = existing ?? createDocumentTab({ format: 'tex', source: file.content, documentPath: file.path,
        resourceBasePath: resolutionBasePath, lastSavedSource: file.content })
      const targetSource = getDraftSourceForTab(target.id) ?? target.source
      const range = mapPreviewSourceRange(file.content, targetSource,
        Number(marker.dataset.originalStart) || 1, Number(marker.dataset.originalEnd) || 1)
      if (!existing) setTabs(previous => [...previous, target])
      updateTabState(target.id, tab => ({ ...tab, viewState: { ...tab.viewState, currentMode: 'source',
        source: { ...tab.viewState.source, texViewMode: 'raw' } } }))
      setActiveTabId(target.id)
      setReverseJump({ tabId: target.id, source: targetSource, ...range })
      return
    }
    const firstLine = Number(marker.dataset.sourceStart)
    const lastLine = Number(marker.dataset.sourceEnd)
    if (!Number.isFinite(firstLine) || !Number.isFinite(lastLine)) return

    const latestSource = getDraftSourceForTab(activeTab.id) ?? source
    const range = mapPreviewSourceRange(previewSource.source, latestSource, firstLine, lastLine)
    event.preventDefault()
    flushPendingEditorSource(activeTab.id)
    rememberActiveRuntimeState()
    pendingSourceSubviewRestoreRef.current = false
    pendingPreviewRestoreRef.current = false
    updateTabState(activeTab.id, tab => ({
      ...tab,
      viewState: { ...tab.viewState, currentMode: 'source', source: { ...tab.viewState.source, texViewMode: 'raw' } },
    }))
    setReverseJump({ tabId: activeTab.id, source: latestSource, ...range })
  }

  useEffect(() => {
    if (!reverseJump || handledReverseJumpRef.current === reverseJump ||
        reverseJump.tabId !== activeTabId || !isNavigableSourceMode ||
        source !== reverseJump.source) return
    const frame = requestAnimationFrame(() => {
      const editor = editorRef.current
      if (!editor || editor.getDocumentValue() !== reverseJump.source.replace(/\r\n?/g, '\n')) return
      editor.selectSourceRange(reverseJump.from, reverseJump.to)
      handledReverseJumpRef.current = reverseJump
    })
    return () => cancelAnimationFrame(frame)
  }, [reverseJump, activeTabId, isNavigableSourceMode, source])

  function handlePreviewInteraction(event: ReactMouseEvent<HTMLDivElement>) {
    const target = event.target
    if (!(target instanceof HTMLElement)) {
      return
    }

    const actionNode = target.closest<HTMLElement>('[data-mdtex-action]')
    if (!actionNode) {
      return
    }

    const action = actionNode.dataset.mdtexAction
    if (action !== 'copy-figure-source') {
      return
    }

    event.preventDefault()
    event.stopPropagation()

    const copyText = actionNode.dataset.copyText
    if (!copyText) {
      setStatusMessage(ui.figureSourceUnavailable)
      return
    }

    void navigator.clipboard
      .writeText(copyText)
      .then(() => undefined)
      .catch((error) => {
        setStatusMessage(ui.copyFailed(error instanceof Error ? error.message : String(error)))
      })
  }

  const defaultPreviewContent = (
    <div className="panel-body preview-layout">
      <div
        className="preview-scroll"
        ref={previewScrollRef}
        onClick={handlePreviewInteraction}
        onContextMenu={handlePreviewContextMenu}
      >
        {!isElectronBridgeReady ? (
          <div className="bridge-warning">
            {ui.bridgeBrowserWarning}
          </div>
        ) : null}
        <div
          className="preview-document markdown-body"
          ref={previewDocumentRef}
          onDoubleClick={handlePreviewDoubleClick}

        />
      </div>
    </div>
  )

  const diagnosticsContent = (
    <div className="panel-body">
      <div className="preview-scroll diagnostics-panel">
        {diagnosticCount === 0 ? (
          <p className="diagnostics-empty">{ui.diagnosticsEmpty}</p>
        ) : (
          <ul className="diagnostics-list">
            {preview.diagnostics.map((diagnostic, index) => (
              <li className="diagnostic-item" key={`${diagnostic.line}-${diagnostic.message}-${index}`}>
                <span className={diagnostic.severity === 'error' ? 'diagnostic-badge error' : 'diagnostic-badge'}>
                  {diagnostic.severity === 'error' ? ui.severityError : ui.severityWarning}
                </span>
                <span className="diagnostic-line">{ui.lineLabel} {diagnostic.line}</span>
                <span className="diagnostic-message">{diagnostic.message}</span>
              </li>
            ))}
          </ul>
        )}
        {exportReport ? (
          <div className="export-report">
            <div className="diagnostics-header export-report-header">
              <div>
                <p className="panel-label">{ui.exportLabel}</p>
                <strong>{exportReport.summary}</strong>
              </div>
            </div>
            <ul className="export-report-list">
              {exportReport.details.map((detail, index) => (
                <li className="export-report-item" key={`${detail}-${index}`}>
                  <code>{detail}</code>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </div>
  )

  const texAdapterContent = (
    <div className="preview-scroll" ref={sourceSubviewScrollRef}>
      <section className="adapter-debug-document">
        <div className="adapter-debug-section">
          <p className="panel-label">{ui.translatedBody}</p>
          <SourceCodePreview source={texCompatibilityDebug?.translatedBody ?? parsedDocument.body} />
        </div>
        <div className="adapter-debug-grid">
          <section className="adapter-debug-section">
            <p className="panel-label">{ui.macros}</p>
            {texCompatibilityDebug?.macroNames.length ? (
              <ul className="adapter-debug-list">
                {texCompatibilityDebug.macroNames.map((macro) => (
                  <li key={macro}>
                    <code>{macro}</code>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="adapter-debug-empty">{ui.adapterEmptyMacros}</p>
            )}
          </section>
          <div className="adapter-debug-section">
            <p className="panel-label">{ui.labelMapping}</p>
            {texCompatibilityDebug?.normalizedLabels.length ? (
              <ul className="adapter-debug-list">
                {texCompatibilityDebug.normalizedLabels.map((entry) => (
                  <li key={`${entry.kind}:${entry.rawLabel}`}>
                    <code>{entry.rawLabel}</code>
                    <span>→</span>
                    <code>{entry.internalLabel}</code>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="adapter-debug-empty">{ui.adapterEmptyLabels}</p>
            )}
          </div>
        </div>
        <section className="adapter-debug-section">
          <p className="panel-label">{ui.translatedBlocks}</p>
          <ul className="adapter-block-list">
            {(texCompatibilityDebug?.blocks ?? []).map((block) => (
              <li className="adapter-block-item" key={block.id}>
                <div className="adapter-block-meta">
                  <span className="status-pill">{block.kind}</span>
                  <span className="diagnostic-line">
                    {ui.linesRange(block.sourceLineStart, block.sourceLineEnd)}
                  </span>
                </div>
                <strong>{block.summary.replace(/ · lines? \d+(?:-\d+)?/g, '')}</strong>
              </li>
            ))}
          </ul>
        </section>
      </section>
    </div>
  )

  const texDiagnosticsContent = (
    <div className="preview-scroll" ref={sourceSubviewScrollRef}>
      <section className="adapter-debug-document">
        <section className="adapter-debug-section">
          <p className="panel-label">{ui.unsupportedBlocks}</p>
          {unsupportedTexBlocks.length === 0 ? (
            <p className="adapter-debug-empty">{ui.adapterEmptyUnsupported}</p>
          ) : (
            <ul className="adapter-block-list">
              {unsupportedTexBlocks.map((block) => (
                <li className="adapter-block-item" key={block.id}>
                  <div className="adapter-block-meta">
                    <span className="status-pill warning">{block.environment ?? block.kind}</span>
                    <span className="diagnostic-line">
                      {ui.lineLabel} {block.sourceLineStart}-{block.sourceLineEnd}
                    </span>
                  </div>
                  <strong>{block.summary.replace(/ · lines? \d+(?:-\d+)?/g, '')}</strong>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="adapter-debug-section">
          <p className="panel-label">{ui.allDiagnostics}</p>
          {diagnosticCount === 0 ? (
            <p className="adapter-debug-empty">{ui.adapterEmptyDiagnostics}</p>
          ) : (
            <ul className="diagnostics-list adapter-diagnostics-list">
              {preview.diagnostics.map((diagnostic, index) => (
                <li className="diagnostic-item" key={`${diagnostic.line}-${diagnostic.message}-${index}`}>
                  <span className={diagnostic.severity === 'error' ? 'diagnostic-badge error' : 'diagnostic-badge'}>
                    {diagnostic.severity === 'error' ? ui.severityError : ui.severityWarning}
                  </span>
                  <span className="diagnostic-line">{ui.lineLabel} {diagnostic.line}</span>
                  <span className="diagnostic-message">{diagnostic.message}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </section>
    </div>
  )

  const previewPanelUsesHeader = false

  const previewPanel = (
    <article
      className={`panel preview-panel ${isReadingMode ? 'reading-panel' : ''} ${
        previewPanelUsesHeader ? '' : 'chrome-minimal-panel'
      }`}
    >
      <div className="floating-preview-tools">{previewHeaderTools}</div>
      {previewPanelUsesHeader ? (
        <div className="panel-header">
          <div>
            <p className="panel-label">{previewPanelLabel}</p>
            <strong>{previewPanelTitle}</strong>
          </div>
          {previewHeaderTools}
        </div>
      ) : null}
      {currentPreviewPaneMode === 'diagnostics' ? diagnosticsContent : defaultPreviewContent}
    </article>
  )

  useEffect(() => {
    if (!statusMessage) {
      return
    }

    if (statusToastTimerRef.current !== null) {
      window.clearTimeout(statusToastTimerRef.current)
    }

    // In-progress work remains visible until the operation reports its result.
    if (/^(正在|Preparing|Exporting|Printing)/i.test(statusMessage)) return
    statusToastTimerRef.current = window.setTimeout(() => {
      setStatusMessage(null)
      statusToastTimerRef.current = null
    }, Math.max(3200, Math.min(10000, statusMessage.length * 65)))

    return () => {
      if (statusToastTimerRef.current !== null) {
        window.clearTimeout(statusToastTimerRef.current)
        statusToastTimerRef.current = null
      }
    }
  }, [statusMessage])

  // Bind the document bar once. React replaces the active document without
  // replacing the header, so each action reads the current tab's handlers.
  const bar = useRef<{ save(): void; lock(): void; source(): void } | null>(null)
  useLayoutEffect(() => {
    bar.current = {
      save: () => void saveDocument(),
      lock: () => updateTabState(activeTabId, tab => ({ ...tab, locked: !tab.locked })),
      source: () => switchWorkspaceMode(isSourceMode ? 'writing' : 'source'),
    }
  })
  useLayoutEffect(() => {
    const host = document.querySelector<HTMLElement>('.pane .workspace.workspace-source')
    if (host && showPreviewPanel) return attachSplit(host)
  }, [isSourceMode, showPreviewPanel, activeTabId])
  useLayoutEffect(() => installBar(document.documentElement, {
    save: () => bar.current?.save(),
    lock: () => bar.current?.lock(),
    source: () => bar.current?.source(),
    measure: () => editorRef.current?.measure(),
    search: () => editorRef.current?.search(),
  }), [])
  useLayoutEffect(() => {
    paintLock(!!activeTab?.locked)
    paintSource(isSourceMode)
  }, [activeTab?.locked, isSourceMode])
  useEffect(() => {
    if (!desk || activeTab?.locked || activeTabId === INITIAL_TAB_ID) return
    if (!isWritingMode || !documentPath) editorRef.current?.focus()
  }, [activeTabId, activeTab?.locked, isWritingMode, documentPath])

  // Publish only metadata. Text, undo history and scroll snapshots stay with
  // the existing editing engine. Closing reads any debounced input directly.
  function paneState(live=false):PaneState{
    const items=tabsRef.current.map(tab=>live?getEffectiveTab(tab)??tab:tab)
      .filter(tab=>tab.id!==INITIAL_TAB_ID||tab.documentPath||tab.source)
      .map(tab=>({id:tab.id,name:getTabFileName(tab,languageMode),path:tab.documentPath,
        dirty:hasUnsavedChanges(tab.source,tab.lastSavedSource),locked:!!tab.locked,
        review:reviewInfo(tab.id===activeTabIdRef.current?editorRef.current?.imageView()?.state:editorHistoryCacheRef.current.get(tab.id))}))
    return {items,active:activeTabIdRef.current}
  }
  useLayoutEffect(()=>{
    if(!desk)return
    tabsRef.current=tabs
    activeTabIdRef.current=activeTabId
    const stop=desk.listen(async(action,value)=>{
      if(action==='agentBuffer'){
        const req=JSON.parse(value)
        const api=req.changes||req.review?await import('./lib/agentReview'):null
        const id=String(req.id)
        const tab=getEffectiveTab(tabsRef.current.find(t=>t.id===id))
        if(!tab||!tab.documentPath)throw Error('文稿已关闭')
        const live=id===activeTabIdRef.current
        const view=live?editorRef.current?.imageView():undefined
        if(live&&(!view||view.composing||id!==activeTabId))throw Error('请先完成输入')
        const state=view?.state??editorHistoryCacheRef.current.get(id)
        const text=tab.source.replace(/\r\n?/g,'\n')
        const locked=!!tab.locked||!!state?.readOnly
        if(!api)return {...paneState(true),buffer:{text,locked}}
        if(!state||(!req.review&&(locked||text!==req.expected))||(locked&&req.review&&!['inspect','jump','checkpoint'].includes(req.review.action)))throw Error('请检查文稿锁定状态并重读当前版本')
        const {tr,result}=api.textOperation(state,req,view??undefined)
        if(!tr)return {...paneState(true),buffer:result}
        if(view){
          view.dispatch(tr)
          flushSync(()=>flushPendingEditorSource(id))
        }else{
          editorHistoryCacheRef.current.set(id,tr.state)
          flushSync(()=>commitTabSource(id,tr.newDoc.toString()))
        }
        return {...paneState(true),buffer:result}
      }
      if(action==='diskUpdate'){
        const {id,text}=JSON.parse(value)
        const tab=getEffectiveTab(tabsRef.current.find(t=>t.id===id))
        const result=(disk:string)=>({...paneState(true),disk})
        if(!tab||id!==activeTabIdRef.current||!editorRef.current)return result('fallback')
        if(editorRef.current.composing())return result('pending')
        if(hasUnsavedChanges(tab.source,tab.lastSavedSource))return result('dirty')
        if(tab.lastSavedSource!==text){
          if(pendingEditorSourceRef.current?.tabId===id){
            cancelScheduledSourceCommit();pendingEditorSourceRef.current=null
          }
          flushSync(()=>updateTabState(id,t=>({...t,source:text,lastSavedSource:text})))
        }
        return result('applied')
      }
      if(action==='convertPrint')void printPdf()
      if(action==='convertSource'){
        const tab=getEffectiveTab(tabsRef.current.find(t=>t.id===value))
        if(!tab)throw Error('找不到文稿')
        return {items:[],active:'', text:tab.source}
      }
      if(action==='theme')showAppearance()
      if(action==='open'){
        const docs=await window.mdtex!.openDocumentPaths([value])
        if(!docs?.length)throw Error('无法打开 '+value)
        flushSync(()=>applyOpenedDocuments(docs))
      }
      if(action==='select')flushSync(()=>activateTab(value))
      if(action==='new')flushSync(()=>createNewDocument('markdown',value))
      if(action==='beginEditing')editorRef.current?.focus()
      if(action==='close')flushSync(()=>closeTab(value,true))
      if(action==='save'||action==='saveAs'){
        if(action==='saveAs')await saveDocumentAs()
        else await saveDocument()
        flushSync(()=>flushPendingEditorSource())
        await new Promise(resolve=>setTimeout(resolve,0))
      }
      if(action==='snapshot'||action==='flush')flushSync(()=>rememberActiveRuntimeState())
      if(action==='flush'||action==='close')persistOpenSessionRef.current()
      return paneState(true)
    })
    desk.publish(paneState())
    return stop
  })
  function handleFileShortcut(event: KeyboardEvent) {
    if (
      event.defaultPrevented || event.isComposing || event.keyCode===229 || event.repeat || event.altKey ||
      !(event.ctrlKey || event.metaKey) || modalOpen()
    ) return

    const key = event.key.toLowerCase()
    const action = key === 's' ? (event.shiftKey ? saveDocumentAs : saveDocument)
      : key === 'n' ? () => createNewDocument(event.shiftKey ? 'tex' : 'markdown')
      : !event.shiftKey && key === 'o' ? openDocuments
      : !event.shiftKey && key === 'w' ? () => closeTab(activeTabIdRef.current)
      : key === 'p' ? (event.shiftKey ? exportPdf : printPdf)
      : null
    if (!action) return

    event.preventDefault()
    event.stopPropagation()
    void (async () => {
      try {
        await action()
      } catch (error) {
        setStatusMessage(error instanceof Error ? error.message : String(error))
      }
    })()
  }

  useEffect(() => {
    // Refresh the handler with the current document callbacks after each render.
    // Capture runs before editor/browser defaults for the same key combination.
    window.addEventListener('keydown', handleFileShortcut, true)
    return () => window.removeEventListener('keydown', handleFileShortcut, true)
  })

  return (
    <div className="app-shell">
      <TextInputDialog languageMode={languageMode} />
      {editorContextMenuNode}
      {previewContextMenuNode}
      {windowDropState ? (
        <div className="window-drop-overlay" aria-hidden="true">
          <div className="window-drop-card">
            <strong>{ui.dropOpenTitle}</strong>
            <p>{ui.dropOpenCopy}</p>
            <span>{ui.dropOpenCount(windowDropState.supportedCount)}</span>
          </div>
        </div>
      ) : null}

      <header className="topbar app-titlebar">
        <div className="chrome-leading">
          <AppMenu
            ui={ui}
            activeTabId={activeTabId}
            canRunSemanticCommands={canRunSemanticCommands}
            currentPreviewPaneMode={currentPreviewPaneMode}
            documentFormat={documentFormat}
            isTexSourceMode={isTexSourceMode}
            languageMode={languageMode}
            texSourceViewMode={texSourceViewMode}
            themeLabel={themeLabel}
            themeMode={themeMode}
            getDisabledCommands={() => editorRef.current?.getDisabledCommands() ?? []}
            effectsMode={effects}
            onSetEffectsMode={setEffects}
            workspaceMode={workspaceMode}
            onCloseOtherTabs={desk ? ()=>desk?.send('others') : closeOtherTabs}
            onCloseTab={desk ? ()=>desk?.send('close') : closeTab}
            onCreateNewDocument={desk ? format=>desk?.send(format==='tex'?'newTex':'newMarkdown') : createNewDocument}
            onPrintPdf={printPdf}

            onOpenDocuments={openDocuments}
            onRunEditorCommand={runEditorCommandAndClose}
            onSaveDocument={saveDocument}
            onSaveDocumentAs={saveDocumentAs}
            onSetLanguageMode={setLanguageMode}

            onSwitchPreviewPaneMode={switchPreviewPaneMode}
            onSwitchTexSourceViewMode={switchTexSourceViewMode}
            onSwitchWorkspaceMode={switchWorkspaceMode}
          />
        </div>
        <nav className="document-strip titlebar-tabs" aria-label={ui.currentDocument}>
          <div className="document-strip-scroll" role="group" aria-label={ui.currentDocument}>
            {tabs.map((tab) => {
              const tabDirty = hasUnsavedChanges(tab.source, tab.lastSavedSource)
              const isActiveTab = tab.id === activeTabId

              return (
                <div className={`document-tab ${isActiveTab ? 'active' : ''}`} key={tab.id}>
                  <button
                    type="button"
                    className="document-tab-trigger"
                    onClick={() => activateTab(tab.id)}
                    aria-pressed={isActiveTab}
                    title={tab.documentPath ?? tab.resourceBasePath ?? getTabFileName(tab, languageMode)}
                  >
                    <AppIcon name={tab.format === 'tex' ? 'tex' : 'document'} />
                    <span className="document-tab-title">{getTabFileName(tab, languageMode)}</span>
                    {tabDirty ? <span className="document-tab-dirty" aria-label={ui.unsaved} /> : null}
                  </button>
                  <button
                    type="button"
                    className="document-tab-close"
                    onClick={(event) => {
                      event.stopPropagation()
                      closeTab(tab.id)
                    }}
                    aria-label={`${ui.closeLabel} ${getTabFileName(tab, languageMode)}`}
                  >
                    <AppIcon name="close" />
                  </button>
                </div>
              )
            })}
          </div>
        </nav>
        <div className="toolbar">
          <div className="document-tools" />
          <div className="window-controls" aria-label="Window controls">
            <button
              type="button"
              className="window-control"
              onClick={() => void window.mdtex?.windowControls?.minimize()}
              aria-label="Minimize"
            >
                <AppIcon name="minimize" />
            </button>
            <button
              type="button"
              className="window-control"
              onClick={() => void window.mdtex?.windowControls?.toggleMaximize()}
              aria-label={isWindowMaximized ? 'Restore' : 'Maximize'}
            >
                <AppIcon name={isWindowMaximized ? 'restore' : 'maximize'} />
            </button>
            <button
              type="button"
              className="window-control close"
              onClick={() => void window.mdtex?.windowControls?.close()}
              aria-label={ui.closeLabel}
            >
                <AppIcon name="close" />
            </button>
          </div>
        </div>
      </header>

      {sessionRecoveryError || documentOperationError ? (
        <div className="workspace-notices">
          {sessionRecoveryError ? (
            <div className="session-recovery-warning" role="alert" title={sessionRecoveryError}>
              <span>{languageMode === 'zh'
                ? '草稿恢复存储失败。未保存的修改无法保证在重启后恢复，请先保存文档。'
                : 'Draft recovery could not be saved. Unsaved edits may not survive a restart; save your documents before leaving.'}</span>
              <button type="button" onClick={() => persistOpenSessionRef.current()}>
                {languageMode === 'zh' ? '重试' : 'Retry'}
              </button>
            </div>
          ) : null}
          {documentOperationError ? (
            <div className="session-recovery-warning document-operation-error" role="alert">
              <span>{documentOperationError.message}</span>
              <button type="button" onClick={() => setDocumentOperationError(null)}>
                {languageMode === 'zh' ? '关闭提示' : 'Dismiss'}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      <section className={`workspace workspace-${workspaceMode}${isNavigableSourceMode && currentPreviewPaneMode === 'preview' && activeTab?.viewState.source.scrollSyncEnabled ? ' mdtex-scroll-linked' : ''}`}>
        {showEditorPanel ? (
          <article
            className={`panel editor-panel ${isWritingMode ? 'writing-panel chrome-minimal-panel' : ''} ${
              isSourceMode && !isTexSourceMode ? 'chrome-minimal-panel' : ''
            }`}
          >
            {isTexSourceMode ? (
              <div className="panel-header source-panel-header">
                <div>
                  <p className="panel-label">{ui.modeSource}</p>
                </div>
                <div className="panel-header-tools editor-panel-tools">
                  {sourceSubviewTools}
                </div>
              </div>
            ) : null}
            <div className="panel-body" onContextMenu={hasEditableEditorSurface ? openEditorContextMenu : undefined}>
              {activeTab && isTexSourceMode && texSourceViewMode === 'adapter'
                ? texAdapterContent
                : activeTab && isTexSourceMode && texSourceViewMode === 'diagnostics'
                  ? texDiagnosticsContent
                  : activeTab ? (
                <CodeEditor
                  key={activeTab.id}
                  ref={editorRef}
                  locked={activeTab.locked}
                  pastePath={documentPath}
                  onPasteFailure={message => setDocumentOperationError({tabId:activeTab.id,message})}
                  documentId={activeTab.id}
                  historyCache={editorHistoryCacheRef.current}
                  value={source}
                  onChange={(nextValue) => {
                    scheduleEditorSourceCommit(activeTab.id, nextValue)
                  }}
                  onSourceDoubleClick={isNavigableSourceMode ? (line) => {
                    const latestSource = getDraftSourceForTab(activeTab.id) ?? source
                    flushPendingEditorSource(activeTab.id)
                    switchPreviewPaneMode('preview')
                    pendingPreviewRestoreRef.current = false
                    if (folding && revealDisclosures(folding.path, folding.folds, line - parsedDocument.bodyLineOffset - 1))
                      setFoldRevision(v => v + 1)
                    setSourceJump({ tabId: activeTab.id, source: latestSource, line })
                  } : undefined}
                  bibliographyFiles={resolvedBibliographyFiles}
                  cslFile={resolvedCslFile}
                  assetBasePath={resolutionBasePath}
                  mode={editorSurfaceMode}
                  languageMode={languageMode}
                  documentFormat={documentFormat}
                  initialViewState={editorInitialViewState}
                />
              ) : null}
            </div>
          </article>
        ) : null}

        {showPreviewPanel ? previewPanel : null}
        {/* Bind after CodeEditor has created its scroll DOM in its mount effect. */}
        {activeTab && isNavigableSourceMode && currentPreviewPaneMode === 'preview' && previewSource && previewSource.tabId === activeTab.id ? (
          <ScrollSyncControl key={activeTab.id} preview={previewScrollRef}
            enabled={activeTab.viewState.source.scrollSyncEnabled}
            onEnabledChange={(enabled) => updateTabState(activeTab.id, tab => ({
              ...tab, viewState: { ...tab.viewState, source: { ...tab.viewState.source, scrollSyncEnabled: enabled } },
            }))}
            documentRoot={previewDocumentRef} rendered={preview.html} source={previewSource.source} language={languageMode} />
        ) : null}
      </section>

      {statusPresence.value ? (
        <div className={`status-toast${statusPresence.closing ? ' is-closing' : ''}`} role="status" aria-live="polite">
          {statusPresence.value}
        </div>
      ) : null}
    </div>
  )
}

export default App



