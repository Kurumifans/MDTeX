import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { parseTexDocumentSource } from '../src/lib/texDocumentAdapter.ts'
import { parseDocumentSource } from '../src/lib/documentMetadata.ts'
import { createDocumentSaveQueue } from '../src/lib/documentSaveQueue.ts'
import { hasUnsavedChanges } from '../src/lib/documentDirtyState.ts'
import { chooseDocumentReopen } from '../src/lib/documentReopen.ts'

// Run the production action handlers with a batched state setter and a fake
// desktop bridge. This exercises races without opening native file dialogs.
const source = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
const sourceFile = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
function action(name, dependencies) {
  let declaration
  function visit(node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) declaration = node
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  assert.ok(declaration, `Action ${name} exists`)
  const code = ts.transpileModule(declaration.getText(sourceFile), { compilerOptions: { target: ts.ScriptTarget.ES2023 } }).outputText
  return new Function(...Object.keys(dependencies), `${code}; return ${name}`)(...Object.values(dependencies))
}

function reopenHarness(initialTabs, liveSource) {
  let tabs = initialTabs
  let active = tabs[0].id
  const queued = [], messages = [], events = []
  const tabsRef = { current: tabs }, activeTabIdRef = { current: active }
  let nextId = 0
  const bibliographyCacheRef = { current: new Map([['refs.bib', 'stale bibliography']]) }
  const cslCacheRef = { current: new Map([['style.csl', 'stale style']]) }
  const apply = action('applyOpenedDocuments', {
    chooseDocumentReopen, tabsRef, activeTabIdRef,
    captureActiveRuntimeState: () => ({ tabId: active, cursor: 42 }),
    applyRuntimeSnapshotToTab: (tab, snapshot) => tab.id === snapshot.tabId
      ? { ...tab, viewState: { ...tab.viewState, cursor: snapshot.cursor } } : tab,
    getEffectiveTab: tab => tab.id === active && liveSource !== undefined ? { ...tab, source: liveSource } : tab,
    rememberActiveRuntimeState: () => {
      const capturedId = active
      queued.push(previous => previous.map(tab => tab.id === capturedId
        ? { ...tab, source: liveSource ?? tab.source, viewState: { ...tab.viewState, cursor: 42 } } : tab))
    },
    createDocumentTab: options => ({ id: `fresh-${++nextId}`, viewState: { currentMode: 'source' }, ...options }),
    detectDocumentFormat: () => 'tex',
    pendingPreviewRestoreRef: {}, pendingSourceSubviewRestoreRef: {}, shouldRestoreTexSourceSubview: () => false,
    setTabs: update => queued.push(update), setActiveTabId: id => { active = id },
    bibliographyCacheRef, cslCacheRef, setResourceRefreshRevision: () => {},
    window: { dispatchEvent: event => events.push(event.type) }, languageMode: 'zh',
    setStatusMessage: message => messages.push(message), ui: { dropUnsupported: () => 'unsupported' },
  })
  return {
    open(documents) {
      apply(documents)
      for (const update of queued.splice(0)) tabs = typeof update === 'function' ? update(tabs) : update
      tabsRef.current = tabs
      return { tabs, active, messages, events, bibliographyCache: bibliographyCacheRef.current, cslCache: cslCacheRef.current }
    },
  }
}

const diskTab = (id = 'old', source = 'old disk') => ({ id, source, lastSavedSource: source,
  documentPath: 'C:\\papers\\paper.tex', resourceBasePath: 'C:\\papers\\paper.tex', format: 'tex',
  viewState: { currentMode: 'reading' } })

test('reopening an externally edited clean file displays the disk version in the existing slot', () => {
  const harness = reopenHarness([diskTab(), { ...diskTab('other'), documentPath: 'other.tex' }])
  const result = harness.open([{ path: 'C:\\papers\\paper.tex', content: 'NEW DISK' }])
  assert.equal(result.tabs.length, 2)
  assert.equal(result.tabs[0].source, 'NEW DISK')
  assert.equal(result.tabs[0].lastSavedSource, 'NEW DISK')
  assert.equal(result.tabs[0].viewState.currentMode, 'reading')
  assert.equal(result.tabs[0].viewState.cursor, 42)
  assert.notEqual(result.tabs[0].id, 'old') // fresh editor history
  assert.equal(result.active, result.tabs[0].id)
  assert.equal(result.bibliographyCache.size, 0)
  assert.equal(result.cslCache.size, 0)
  assert.deepEqual(result.events, ['mdtex:reopen-document'])
})

test('reopening preserves the latest uncommitted draft and opens the disk version separately', () => {
  const result = reopenHarness([diskTab()], 'LIVE UNSAVED DRAFT').open([{ path: 'C:\\papers\\paper.tex', content: 'NEW DISK' }])
  assert.equal(result.tabs.length, 2)
  assert.equal(result.tabs[0].source, 'LIVE UNSAVED DRAFT')
  assert.equal(result.tabs[0].lastSavedSource, 'old disk')
  assert.equal(result.tabs[1].source, 'NEW DISK')
  assert.equal(result.tabs[1].lastSavedSource, 'NEW DISK')
  assert.equal(result.active, result.tabs[1].id)
  assert.ok(result.messages.some(message => message.includes('未保存修改已保留')))
})

test('repeated opens reuse the new disk tab rather than focusing the old draft or making duplicates', () => {
  const draft = { ...diskTab(), source: 'draft' }
  const harness = reopenHarness([draft, diskTab('new', 'NEW DISK')])
  const result = harness.open([{ path: 'c:/PAPERS/paper.tex', content: 'NEW DISK' }, { path: 'C:\\papers\\paper.tex', content: 'NEW DISK' }])
  assert.equal(result.tabs.length, 2)
  assert.equal(result.tabs[0].source, 'draft')
  assert.equal(result.active, 'new')
})

test('CRLF normalization does not classify a clean document as an unsaved draft', () => {
  const harness = reopenHarness([diskTab('old', 'old\r\ndisk\r\n')], 'old\ndisk\n')
  const result = harness.open([{ path: 'C:\\papers\\paper.tex', content: 'new\r\ndisk\r\n' }])
  assert.equal(result.tabs.length, 1)
  assert.equal(result.tabs[0].source, 'new\r\ndisk\r\n')
})

test('a batch can open and update one path without leaving the earlier version active', () => {
  const result = reopenHarness([diskTab()]).open([
    { path: 'new.tex', content: 'first' }, { path: 'new.tex', content: 'second' },
    { path: 'C:\\papers\\paper.tex', content: 'new old-path disk' },
    { path: 'C:\\papers\\paper.tex', content: 'latest old-path disk' },
  ])
  assert.equal(result.tabs.length, 2)
  assert.equal(result.tabs[0].source, 'latest old-path disk')
  assert.equal(result.tabs[1].source, 'second')
  assert.equal(result.active, result.tabs[0].id)
})

test('Close Others preserves the uncommitted draft and runtime state queued by the flush', () => {
  const original = { id: 'active', source: 'before typing', lastSavedSource: 'before typing', viewState: { currentMode: 'source' } }
  const queued = []
  let tabs = [original, { id: 'other', source: '', lastSavedSource: '' }]
  const closeOthers = action('closeOtherTabs', {
    hasUnsavedChanges,
    tabsRef: { current: tabs }, activeTabIdRef: { current: 'active' },
    window: { confirm: () => true }, ui: {},
    rememberActiveRuntimeState: () => queued.push(previous => previous.map(tab => tab.id === 'active'
      ? { ...tab, source: 'latest pending text', viewState: { currentMode: 'source', cursor: 42 } } : tab)),
    pendingPreviewRestoreRef: {}, pendingSourceSubviewRestoreRef: {},
    shouldRestoreTexSourceSubview: () => false,
    setTabs: update => queued.push(update), setActiveTabId: () => {},
  })
  closeOthers()
  for (const update of queued) tabs = typeof update === 'function' ? update(tabs) : update
  assert.equal(tabs.length, 1)
  assert.equal(tabs[0].source, 'latest pending text')
  assert.equal(tabs[0].viewState.cursor, 42)
})

test('closing an unchanged CRLF document does not prompt, while a real edit still does', () => {
  for (const draft of ['paper\nbody\n', 'paper\nedited body\n']) {
    let confirmations = 0
    const tab = { id: 'active', source: draft, lastSavedSource: 'paper\r\nbody\r\n' }
    const other = { id: 'other', viewState: { currentMode: 'source' } }
    const close = action('closeTab', {
      hasUnsavedChanges, tabsRef: { current: [tab, other] }, activeTabIdRef: { current: tab.id },
      getEffectiveTab: value => value, rememberActiveRuntimeState: () => {},
      window: { confirm: () => { confirmations++; return false } },
      ui: { closeUnsavedTab: () => 'Discard?' }, getTabFileName: () => 'paper.md', languageMode: 'en',
      pendingPreviewRestoreRef: {}, pendingSourceSubviewRestoreRef: {}, shouldRestoreTexSourceSubview: () => false,
      setActiveTabId: () => {}, setTabs: () => {},
    })
    close(tab.id)
    assert.equal(confirmations, draft.includes('edited') ? 1 : 0)
  }
})

test('Print in Writing mode renders the live draft and its own resources, never another tab preview', async () => {
  const tab = { id: 'current', format: 'markdown', documentPath: 'C:\\papers\\current.md', source: '---\nbibliography: current.bib\ncsl: current.csl\n---\nLATEST DRAFT', viewState: { currentMode: 'writing' } }
  const reads = []
  const prints = []
  const renderInputs = []
  const print = action('printPdf', {
    preparingPrint: {current: false}, document: {querySelector: () => null},
    getEffectiveTab: value => value, tabsRef: { current: [tab] }, activeTabIdRef: { current: tab.id },
    preview: { html: '<p>OTHER TAB OLD PREVIEW</p>' },
    window: { mdtex: {
      readTextFile: async payload => { reads.push(payload); return { path: payload.targetPath, content: 'resource' } },
      printPdf: async payload => { prints.push(payload); return { ok: true, outputPath: 'out.pdf' } },
    } },
    parseSourceByFormat: (value, format) => format === 'tex' ? parseTexDocumentSource(value) : parseDocumentSource(value),
    prepareCitations: async () => {},
    renderMarkdown: options => { renderInputs.push(options); return { html: `<p>${options.parsedDocument.body}</p>` } },
    previewUiText: {}, ui: {}, languageMode: 'en', themeMode: 'warm',
    getTabFileName: () => 'current.md', buildExportReport: () => ({}),
    updateTabState: () => {}, setStatusMessage: () => {},
  })
  await print()
  assert.equal(prints.length, 1)
  assert.equal(prints[0].mode, 'preview')
  assert.equal(prints[0].themeMode, 'paper')
  assert.match(prints[0].html, /LATEST DRAFT/)
  assert.doesNotMatch(prints[0].html, /OTHER TAB/)
  assert.deepEqual(reads.map(read => read.documentPath), [tab.documentPath, tab.documentPath])
  assert.equal(renderInputs[0].bibliographyFiles[0].path, 'current.bib')
  assert.equal(renderInputs[0].cslFile.path, 'current.csl')
})

test('a failed Save or Save As reports the failure and retains the unsaved state', async () => {
  for (const name of ['saveDocument', 'saveDocumentAs']) {
    const messages = []
    const updates = []
    const tab = { id: 'tab', format: 'tex', source: 'new text', lastSavedSource: 'old text', documentPath: 'paper.tex' }
    const save = action(name, {
      pendingReview: () => false,
      getEffectiveTab: value => value, tabsRef: { current: [tab] }, activeTabIdRef: { current: tab.id },
      window: { mdtex: { [name]: async () => { throw new Error('disk full') } } },
      saveDocumentQueueRef: { current: createDocumentSaveQueue() },
      languageMode: 'en', setStatusMessage: message => messages.push(message),
      setDocumentOperationError: error => messages.push(error.message), getTabFileName: () => 'paper.tex',
      updateTabState: update => updates.push(update), detectDocumentFormat: () => 'tex',
    })
    await save()
    assert.equal(updates.length, 0)
    assert.match(messages.at(-1), /disk full/)
    assert.equal(tab.lastSavedSource, 'old text')
  }
})

test('file shortcuts dispatch the documented operation and respect modal dialogs and IME', () => {
  const calls = []
  let modalOpen = false
  const shortcut = action('handleFileShortcut', {
    modalOpen: () => modalOpen,
    saveDocument: () => calls.push('save'), saveDocumentAs: () => calls.push('saveAs'),
    createNewDocument: format => calls.push(`new:${format}`), openDocuments: () => calls.push('open'),
    closeTab: id => calls.push(`close:${id}`), activeTabIdRef: { current: 'active' },
    exportPdf: () => calls.push('export'), printPdf: () => calls.push('print'), setStatusMessage: () => {},
  })
  const event = (key, options = {}) => ({ key, ctrlKey: true, preventDefault() {}, stopPropagation() {}, ...options })
  for (const input of [event('s'), event('S', { shiftKey: true }), event('o'), event('n'), event('N', { shiftKey: true }), event('w'), event('p', { ctrlKey: false, metaKey: true })]) shortcut(input)
  assert.deepEqual(calls, ['save', 'saveAs', 'open', 'new:markdown', 'new:tex', 'close:active', 'print'])
  shortcut(event('s', { isComposing: true }))
  shortcut(event('n', { repeat: true }))
  shortcut(event('s', { altKey: true }))
  modalOpen = true
  shortcut(event('w'))
  shortcut(event('s'))
  shortcut(event('P', {shiftKey:true}))
  assert.equal(calls.length, 7)
  modalOpen = false
  shortcut(event('P', {shiftKey:true}))
  assert.equal(calls.at(-1), 'export')
})
