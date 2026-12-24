import { markdownPaste } from '../lib/markdownPaste'
import { SEARCH_ZH } from '../lib/searchPhrases'
import {citationRuntime} from '../lib/citationRuntime'
import { getLanguageExtension, sourceSyntaxHighlighting } from '../lib/sourceSyntax'
import { redo, undo, undoDepth, redoDepth } from '@codemirror/commands'

import {
  Compartment,
  EditorState,
  RangeSetBuilder,
  StateEffect,
  StateField,
  type ChangeDesc,

  type EditorSelection,
} from '@codemirror/state'
import {
  Decoration,
  EditorView,
  WidgetType,
  type DecorationSet,
} from '@codemirror/view'
import { localEditing, localEdit, editingAfter, bindRenderedText } from '../lib/localEditing'
import { openSearchPanel, search } from '@codemirror/search'
import { basicSetup } from 'codemirror'
import { imageReferences } from '../lib/markdownImages.ts'
import { markdownPurifier as DOMPurify, resolveFigureSource, setMarkdownHtml } from '../lib/markdownImageDom.ts'
import { renderMathCached } from '../lib/mathRenderCache'

import { forwardRef, useCallback, useEffect, useLayoutEffect, useImperativeHandle, useRef } from 'react'
import { documentCompletion } from '../lib/documentCompletion'
import { buildTexWritingDecorations } from '../lib/texWritingDecorations'
import type { DocumentFormat } from '../lib/documentFormat'
import { parseDocumentSource } from '../lib/documentMetadata'
import { disclosures, expanded, setExpanded, revealDisclosures, type Disclosure } from '../lib/markdownFolds'
import { disclosureHeader } from '../lib/disclosureView'
import { markdownEngine, renderBlocks } from '../lib/markdownEngine'
import { requestTextInput } from '../lib/textInputDialog'

type EditorSurfaceMode = 'source' | 'writing'

export type EditorHistoryCache = Map<string, EditorState>


type CodeEditorProps = {
  pastePath?: string | null
  onPasteFailure?: (message: string) => void
  locked?: boolean
  languageMode?: 'zh' | 'en'
  documentId?: string
  historyCache?: EditorHistoryCache
  value: string
  onChange: (value: string) => void
  onSourceDoubleClick?: (line: number) => void
  onViewportChange?: (snapshot: CodeEditorViewportSnapshot) => void
  bibliographyFiles?: MdtexResolvedTextFile[]
  cslFile?: MdtexResolvedTextFile | null
  assetBasePath?: string | null
  mode?: EditorSurfaceMode
  documentFormat?: DocumentFormat
  initialViewState?: CodeEditorViewState | null
}

export type EditorSelectionSnapshot = {
  anchor: number
  head: number
}

export type CodeEditorViewState = {
  selection: EditorSelectionSnapshot | null
  scrollTop: number
}

export type CodeEditorViewportSnapshot = {
  topLine: number
  centerLine: number
  bottomLine: number
  scrollTop: number
}

export type CodeEditorHandle = {
  search: () => void
  measure: () => void
  imageView: () => EditorView | null
  composing: () => boolean
  getDocumentValue: () => string
  getViewState: () => CodeEditorViewState
  getViewportSnapshot: () => CodeEditorViewportSnapshot
  focus: () => void
  focusAtCoords: (clientX: number, clientY: number) => boolean
  selectSourceRange: (from: number, to: number) => void
  selectAll: () => void
  undo: () => void
  redo: () => void
  getDisabledCommands: () => string[]
  getSelectedText: () => string
  replaceSelection: (text: string, selectInserted?: boolean) => void
  wrapSelection: (prefix: string, suffix?: string, fallbackText?: string) => void
  setParagraph: () => void
  setHeading: (level: 1 | 2 | 3 | 4 | 5 | 6) => void
  toggleBlockquote: () => void
  toggleBulletList: () => void
  toggleOrderedList: () => void
  toggleTaskList: () => void
}

type CitationEntry = Record<string, unknown> & {
  id?: string
  'citation-key'?: string
}

type CitationCandidate = {
  from: number
  to: number
  ids: string[]
}

type ReferenceCandidate = {
  from: number
  to: number
  kind: 'eq' | 'fig' | 'tbl'
  label: string
}

type SourceRange = {
  from: number
  to: number
}

type FigureAlign = 'left' | 'center' | 'right'

type InlineMathCandidate = {
  from: number
  to: number
  content: string
}

type BlockEquationCandidate = {
  kind: 'equation'
  from: number
  to: number
  content: string
  contentRange: SourceRange
  label: string | null
  number: number | null
  singleLine: boolean
  editRange: SourceRange
  openingLineStart: number
  closingLineStart: number
  bodyLineStarts: readonly number[]
  targetRange: SourceRange | null
}

type FigureCandidate = {
  kind: 'figure'
  from: number
  to: number
  src: string
  caption: string
  label: string
  number: number
  width: string | null
  align: FigureAlign | null
  captionRange: SourceRange
  srcRange: SourceRange
  labelRange: SourceRange
  targetRange: SourceRange
}

type TableCandidate = {
  kind: 'table'
  from: number
  to: number
  markdown: string
  caption: string
  label: string
  number: number
  bodyRange: SourceRange
  captionRange: SourceRange
  labelRange: SourceRange
  columnCount: number
  targetRange: SourceRange
}

type HeadingCandidate = {
  kind: 'heading'
  from: number
  to: number
  markdown: string
  level: 1 | 2 | 3 | 4 | 5 | 6
  editRange: SourceRange
}

type ThematicBreakCandidate = {
  kind: 'thematicBreak'
  from: number
  to: number
}

type MarkdownBlockCandidate = {
  kind: 'markdownBlock'
  from: number
  to: number
  markdown: string
  editRange: SourceRange
}

type BlockSemanticCandidate =
  | BlockEquationCandidate
  | FigureCandidate
  | TableCandidate
  | HeadingCandidate
  | ThematicBreakCandidate
  | MarkdownBlockCandidate

type CitationStyleSelection = {
  template: string
}

type CslPluginConfig = {
  templates: {
    has: (name: string) => boolean
    add: (name: string, template: string) => void
  }
  engine: (
    data: CitationEntry[],
    style: string,
    locale: string | undefined,
    format: 'html' | 'text',
  ) => {
    processCitationCluster: (
      citation: {
        citationID: string
        citationItems: Array<{ id: string }>
        properties: { noteIndex: number }
      },
      citationsPre: Array<[string, number]>,
      citationsPost: Array<[string, number]>,
    ) => [{ citation_errors?: string[] }, Array<[number, string, string]>]
  }
}

type LineRecord = {
  text: string
  start: number
  end: number
  breakEnd: number
}

type PendingDecoration = {
  from: number
  to: number
  decoration: Decoration
}

type SemanticRange = {
  from: number
  to: number
}

type LabelRecord = {
  kind: 'eq' | 'fig' | 'tbl'
  number: number
  range: SourceRange
}

type SemanticResources = {
  foldPath: string
  bibliographyFiles: readonly MdtexResolvedTextFile[]
  cslFile: MdtexResolvedTextFile | null | undefined
  assetBasePath: string | null
  surfaceMode: EditorSurfaceMode
  documentFormat: DocumentFormat
}

type ImageReferences = ReturnType<typeof imageReferences>
type SemanticSnapshot = {
  folds: Disclosure[]
  images: ImageReferences
  blockCandidates: readonly BlockSemanticCandidate[]
  blockRanges: readonly SourceRange[]
  labelMap: ReadonlyMap<string, LabelRecord>
  referenceCandidates: readonly ReferenceCandidate[]
  citationCandidates: readonly CitationCandidate[]
  inlineMathCandidates: readonly InlineMathCandidate[]
  citationTemplate: string
}

type CitationWidgetSnapshot = ReturnType<typeof buildCitationWidgets>

type SemanticWidgetRenderer = (wrapper: HTMLElement) => void

type SemanticDecorationState = {
  resources: SemanticResources
  decorations: DecorationSet
  selectionKey: string
  isFocused: boolean
  activeBlockKey: string | null
  activeEquationKey: string | null
}



const markdownRenderer = markdownEngine()

const FENCE_RE = /^\s*(```|~~~)/
const LABEL_PATTERN = '[A-Za-z0-9][A-Za-z0-9:_-]*'
const EQUATION_CLOSE_RE = new RegExp(
  `^\\$\\$\\s*(?:\\{#(eq:${LABEL_PATTERN})\\})?\\s*$`,
)
const SINGLE_LINE_EQUATION_RE = new RegExp(
  `^\\$\\$\\s*(.+?)\\s*\\$\\$\\s*(?:\\{#(eq:${LABEL_PATTERN})\\})?\\s*$`,
)
const BRACKET_EQUATION_OPEN_RE = /^\\\[\s*$/
const BRACKET_EQUATION_CLOSE_RE = new RegExp(
  `^\\\\\\]\\s*(?:\\{#(eq:${LABEL_PATTERN})\\})?\\s*$`,
)
const SINGLE_LINE_BRACKET_EQUATION_RE = new RegExp(
  `^\\\\\\[\\s*(.+?)\\s*\\\\\\]\\s*(?:\\{#(eq:${LABEL_PATTERN})\\})?\\s*$`,
)
const FIGURE_RE = new RegExp(
  `^!\\[([^\\]]*)\\]\\(((?:[^()]|\\([^()]*\\))+)\\)\\s*\\{#(fig:${LABEL_PATTERN})([^}]*)\\}\\s*$`,
)
const TABLE_CAPTION_RE = new RegExp(
  `^Table:\\s+(.+?)\\s*\\{#(tbl:${LABEL_PATTERN})\\}\\s*$`,
)
const ATX_HEADING_RE = /^(?<indent>\s{0,3})(?<markers>#{1,6})[ \t]+(?<content>.*?)(?:[ \t]+#+\s*)?$/
const SETEXT_HEADING_RE = /^(?<indent>\s{0,3})(?<marker>=+|-+)\s*$/
const THEMATIC_BREAK_RE = /^\s{0,3}(?:(?:-\s*){3,}|(?:_\s*){3,}|(?:\*\s*){3,})\s*$/
const REFERENCE_RE = /(?<!\\)@(eq|fig|tbl):([A-Za-z0-9][A-Za-z0-9:_-]*)/g
const CITATION_KEY_PATTERN = '[A-Za-z0-9_][A-Za-z0-9:.#$%&+?<>~/_-]*'
const CITATION_CLUSTER_RE = new RegExp(
  `\\[((?:\\s*-?@${CITATION_KEY_PATTERN}\\s*(?:;\\s*-?@${CITATION_KEY_PATTERN}\\s*)*))\\]`,
  'g',
)
const SINGLE_CITATION_RE = new RegExp(`-?@(${CITATION_KEY_PATTERN})`, 'g')
const BUILTIN_CITATION_TEMPLATES = new Map<string, string>([
  ['apa', 'apa'],
  ['harvard', 'harvard1'],
  ['harvard1', 'harvard1'],
  ['vancouver', 'vancouver'],
])
const DEFAULT_CITATION_TEMPLATE = 'vancouver'
const SEMANTIC_CACHE_LIMIT = 5
const RENDER_CACHE_LIMIT = 128
const DEFAULT_SEMANTIC_RESOURCES: SemanticResources = {
  foldPath: '',
  bibliographyFiles: [],
  cslFile: null,
  assetBasePath: null,
  surfaceMode: 'source',
  documentFormat: 'markdown',
}
const setSemanticResources = StateEffect.define<SemanticResources>()

const setActiveBlockKey = StateEffect.define<string | null>()
const setActiveEquationKey = StateEffect.define<string | null>()
const refreshSemanticDecorations = StateEffect.define<void>()
const semanticSnapshotCache = new Map<string, SemanticSnapshot>()
const citationWidgetCache = new Map<string, CitationWidgetSnapshot>()
const equationPreviewRenderCache = new Map<string, string>()
const headingRenderCache = new Map<string, string>()
const markdownBlockRenderCache = new Map<string, string>()
const access = new Compartment()
const permission = (locked: boolean) => [
  EditorState.readOnly.of(locked),
  EditorView.editable.of(!locked),
  EditorView.contentAttributes.of({ 'aria-readonly': String(locked), tabindex: '0' }),
]
const modeThemeCompartment = new Compartment()
const languageCompartment = new Compartment()

function getModeThemeExtension(mode: EditorSurfaceMode) {
  void mode
  return sourceSyntaxHighlighting
}

const editorTheme = EditorView.theme({
  '&': {
    height: '100%',
    backgroundColor: 'transparent',
    color: 'var(--editor-text)',
  },
  '.cm-scroller': {
    overflow: 'auto',
    fontFamily: 'var(--mono)',
    lineHeight: '1.65',
  },
  '.cm-content': {
    padding: '22px',
    minHeight: '100%',
  },
  '.cm-gutters': {
    border: 'none',
    backgroundColor: 'var(--editor-gutter-bg)',
    color: 'var(--editor-gutter-text)',
  },
  '.cm-activeLine, .cm-activeLineGutter': {
    backgroundColor: 'var(--editor-active-line-bg)',
  },
  '&.mdtex-has-selection .cm-activeLine, &.mdtex-has-selection .cm-activeLineGutter': {
    backgroundColor: 'transparent',
  },
  '.cm-cursor': {
    borderLeftColor: 'var(--editor-cursor)',
  },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': {
    backgroundColor: 'var(--editor-selection-bg) !important',
  },
  '.cm-selectionMatch': {
    backgroundColor: 'color-mix(in srgb, var(--ui-accent) 18%, transparent)',
    boxShadow: 'inset 0 -1px var(--ui-accent)',
  },
  '.mdtex-editor-widget': {
    cursor: 'text',
  },
  '.mdtex-editor-widget.block': {
    display: 'block',
    width: '100%',
    padding: '0.08rem 0',
    boxSizing: 'border-box',
  },
  '.mdtex-equation-preview-slot': {
    marginTop: '0.16rem',
  },
  '.mdtex-editor-widget.inline': {
    display: 'inline-flex',
    alignItems: 'baseline',
    gap: '0',
    position: 'relative',
  },
  '.mdtex-inline-math-widget': {
    display: 'inline-flex',
    alignItems: 'center',
    position: 'relative',
    margin: '0 0.04rem',
    padding: '0.02rem 0.08rem',
    borderRadius: 'var(--radius-1)',
    backgroundColor: 'transparent',
    boxShadow: 'none',
    transition: 'background-color var(--motion-fast, 0ms) ease, box-shadow var(--motion-fast, 0ms) ease',
  },
  '.mdtex-inline-math-widget .katex': {
    lineHeight: 'inherit',
  },
  '.mdtex-editor-widget.inline:hover .mdtex-inline-math-widget, .mdtex-editor-widget.inline:focus-within .mdtex-inline-math-widget': {
    backgroundColor: 'var(--editor-inline-hover-bg)',
    boxShadow: 'inset 0 -1px 0 var(--editor-inline-hover-line)',
  },
  '.mdtex-heading-widget': {
    margin: '0',
    padding: '0.28rem 0 0.18rem',
    color: 'var(--editor-heading)',
  },
  '.mdtex-heading-widget h1, .mdtex-heading-widget h2, .mdtex-heading-widget h3, .mdtex-heading-widget h4, .mdtex-heading-widget h5, .mdtex-heading-widget h6, .mdtex-markdown-block h1, .mdtex-markdown-block h2, .mdtex-markdown-block h3, .mdtex-markdown-block h4, .mdtex-markdown-block h5, .mdtex-markdown-block h6': {
    margin: 0,
    color: 'var(--editor-heading)',
    fontFamily: 'var(--document-font)',
    lineHeight: '1.3',
    letterSpacing: 'normal',
  },
  '.mdtex-heading-widget h1, .mdtex-markdown-block h1': {
    fontSize: 'var(--document-h1)',
  },
  '.mdtex-heading-widget h2, .mdtex-markdown-block h2': {
    fontSize: 'var(--document-h2)',
  },
  '.mdtex-heading-widget h3, .mdtex-markdown-block h3': {
    fontSize: 'var(--document-h3)',
  },
  '.mdtex-heading-widget h4, .mdtex-markdown-block h4': {
    fontSize: 'var(--document-size)',
  },
  '.mdtex-heading-widget h5, .mdtex-heading-widget h6, .mdtex-markdown-block h5, .mdtex-markdown-block h6': {
    fontSize: 'var(--document-size)',
  },
  '.mdtex-thematic-break-widget': {
    margin: '0',
    padding: '1.2rem 0 1rem',
    pointerEvents: 'none',
  },
  '.mdtex-thematic-break-widget hr': {
    margin: 0,
    border: 'none',
    borderTop: '1px solid var(--editor-rule)',
  },
  '.mdtex-markdown-block, .mdtex-tex-writing-block': {
    color: 'var(--editor-text)',
    fontFamily: 'var(--document-font)',
    fontSize: 'var(--document-size)',
    lineHeight: 'var(--document-leading)',
  },
  '.mdtex-markdown-block > :first-child': {
    marginTop: 0,
  },
  '.mdtex-markdown-block > :last-child': {
    marginBottom: 0,
  },
  '.mdtex-markdown-block p': {
    margin: '0 0 0.95em',
    lineHeight: 'var(--document-leading)',
  },
  '.mdtex-markdown-block ul, .mdtex-markdown-block ol': {
    margin: '0 0 0.95em',
    paddingLeft: '1.5em',
  },
  '.mdtex-markdown-block li': {
    margin: '0.22em 0',
  },
  '.mdtex-markdown-block blockquote': {
    margin: '0 0 0.95em',
    padding: '0.18rem 0 0.18rem 0.95rem',
    borderLeft: '2px solid var(--editor-quote-border)',
    color: 'var(--editor-text-muted)',
  },
  '.mdtex-markdown-block code': {
    padding: '0.08rem 0.3rem',
    borderRadius: 'var(--radius-1)',
    backgroundColor: 'var(--editor-inline-code-bg)',
    color: 'var(--editor-text)',
    fontFamily: 'var(--mono)',
  },
  '.mdtex-markdown-block strong': {
    color: 'var(--editor-text-strong)',
    fontWeight: '700',
  },
  '.mdtex-markdown-block em': {
    color: 'var(--editor-text)',
    fontStyle: 'italic',
  },
  '.mdtex-markdown-block a': {
    color: 'var(--editor-link)',
    textDecoration: 'underline',
  },
  '.mdtex-block-widget-shell': {
    display: 'grid',
    gap: '10px',
    margin: '0',
    padding: '0.72rem 0.82rem',
    borderRadius: 'var(--radius-2)',
    backgroundColor: 'var(--editor-widget-bg)',
    boxShadow: 'inset 0 0 0 1px var(--editor-widget-border)',
    transition:
      'background-color var(--motion-fast, 0ms) ease, box-shadow var(--motion-fast, 0ms) ease, transform var(--motion-fast, 0ms) ease, opacity var(--motion-fast, 0ms) ease',
  },
  '.mdtex-block-widget-shell:hover, .mdtex-block-widget-shell:focus-within': {
    backgroundColor: 'var(--editor-widget-hover-bg)',
    boxShadow: 'inset 0 0 0 1px var(--editor-widget-hover-border)',
  },
  '.mdtex-block-widget-shell.numbered': {
    gridTemplateColumns: 'minmax(0, 1fr) auto',
    alignItems: 'center',
  },
  '.mdtex-block-equation-collapsed': {
    display: 'grid',
    alignItems: 'center',
    gap: '0.8rem',
    margin: '0',
    padding: '0.24rem 0 0.28rem',
    color: 'var(--editor-text)',
    backgroundColor: 'transparent',
    boxShadow: 'none',
    userSelect: 'none',
    position: 'relative',
  },
  '.mdtex-block-equation-hitbox': {
    position: 'absolute',
    inset: '-0.22rem 0',
    zIndex: 2,
    cursor: 'text',
  },
  '.mdtex-block-equation-collapsed-body': {
    minWidth: 0,
    gridColumn: '2',
    justifySelf: 'center',
    position: 'relative',
    zIndex: 1,
  },
  '.mdtex-block-equation-collapsed-body .katex, .mdtex-block-equation-collapsed-body .katex *': {
    userSelect: 'none',
  },
  '.mdtex-block-equation-collapsed-body .katex-display': {
    margin: 0,
  },
  '.mdtex-block-equation-live': {
    display: 'grid',
    gap: '0.45rem',
    margin: '0',
    padding: '0.52rem 0.7rem 0.58rem',
    borderRadius: 'var(--radius-2)',
    background: 'var(--editor-equation-source-bg)',
    boxShadow: 'none',
    userSelect: 'none',
    pointerEvents: 'none',
  },
  '.mdtex-block-equation-live-meta': {
    display: 'flex',
    justifyContent: 'flex-end',
    gridColumn: '1 / -1',
  },
  '.mdtex-block-equation-state': {
    padding: '0.12rem 0.42rem',
    borderRadius: 'var(--radius-1)',
    color: 'var(--editor-widget-meta-text)',
    backgroundColor: 'var(--editor-widget-meta-bg)',
    fontFamily: 'var(--sans)',
    fontSize: '12px',
    fontWeight: '400',
    letterSpacing: 'normal',
  },
  '.mdtex-block-equation-live-body': {
    minWidth: 0,
    gridColumn: '2',
    justifySelf: 'center',
  },
  '.mdtex-block-equation-live-body .katex, .mdtex-block-equation-live-body .katex *': {
    userSelect: 'none',
    pointerEvents: 'none',
  },
  '.mdtex-block-equation-live-body .katex-display': {
    margin: 0,
  },
  '.mdtex-block-equation-body .katex-display': {
    margin: 0,
  },
  '.mdtex-block-equation-number': {
    gridColumn: '3',
    justifySelf: 'end',
    color: 'var(--editor-text-muted)',
    fontFamily: 'var(--document-font)',
    fontSize: '1em',
    fontWeight: '400',
    letterSpacing: 'normal',
    position: 'relative',
    zIndex: 1,
  },
  '.cm-line.mdtex-equation-source-line': {
    backgroundColor: 'var(--editor-equation-source-bg)',
  },
  '.cm-line.mdtex-equation-source-first': {
    borderTopLeftRadius: 'var(--radius-2)',
    borderTopRightRadius: 'var(--radius-2)',
  },
  '.cm-line.mdtex-equation-source-last': {
    borderBottomLeftRadius: 'var(--radius-2)',
    borderBottomRightRadius: 'var(--radius-2)',
  },
  '.cm-line.mdtex-equation-source-delimiter': {
    color: 'var(--editor-equation-source-delimiter)',
  },
  '.cm-line.mdtex-equation-source-body': {
    boxShadow: 'inset 0 1px 0 var(--editor-widget-border)',
  },
  '.cm-line.mdtex-equation-source-line.cm-activeLine': {
    backgroundColor: 'var(--editor-equation-source-active-bg)',
  },
  '.mdtex-block-figure-frame': {
    overflow: 'hidden',
    borderRadius: 'var(--radius-2)',
    background: 'var(--editor-figure-bg)',
    boxShadow: 'inset 0 0 0 1px var(--editor-widget-border)',
  },
  '.mdtex-block-figure-image': {
    display: 'block',
    width: '100%',
    maxHeight: '320px',
    objectFit: 'contain',
    backgroundColor: 'var(--editor-figure-image-bg)',
  },
  '.mdtex-block-figure-placeholder': {
    padding: '1.1rem 1rem',
    color: 'var(--editor-text-muted)',
    background: 'var(--editor-widget-bg)',
  },
  '.mdtex-block-figure-caption, .mdtex-block-table-caption': {
    color: 'var(--editor-text)',
    fontFamily: 'var(--document-font)',
    fontSize: 'var(--document-size)',
    lineHeight: 'var(--document-leading)',
  },
  '.mdtex-block-figure-path': {
    color: 'var(--editor-text-muted)',
    fontFamily: 'var(--sans)',
    fontSize: '12px',
    fontWeight: '400',
    letterSpacing: 'normal',
  },
  '.mdtex-block-table-shell': {
    overflowX: 'auto',
    borderRadius: 'var(--radius-2)',
    backgroundColor: 'var(--editor-table-bg)',
    boxShadow: 'inset 0 0 0 1px var(--editor-table-border)',
  },
  '.mdtex-block-table-shell table': {
    width: '100%',
    borderCollapse: 'collapse',
    fontFamily: 'var(--document-font)',
    fontSize: 'var(--document-size)',
    lineHeight: 'var(--document-leading)',
  },
  '.mdtex-block-table-shell th, .mdtex-block-table-shell td': {
    padding: '0.6rem 0.75rem',
    border: '1px solid var(--editor-table-border)',
    verticalAlign: 'top',
    cursor: 'pointer',
  },
  '.mdtex-block-table-shell th': {
    backgroundColor: 'var(--editor-widget-accent-bg)',
    color: 'var(--editor-widget-meta-text)',
    fontWeight: '700',
  },
  '.mdtex-citation-widget': {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '0.2rem',
    position: 'relative',
    margin: '0 0.12rem',
    padding: '0.08rem 0.4rem',
    borderRadius: 'var(--radius-1)',
    fontFamily: 'var(--document-font)',
    fontSize: 'var(--document-size)',
    lineHeight: 'var(--document-leading)',
    backgroundColor: 'var(--editor-widget-accent-bg)',
    color: 'var(--editor-widget-meta-text)',
    boxShadow: 'inset 0 0 0 1px var(--editor-widget-accent-border)',
  },
  '.mdtex-citation-widget .mdtex-citation-unresolved': {
    color: 'var(--editor-invalid)',
    fontWeight: '700',
  },
  '.mdtex-citation-widget i': {
    fontStyle: 'italic',
  },
  '.mdtex-widget-actions': {
    display: 'flex',
    fontFamily: 'var(--sans)',
    fontSize: '12px',
    fontWeight: '400',
    letterSpacing: 'normal',
    alignItems: 'center',
    gap: '0.5rem',
    flexWrap: 'wrap',
    opacity: '1',
    transform: 'none',
    transition: 'opacity var(--motion-fast, 0ms) ease, transform var(--motion-fast, 0ms) ease',
    pointerEvents: 'auto',
  },
  '.mdtex-widget-button': {
    border: 'none',
    padding: '0.22rem 0.55rem',
    borderRadius: 'var(--radius-1)',
    backgroundColor: 'var(--editor-widget-accent-bg-strong)',
    color: 'var(--editor-widget-meta-text)',
    fontSize: '12px',
    fontFamily: 'var(--sans)',
    fontWeight: '400',
    letterSpacing: 'normal',
    cursor: 'pointer',
    boxShadow: 'inset 0 0 0 1px var(--editor-widget-accent-border)',
    transition:
      'opacity var(--motion-fast, 0ms) ease, transform var(--motion-fast, 0ms) ease, background-color var(--motion-fast, 0ms) ease, box-shadow var(--motion-fast, 0ms) ease',
  },
  '.mdtex-widget-button:hover': {
    backgroundColor: 'var(--editor-widget-accent-bg-strong)',
  },
  '.mdtex-reference-widget': {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '0.2rem',
    position: 'relative',
    margin: '0 0.12rem',
    padding: '0.08rem 0.42rem',
    borderRadius: 'var(--radius-1)',
    fontFamily: 'var(--document-font)',
    fontSize: 'var(--document-size)',
    lineHeight: 'var(--document-leading)',
    backgroundColor: 'var(--editor-reference-bg)',
    color: 'var(--editor-reference-text)',
    boxShadow: 'inset 0 0 0 1px var(--editor-reference-border)',
  },
  '.mdtex-reference-widget.unresolved': {
    color: 'var(--editor-invalid)',
    backgroundColor: 'var(--editor-widget-accent-bg)',
    boxShadow: 'inset 0 0 0 1px var(--editor-widget-accent-border)',
  },
  '.mdtex-block-widget-footer': {
    display: 'flex',
    fontFamily: 'var(--sans)',
    fontSize: '12px',
    fontWeight: '400',
    letterSpacing: 'normal',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '0.75rem',
    opacity: '1',
    transform: 'none',
    transition: 'opacity var(--motion-fast, 0ms) ease, transform var(--motion-fast, 0ms) ease',
    pointerEvents: 'auto',
  },
  '.mdtex-block-widget-shell:hover .mdtex-block-widget-footer, .mdtex-block-widget-shell:focus-within .mdtex-block-widget-footer': {
    opacity: '1',
    transform: 'translateY(0)',
    pointerEvents: 'auto',
  },
  '.mdtex-block-widget-shell:hover .mdtex-widget-actions, .mdtex-block-widget-shell:focus-within .mdtex-widget-actions': {
    opacity: '1',
    transform: 'translateY(0)',
    pointerEvents: 'auto',
  },
  '.mdtex-editor-widget.inline .mdtex-widget-button': {
    display: 'none',
    marginLeft: '0.24rem',
  },
  '.mdtex-editor-widget.inline:hover .mdtex-widget-button, .mdtex-editor-widget.inline:focus-within .mdtex-widget-button': {
    display: 'inline-flex',
  },
})

function getCslConfig() {
  return (
    (citationRuntime() as unknown as {
      plugins: {
        config: {
          get: (name: string) => unknown
        }
      }
    }).plugins.config.get('@csl') as CslPluginConfig
  )
}

function hashString(input: string) {
  let hash = 0x811c9dc5

  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }

  return (hash >>> 0).toString(36)
}

function touchCacheEntry<K, V>(cache: Map<K, V>, key: K, value: V, limit = SEMANTIC_CACHE_LIMIT) {
  if (cache.has(key)) {
    cache.delete(key)
  }

  cache.set(key, value)

  while (cache.size > limit) {
    const oldestKey = cache.keys().next().value
    if (oldestKey === undefined) {
      break
    }

    cache.delete(oldestKey)
  }
}

function getSourceCacheKey(source: string) {
  return `${source.length}:${hashString(source)}`
}

function sanitizeHtml(html: string) {
  return DOMPurify.sanitize(html, {
    USE_PROFILES: {
      html: true,
      svg: true,
      mathMl: true,
    },
  })
}

function escapeHtml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function resetRegex(regex: RegExp) {
  regex.lastIndex = 0
  return regex
}

function splitInlineCodeSegments(line: string) {
  return line.split(/(`[^`]*`)/g)
}

function isEscaped(value: string, index: number) {
  let slashCount = 0

  for (let cursor = index - 1; cursor >= 0 && value[cursor] === '\\'; cursor -= 1) {
    slashCount += 1
  }

  return slashCount % 2 === 1
}

function splitSourceLines(source: string) {
  const lines: LineRecord[] = []
  let cursor = 0

  for (const match of source.matchAll(/\r?\n/g)) {
    const end = match.index ?? cursor
    lines.push({
      text: source.slice(cursor, end),
      start: cursor,
      end,
      breakEnd: end + match[0].length,
    })
    cursor = end + match[0].length
  }

  lines.push({
    text: source.slice(cursor),
    start: cursor,
    end: source.length,
    breakEnd: source.length,
  })

  return lines
}

function getEntryId(entry: CitationEntry) {
  if (typeof entry.id === 'string' && entry.id.trim()) {
    return entry.id.trim()
  }

  if (typeof entry['citation-key'] === 'string' && entry['citation-key'].trim()) {
    return entry['citation-key'].trim()
  }

  return null
}

function buildCitationEntryMap(bibliographyFiles: readonly MdtexResolvedTextFile[]) {
  const entryMap = new Map<string, CitationEntry>()

  for (const file of bibliographyFiles) {
    try {
      const cite = new (citationRuntime().Cite)(file.content)
      for (const rawEntry of cite.data as CitationEntry[]) {
        const id = getEntryId(rawEntry)
        if (id && !entryMap.has(id)) {
          entryMap.set(id, {
            ...rawEntry,
            id,
          })
        }
      }
    } catch {
      continue
    }
  }

  return entryMap
}

function buildCustomTemplateName(styleFile: MdtexResolvedTextFile) {
  const fileName = styleFile.path.split(/[\\/]/).at(-1) ?? 'style'
  const styleLabel = fileName.replace(/\.[^.]+$/u, '').replace(/[^A-Za-z0-9_-]+/g, '-').toLowerCase()
  return `mdtex-editor-${styleLabel}-${hashString(`${styleFile.path}\u0000${styleFile.content}`)}`
}

function resolveCitationTemplate(source: string) {
  const parsedDocument = parseDocumentSource(source)
  const citationStyleValue = parsedDocument.metadata.citationStyle?.trim().toLowerCase()
  return citationStyleValue
    ? BUILTIN_CITATION_TEMPLATES.get(citationStyleValue) ?? DEFAULT_CITATION_TEMPLATE
    : DEFAULT_CITATION_TEMPLATE
}

function resolveCitationStyle(
  citationTemplate: string,
  cslFile: MdtexResolvedTextFile | null | undefined,
) {
  if (cslFile) {
    const templateName = buildCustomTemplateName(cslFile)
    const cslConfig = getCslConfig()

    if (!cslConfig.templates.has(templateName)) {
      cslConfig.templates.add(templateName, cslFile.content)
    }

    return {
      template: templateName,
    } satisfies CitationStyleSelection
  }

  return {
    template: citationTemplate,
  } satisfies CitationStyleSelection
}

function isLikelyTableRow(line: string) {
  return /^\s*\|?.+\|.+\|?\s*$/.test(line)
}

function isTableSeparator(line: string) {
  return /^\s*\|?[:\-\s|]+\|[:\-\s|]*\s*$/.test(line)
}

function splitMarkdownTableRow(line: string) {
  const normalized = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  return normalized.split('|').map((cell) => cell.trim())
}

function normalizeMarkdownTableRow(cells: readonly string[]) {
  return `| ${cells.join(' | ')} |`
}

function findEditorViewFromDom(dom: HTMLElement) {
  return (
    EditorView as unknown as {
      findFromDOM?: (target: HTMLElement) => EditorView | null
    }
  ).findFromDOM?.(dom) ?? null
}

function selectSourceRange(view: EditorView, range: SourceRange) {
  view.focus()
  view.dispatch({
    selection: {
      anchor: range.from,
      head: range.to,
    },
    scrollIntoView: true,
  })
}

function replaceWidgetSourceRange(view: EditorView, range: SourceRange, insert: string) {
  // Property controls keep the user's caret and focus instead of selecting
  // the replaced source, which would hide the object's editing controls.
  view.dispatch({ changes: { from: range.from, to: range.to, insert } })
}

function getPrimarySelectionText(view: EditorView) {
  const selection = view.state.selection.main
  return view.state.sliceDoc(selection.from, selection.to)
}

function replacePrimarySelection(view: EditorView, insert: string, selectInserted = true) {
  const selection = view.state.selection.main
  const nextSelection = selectInserted
    ? {
        anchor: selection.from,
        head: selection.from + insert.length,
      }
    : {
        anchor: selection.from + insert.length,
        head: selection.from + insert.length,
      }

  view.focus()
  view.dispatch({
    changes: {
      from: selection.from,
      to: selection.to,
      insert,
    },
    selection: nextSelection,
    scrollIntoView: true,
  })
}

function wrapPrimarySelection(
  view: EditorView,
  prefix: string,
  suffix = prefix,
  fallbackText = '',
) {
  const selection = view.state.selection.main
  const selectedText = view.state.sliceDoc(selection.from, selection.to)
  const body = selectedText || fallbackText
  const insert = `${prefix}${body}${suffix}`
  const anchor = selection.from + prefix.length
  const head = anchor + body.length

  view.focus()
  view.dispatch({
    changes: {
      from: selection.from,
      to: selection.to,
      insert,
    },
    selection: {
      anchor,
      head,
    },
    scrollIntoView: true,
  })
}

type SelectedLineBlock = {
  from: number
  to: number
  lines: string[]
}

function getSelectedLineBlock(view: EditorView): SelectedLineBlock {
  const selection = view.state.selection.main
  const startLine = view.state.doc.lineAt(selection.from)
  const endLine = view.state.doc.lineAt(selection.to)
  const lines: string[] = []

  for (let lineNumber = startLine.number; lineNumber <= endLine.number; lineNumber += 1) {
    lines.push(view.state.doc.line(lineNumber).text)
  }

  return {
    from: startLine.from,
    to: endLine.to,
    lines,
  }
}

function replaceSelectedLines(view: EditorView, nextLines: readonly string[]) {
  const selectedBlock = getSelectedLineBlock(view)
  const insert = nextLines.join('\n')

  view.focus()
  view.dispatch({
    changes: {
      from: selectedBlock.from,
      to: selectedBlock.to,
      insert,
    },
    selection: {
      anchor: selectedBlock.from,
      head: selectedBlock.from + insert.length,
    },
    scrollIntoView: true,
  })
}

function transformSelectedLines(
  view: EditorView,
  transformer: (lines: readonly string[]) => string[],
) {
  const selectedBlock = getSelectedLineBlock(view)
  replaceSelectedLines(view, transformer(selectedBlock.lines))
}

function stripParagraphSyntax(line: string) {
  return line
    .replace(/^\s{0,3}#{1,6}\s+/, '')
    .replace(/^\s*>\s?/, '')
    .replace(/^\s*(?:[-+*])\s+/, '')
    .replace(/^\s*\d+\.\s+/, '')
    .replace(/^\s*-\s\[(?: |x|X)\]\s+/, '')
}

function setHeadingOnSelection(view: EditorView, level: 1 | 2 | 3 | 4 | 5 | 6) {
  const marker = `${'#'.repeat(level)} `
  transformSelectedLines(view, (lines) =>
    lines.map((line) => (line.trim() ? `${marker}${stripParagraphSyntax(line)}` : line)),
  )
}

function setParagraphOnSelection(view: EditorView) {
  transformSelectedLines(view, (lines) =>
    lines.map((line) => (line.trim() ? stripParagraphSyntax(line) : line)),
  )
}

function togglePrefixedLines(
  view: EditorView,
  matcher: RegExp,
  remover: (line: string) => string,
  adder: (line: string, index: number) => string,
) {
  transformSelectedLines(view, (lines) => {
    const nonEmptyLines = lines.filter((line) => line.trim())
    const shouldRemove =
      nonEmptyLines.length > 0 && nonEmptyLines.every((line) => matcher.test(line))

    return lines.map((line, index) => {
      if (!line.trim()) {
        return line
      }

      return shouldRemove ? remover(line) : adder(stripParagraphSyntax(line), index)
    })
  })
}

function normalizeFigureAlign(value: string | null | undefined): FigureAlign | null {
  if (!value) {
    return null
  }

  const normalized = value.trim().toLowerCase()
  if (normalized === 'left' || normalized === 'center' || normalized === 'right') {
    return normalized
  }

  return null
}

function parseFigureAttributes(attributeTail: string) {
  const widthMatch = attributeTail.match(/(?:^|\s)width=([^\s}]+)/i)
  const alignMatch = attributeTail.match(/(?:^|\s)align=([^\s}]+)/i)

  return {
    width: widthMatch?.[1]?.trim() || null,
    align: normalizeFigureAlign(alignMatch?.[1]),
  }
}

function configureWidgetButton(button: HTMLButtonElement, handler: () => void | Promise<void>) {
  button.type = 'button'
  button.className = 'mdtex-widget-button'
  button.addEventListener('mousedown', (event) => {
    event.preventDefault()
    event.stopPropagation()
  })
  button.addEventListener('click', async (event) => {
    event.preventDefault()
    event.stopPropagation()
    try {
      await handler()
    } catch (error) {
      console.error('Unable to apply editor widget action', error)
    }
  })
}

function parseFigurePropertyRanges(line: string, lineStart: number) {
  const markerIndex = line.indexOf('![')
  const captionStart = markerIndex + 2
  const captionEnd = line.indexOf(']', captionStart)
  const srcStart = line.indexOf('(', captionEnd) + 1
  const labelMarker = line.lastIndexOf('{#')
  const srcEnd = line.lastIndexOf(')', labelMarker)
  const labelStart = labelMarker + 2
  const labelEndMatch = line.slice(labelStart).match(/[\s}]/)
  const labelEnd =
    labelEndMatch && typeof labelEndMatch.index === 'number'
      ? labelStart + labelEndMatch.index
      : line.indexOf('}', labelStart)

  return {
    captionRange: {
      from: lineStart + captionStart,
      to: lineStart + captionEnd,
    },
    srcRange: {
      from: lineStart + srcStart,
      to: lineStart + srcEnd,
    },
    labelRange: {
      from: lineStart + labelStart,
      to: lineStart + labelEnd,
    },
  }
}

function buildFigureMarkdown(candidate: FigureCandidate, overrides?: Partial<FigureCandidate>) {
  const next = {
    caption: overrides?.caption ?? candidate.caption,
    src: overrides?.src ?? candidate.src,
    label: overrides?.label ?? candidate.label,
    width: overrides?.width === undefined ? candidate.width : overrides.width,
    align: overrides?.align === undefined ? candidate.align : overrides.align,
  }
  const attributes = [`#${next.label}`]

  if (next.width) {
    attributes.push(`width=${next.width}`)
  }

  if (next.align) {
    attributes.push(`align=${next.align}`)
  }

  return `![${next.caption}](${next.src}){${attributes.join(' ')}}`
}

function updateFigureLine(
  view: EditorView,
  candidate: FigureCandidate,
  overrides: Partial<FigureCandidate>,
) {
  const previous = view.state.doc.sliceString(candidate.from, candidate.to)
  const suffix = previous.endsWith('\n') ? '\n' : ''
  replaceWidgetSourceRange(
    view,
    {
      from: candidate.from,
      to: candidate.to,
    },
    `${buildFigureMarkdown(candidate, overrides)}${suffix}`,
  )
}

function parseTableCaptionRanges(line: string, lineStart: number) {
  const captionPrefixMatch = line.match(/^\s*Table:\s+/)
  const captionStart = captionPrefixMatch?.[0].length ?? 0
  const labelMarker = line.lastIndexOf('{#')
  const labelStart = labelMarker + 2
  const labelEnd = line.indexOf('}', labelStart)

  return {
    captionRange: {
      from: lineStart + captionStart,
      to: lineStart + labelMarker - 1,
    },
    labelRange: {
      from: lineStart + labelStart,
      to: lineStart + labelEnd,
    },
  }
}

function createHeadingCandidate(
  from: number,
  to: number,
  markdown: string,
  level: number,
  editRange: SourceRange,
): HeadingCandidate {
  return {
    kind: 'heading',
    from,
    to,
    markdown,
    level: Math.max(1, Math.min(6, level)) as HeadingCandidate['level'],
    editRange,
  }
}

function containsReferenceOrCitationSyntax(markdownSource: string) {
  return (
    resetRegex(REFERENCE_RE).test(markdownSource) ||
    resetRegex(CITATION_CLUSTER_RE).test(markdownSource)
  )
}

function shouldRenderMarkdownBlock(markdownSource: string) {
  return markdownSource.trim().length > 0
}

function buildLabelMap(candidates: readonly BlockSemanticCandidate[]) {
  const labels = new Map<string, LabelRecord>()

  for (const candidate of candidates) {
    if (candidate.kind === 'equation') {
      if (candidate.label && candidate.number && candidate.targetRange) {
        labels.set(candidate.label, {
          kind: 'eq',
          number: candidate.number,
          range: candidate.targetRange,
        })
      }
      continue
    }

    if (candidate.kind !== 'figure' && candidate.kind !== 'table') {
      continue
    }

    labels.set(candidate.label, {
      kind: candidate.kind === 'figure' ? 'fig' : 'tbl',
      number: candidate.number,
      range: candidate.targetRange,
    })
  }

  return labels
}

function collectBlockSemanticCandidates(source: string, folds: Disclosure[] = []) {
  const lines = splitSourceLines(source)
  // Keep the original offsets and global numbering, including hidden math.
  for (const f of folds) {
    for (let i = f.first; i < f.content; i++) lines[i].text = ''
    lines[f.last].text = ''
  }
  const candidates: BlockSemanticCandidate[] = []

  let equationCounter = 0
  let figureCounter = 0
  let tableCounter = 0
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const rawLine = lines[lineIndex].text
    const fence = /^ {0,3}(`{3,}|~{3,})/.exec(rawLine)?.[1]
    if (fence) {
      const close = new RegExp('^ {0,3}' + fence[0] + '{' + fence.length + ',}\\s*$')
      const opening = lines[lineIndex]
      while (lineIndex + 1 < lines.length && !close.test(lines[++lineIndex].text)) { /* scan */ }
      const end = lines[lineIndex]
      candidates.push({
        kind: 'markdownBlock', from: opening.start, to: end.breakEnd,
        markdown: source.slice(opening.start, end.breakEnd),
        editRange: { from: opening.breakEnd, to: end.breakEnd },
      })
      continue
    }

    const trimmedLine = rawLine.trim()
    const isDollarEquationOpen = trimmedLine === '$$'
    const isBracketEquationOpen = BRACKET_EQUATION_OPEN_RE.test(trimmedLine)

    if (isDollarEquationOpen || isBracketEquationOpen) {
      const closingRegex = isDollarEquationOpen ? EQUATION_CLOSE_RE : BRACKET_EQUATION_CLOSE_RE
      let closingIndex = lineIndex + 1

      while (closingIndex < lines.length && !closingRegex.test(lines[closingIndex].text.trim())) {
        closingIndex += 1
      }

      if (closingIndex < lines.length) {
        const closingMatch = lines[closingIndex].text.trim().match(closingRegex)
        const label = closingMatch?.[1] ?? null
        const contentStart =
          lineIndex + 1 < closingIndex ? lines[lineIndex + 1].start : lines[lineIndex].breakEnd
        const bodyLineStarts = lines
          .slice(lineIndex + 1, closingIndex)
          .map((line) => line.start)
        if (closingMatch?.[1]) {
          equationCounter += 1
        }

        candidates.push({
          kind: 'equation',
          from: lines[lineIndex].start,
          to: lines[closingIndex].breakEnd,
          content: lines.slice(lineIndex + 1, closingIndex).map((line) => line.text).join('\n'),
          contentRange: {
            from: contentStart,
            to: lines[closingIndex].start,
          },
          label,
          number: label ? equationCounter : null,
          singleLine: false,
          editRange: {
            from: contentStart,
            to: contentStart,
          },
          openingLineStart: lines[lineIndex].start,
          closingLineStart: lines[closingIndex].start,
          bodyLineStarts,
          targetRange: label
            ? {
                from: lines[lineIndex].start,
                to: lines[closingIndex].breakEnd,
              }
            : null,
        })

        lineIndex = closingIndex
        continue
      }
    }

    const singleLineEquationMatch =
      trimmedLine.match(SINGLE_LINE_EQUATION_RE) ??
      trimmedLine.match(SINGLE_LINE_BRACKET_EQUATION_RE)
    if (singleLineEquationMatch) {
      const [, rawContent, label] = singleLineEquationMatch
      const content = rawContent.trim()
      const contentOffset = rawLine.indexOf(content)

      if (label) {
        equationCounter += 1
      }

      candidates.push({
        kind: 'equation',
        from: lines[lineIndex].start,
        to: lines[lineIndex].breakEnd,
        content,
        contentRange: {
          from: lines[lineIndex].start + contentOffset,
          to: lines[lineIndex].start + contentOffset + content.length,
        },
        label: label ?? null,
        number: label ? equationCounter : null,
        singleLine: true,
        editRange: {
          from: lines[lineIndex].start + contentOffset,
          to: lines[lineIndex].start + contentOffset,
        },
        openingLineStart: lines[lineIndex].start,
        closingLineStart: lines[lineIndex].start,
        bodyLineStarts: [],
        targetRange: label
          ? {
              from: lines[lineIndex].start,
              to: lines[lineIndex].breakEnd,
            }
          : null,
      })
      continue
    }

    const atxHeadingMatch = rawLine.match(ATX_HEADING_RE)
    if (atxHeadingMatch?.groups?.markers && atxHeadingMatch.groups.content !== undefined) {
      const rawContent = atxHeadingMatch.groups.content
      const content = rawContent.trim()

      if (content.length > 0) {
        const contentOffset = rawLine.indexOf(content)
        candidates.push(
          createHeadingCandidate(
            lines[lineIndex].start,
            lines[lineIndex].breakEnd,
            rawLine,
            atxHeadingMatch.groups.markers.length,
            {
              from: lines[lineIndex].start + contentOffset,
              to: lines[lineIndex].start + contentOffset + content.length,
            },
          ),
        )
        continue
      }
    }

    if (
      lineIndex + 1 < lines.length &&
      rawLine.trim() !== '' &&
      !isLikelyTableRow(rawLine)
    ) {
      const setextHeadingMatch = lines[lineIndex + 1].text.match(SETEXT_HEADING_RE)

      if (setextHeadingMatch?.groups?.marker) {
        const content = rawLine.trim()
        const contentOffset = rawLine.indexOf(content)
        candidates.push(
          createHeadingCandidate(
            lines[lineIndex].start,
            lines[lineIndex + 1].breakEnd,
            `${rawLine}\n${lines[lineIndex + 1].text}`,
            setextHeadingMatch.groups.marker.startsWith('=') ? 1 : 2,
            {
              from: lines[lineIndex].start + contentOffset,
              to: lines[lineIndex].start + contentOffset + content.length,
            },
          ),
        )
        lineIndex += 1
        continue
      }
    }

    if (THEMATIC_BREAK_RE.test(rawLine)) {
      candidates.push({
        kind: 'thematicBreak',
        from: lines[lineIndex].start,
        to: lines[lineIndex].breakEnd,
      })
      continue
    }

    const figureMatch = rawLine.trim().match(FIGURE_RE)
    if (figureMatch) {
      const [, caption, src, label, attributeTail] = figureMatch
      figureCounter += 1
      const propertyRanges = parseFigurePropertyRanges(rawLine, lines[lineIndex].start)
      const attributes = parseFigureAttributes(attributeTail ?? '')
      candidates.push({
        kind: 'figure',
        from: lines[lineIndex].start,
        to: lines[lineIndex].breakEnd,
        src,
        caption,
        label,
        number: figureCounter,
        width: attributes.width,
        align: attributes.align,
        ...propertyRanges,
        targetRange: {
          from: lines[lineIndex].start,
          to: lines[lineIndex].breakEnd,
        },
      })
      continue
    }

    if (
      lineIndex + 1 < lines.length &&
      isLikelyTableRow(rawLine) &&
      isTableSeparator(lines[lineIndex + 1].text)
    ) {
      let tableEnd = lineIndex + 2

      while (
        tableEnd < lines.length &&
        lines[tableEnd].text.trim() !== '' &&
        isLikelyTableRow(lines[tableEnd].text)
      ) {
        tableEnd += 1
      }

      let captionIndex = tableEnd
      while (captionIndex < lines.length && lines[captionIndex].text.trim() === '') captionIndex++
      const captionMatch = lines[captionIndex]?.text.trim().match(TABLE_CAPTION_RE)

      if (captionMatch) {
        const [, caption, label] = captionMatch
        tableCounter += 1
        const captionRanges = parseTableCaptionRanges(lines[captionIndex].text, lines[captionIndex].start)
        const tableLines = lines.slice(lineIndex, tableEnd).map((line) => line.text)
        candidates.push({
          kind: 'table',
          from: lines[lineIndex].start,
          to: lines[captionIndex].breakEnd,
          markdown: tableLines.join('\n'),
          caption,
          label,
          number: tableCounter,
          bodyRange: {
            from: lines[lineIndex].start,
            to: lines[tableEnd].start,
          },
          columnCount: splitMarkdownTableRow(tableLines[0] ?? '').length,
          ...captionRanges,
          targetRange: {
            from: lines[lineIndex].start,
            to: lines[captionIndex].breakEnd,
          },
        })

        lineIndex = captionIndex
        continue
      }
    }

    if (rawLine.trim() === '') {
      continue
    }

    let markdownBlockEnd = lineIndex + 1
    while (markdownBlockEnd < lines.length) {
      const nextLine = lines[markdownBlockEnd].text

      if (
        nextLine.trim() === '' ||
        FENCE_RE.test(nextLine) ||
        nextLine.trim() === '$$' ||
        BRACKET_EQUATION_OPEN_RE.test(nextLine.trim()) ||
        SINGLE_LINE_EQUATION_RE.test(nextLine.trim()) ||
        SINGLE_LINE_BRACKET_EQUATION_RE.test(nextLine.trim()) ||
        FIGURE_RE.test(nextLine.trim()) ||
        THEMATIC_BREAK_RE.test(nextLine) ||
        (ATX_HEADING_RE.test(nextLine) && nextLine.trim() !== '')
      ) {
        break
      }

      if (
        markdownBlockEnd + 1 < lines.length &&
        !isLikelyTableRow(nextLine) &&
        SETEXT_HEADING_RE.test(lines[markdownBlockEnd + 1].text)
      ) {
        break
      }

      if (
        isLikelyTableRow(nextLine) &&
        markdownBlockEnd + 1 < lines.length &&
        isTableSeparator(lines[markdownBlockEnd + 1].text)
      ) {
        break
      }

      markdownBlockEnd += 1
    }

    const markdownBlock = lines
      .slice(lineIndex, markdownBlockEnd)
      .map((line) => line.text)
      .join('\n')

    if (shouldRenderMarkdownBlock(markdownBlock)) {
      candidates.push({
        kind: 'markdownBlock',
        from: lines[lineIndex].start,
        to: lines[markdownBlockEnd - 1].breakEnd,
        markdown: markdownBlock,
        editRange: {
          from: lines[lineIndex].start,
          to: lines[lineIndex].start,
        },
      })
      lineIndex = markdownBlockEnd - 1
    }
  }

  return candidates
}

function collectInlineMathCandidates(source: string) {
  const lines = splitSourceLines(source)
  const candidates: InlineMathCandidate[] = []
  let inFence = false

  for (const line of lines) {
    if (FENCE_RE.test(line.text)) {
      inFence = !inFence
      continue
    }

    if (inFence || line.text.trim() === '$$') {
      continue
    }

    const segments = splitInlineCodeSegments(line.text)
    let offset = 0

    for (const segment of segments) {
      const isCode = segment.startsWith('`') && segment.endsWith('`')
      if (!isCode) {
        let cursor = 0

        while (cursor < segment.length) {
          if (
            segment[cursor] === '$' &&
            !isEscaped(segment, cursor) &&
            segment[cursor + 1] !== '$'
          ) {
            let closing = cursor + 1

            while (closing < segment.length) {
              if (
                segment[closing] === '$' &&
                !isEscaped(segment, closing) &&
                segment[closing - 1] !== '$'
              ) {
                const content = segment.slice(cursor + 1, closing)
                if (content.trim()) {
                  candidates.push({
                    from: line.start + offset + cursor,
                    to: line.start + offset + closing + 1,
                    content,
                  })
                }
                cursor = closing + 1
                break
              }

              closing += 1
            }

            if (closing < segment.length) {
              continue
            }
          }

          if (
            segment[cursor] === '\\' &&
            segment[cursor + 1] === '(' &&
            !isEscaped(segment, cursor)
          ) {
            let closing = cursor + 2

            while (closing < segment.length - 1) {
              if (
                segment[closing] === '\\' &&
                segment[closing + 1] === ')' &&
                !isEscaped(segment, closing)
              ) {
                const content = segment.slice(cursor + 2, closing)
                if (content.trim()) {
                  candidates.push({
                    from: line.start + offset + cursor,
                    to: line.start + offset + closing + 2,
                    content,
                  })
                }
                cursor = closing + 2
                break
              }

              closing += 1
            }

            if (closing < segment.length - 1) {
              continue
            }
          }

          cursor += 1
        }
      }

      offset += segment.length
    }
  }

  return candidates
}

function collectCitationCandidates(source: string) {
  const lines = splitSourceLines(source)
  const candidates: CitationCandidate[] = []
  let inFence = false

  for (const line of lines) {
    if (FENCE_RE.test(line.text)) {
      inFence = !inFence
      continue
    }

    if (inFence) {
      continue
    }

    const segments = splitInlineCodeSegments(line.text)
    let offset = 0

    for (const segment of segments) {
      const isCode = segment.startsWith('`') && segment.endsWith('`')

      if (!isCode) {
        CITATION_CLUSTER_RE.lastIndex = 0

        for (const match of segment.matchAll(CITATION_CLUSTER_RE)) {
          candidates.push({
            from: line.start + offset + (match.index ?? 0),
            to: line.start + offset + (match.index ?? 0) + match[0].length,
            ids: [...match[1].matchAll(SINGLE_CITATION_RE)].map((entry) => entry[1]),
          })
        }
      }

      offset += segment.length
    }
  }

  return candidates
}

function collectReferenceCandidates(source: string) {
  const lines = splitSourceLines(source)
  const candidates: ReferenceCandidate[] = []
  let inFence = false

  for (const line of lines) {
    if (FENCE_RE.test(line.text)) {
      inFence = !inFence
      continue
    }

    if (inFence) {
      continue
    }

    const segments = splitInlineCodeSegments(line.text)
    let offset = 0

    for (const segment of segments) {
      const isCode = segment.startsWith('`') && segment.endsWith('`')

      if (!isCode) {
        REFERENCE_RE.lastIndex = 0

        for (const match of segment.matchAll(REFERENCE_RE)) {
          const kind = match[1] as ReferenceCandidate['kind']
          const tail = match[2]
          const label = `${kind}:${tail}`
          const start = line.start + offset + (match.index ?? 0)

          candidates.push({
            from: start,
            to: start + match[0].length,
            kind,
            label,
          })
        }
      }

      offset += segment.length
    }
  }

  return candidates
}

function getSemanticSnapshot(source: string): SemanticSnapshot {
  const cacheKey = getSourceCacheKey(source)
  const cached = semanticSnapshotCache.get(cacheKey)
  if (cached) {
    touchCacheEntry(semanticSnapshotCache, cacheKey, cached)
    return cached
  }

  const folds = disclosures(source)
  const blockCandidates = collectBlockSemanticCandidates(source, folds)
  const labelMap = buildLabelMap(blockCandidates)
  const blockRanges = blockCandidates.map((candidate) => ({
    from: candidate.from,
    to: candidate.to,
  }))
  const specialRanges = blockCandidates.filter(b => b.kind !== 'markdownBlock')
  const citationCandidates = collectCitationCandidates(source).filter(
    (candidate) => !overlapsRange(candidate.from, candidate.to, specialRanges),
  )
  const referenceCandidates = collectReferenceCandidates(source).filter(
    (candidate) =>
      !overlapsRange(candidate.from, candidate.to, specialRanges) &&
      !overlapsRange(candidate.from, candidate.to, citationCandidates),
  )
  const inlineMathCandidates = collectInlineMathCandidates(source).filter(
    (candidate) =>
      !overlapsRange(candidate.from, candidate.to, blockRanges) &&
      !overlapsRange(candidate.from, candidate.to, citationCandidates) &&
      !overlapsRange(candidate.from, candidate.to, referenceCandidates),
  )

  const snapshot: SemanticSnapshot = {
    folds,
    images: imageReferences(markdownRenderer, source),
    blockCandidates,
    blockRanges,
    labelMap,
    referenceCandidates,
    citationCandidates,
    inlineMathCandidates,
    citationTemplate: resolveCitationTemplate(source),
  }

  touchCacheEntry(semanticSnapshotCache, cacheKey, snapshot)
  return snapshot
}

function intersectsSelection(from: number, to: number, selection: EditorSelection) {
  return selection.ranges.some((range) => {
    if (range.empty) {
      return range.from >= from && range.from < to
    }

    return range.from < to && range.to > from
  })
}

function intersectsBlockSelection(from: number, to: number, selection: EditorSelection) {
  return selection.ranges.some((range) => range.empty
    ? range.from >= from && range.from <= to
    : range.from < to && range.to > from)
}

function overlapsRange(from: number, to: number, ranges: readonly { from: number; to: number }[]) {
  return ranges.some((range) => from < range.to && to > range.from)
}

function matchesDecorationRange(from: number, to: number, ranges: readonly SemanticRange[]) {
  return ranges.some((range) =>
    from === to
      ? from >= range.from && from <= range.to
      : from < range.to && to > range.from,
  )
}

function buildBlockActivationKey(kind: BlockSemanticCandidate['kind'], from: number, to: number) {
  return `b:${kind}:${from}:${to}`
}

function buildEquationActivationKey(from: number, to: number) {
  return buildBlockActivationKey('equation', from, to)
}

function parseSingleEquationSelectionKey(key: string) {
  const trimmed = key.trim()
  if (!trimmed) {
    return null
  }

  const match = trimmed.match(/^b:equation:(\d+):(\d+)$/)
  if (!match) {
    return null
  }

  return {
    from: Number(match[1]),
    to: Number(match[2]),
  }
}

function parseSingleBlockSelectionKey(key: string) {
  const trimmed = key.trim()
  if (!trimmed) {
    return null
  }

  const match = trimmed.match(/^b:([A-Za-z]+):(\d+):(\d+)$/)
  if (!match) {
    return null
  }

  return {
    kind: match[1] as BlockSemanticCandidate['kind'],
    from: Number(match[2]),
    to: Number(match[3]),
  }
}

function selectionHeadIntersectsRange(selection: EditorSelection, range: SourceRange) {
  const head = selection.main.head
  return head >= range.from && head <= range.to
}

function areDocumentChangesContainedInRange(
  changes: ChangeDesc,
  range: SourceRange,
) {
  let contained = true
  changes.iterChangedRanges((fromA, toA) => {
    if (fromA < range.from || toA > range.to) {
      contained = false
    }
  })
  return contained
}

function mapBlockActivationKey(
  key: string,
  changes: ChangeDesc,
) {
  const parsed = parseSingleBlockSelectionKey(key)
  if (!parsed) {
    return null
  }

  const from = changes.mapPos(parsed.from, -1)
  const to = changes.mapPos(parsed.to, 1)
  if (to < from) {
    return null
  }

  return buildBlockActivationKey(parsed.kind, from, to)
}

function mapEquationActivationKey(
  key: string,
  changes: ChangeDesc,
) {
  const parsed = parseSingleEquationSelectionKey(key)
  if (!parsed) {
    return null
  }

  const from = changes.mapPos(parsed.from, -1)
  const to = changes.mapPos(parsed.to, 1)
  if (to < from) {
    return null
  }

  return buildEquationActivationKey(from, to)
}

function isSingleBlockSelectionKey(key: string) {
  return key.trim() === '' || parseSingleBlockSelectionKey(key) !== null
}

function appendBlockCandidateDecorations(
  pendingDecorations: PendingDecoration[],
  candidate: BlockSemanticCandidate,
  _selection: EditorSelection | null,
  resources: SemanticResources,
  images: ImageReferences,
  activeBlockKey: string | null,
  activeEquationKey: string | null,
  snapshot?: SemanticSnapshot,
) {
  // Never cover the keyboard's editing position with a replacement widget.
  // Include the ending boundary: a block can consume the final newline too.
  const nextBlockActive = _selection?.main.empty && _selection.main.head === candidate.to &&
    activeBlockKey && parseSingleBlockSelectionKey(activeBlockKey)?.from === candidate.to
  if (candidate.kind !== 'equation' && _selection && !nextBlockActive &&
      intersectsBlockSelection(candidate.from, candidate.to, _selection)) return

  if (candidate.kind === 'markdownBlock') {
    const blockActivationKey = buildBlockActivationKey(candidate.kind, candidate.from, candidate.to)
    if (activeBlockKey === blockActivationKey) {
      return
    }

    const markdownBlockWidget = createMarkdownBlockRenderer(
      candidate, resources.assetBasePath, images, snapshot, resources,
    )
    pendingDecorations.push({
      from: candidate.from,
      to: candidate.to,
      decoration: Decoration.replace({
        block: true,
        widget: new SemanticWidget(
          candidate.from,
          candidate.to,
          markdownBlockWidget.signature,
          true,
          markdownBlockWidget.render,
          candidate.editRange,
          buildBlockActivationKey(candidate.kind, candidate.from, candidate.to),
        ),
      }),
    })
    return
  }

  if (candidate.kind === 'heading') {
    const blockActivationKey = buildBlockActivationKey(candidate.kind, candidate.from, candidate.to)
    if (activeBlockKey === blockActivationKey) {
      return
    }

    const headingWidget = createHeadingRenderer(candidate, resources.assetBasePath, images)
    pendingDecorations.push({
      from: candidate.from,
      to: candidate.to,
      decoration: Decoration.replace({
        block: true,
        widget: new SemanticWidget(
          candidate.from,
          candidate.to,
          headingWidget.signature,
          true,
          headingWidget.render,
          candidate.editRange,
          buildBlockActivationKey(candidate.kind, candidate.from, candidate.to),
        ),
      }),
    })
    return
  }

  if (candidate.kind === 'thematicBreak') {
    const blockActivationKey = buildBlockActivationKey(candidate.kind, candidate.from, candidate.to)
    if (activeBlockKey === blockActivationKey) {
      return
    }

    const thematicBreakWidget = createThematicBreakRenderer()
    pendingDecorations.push({
      from: candidate.from,
      to: candidate.to,
      decoration: Decoration.replace({
        block: true,
        widget: new SemanticWidget(
          candidate.from,
          candidate.to,
          thematicBreakWidget.signature,
          true,
          thematicBreakWidget.render,
          { from: candidate.from, to: candidate.to },
        ),
      }),
    })
    return
  }

  if (candidate.kind === 'equation') {
    appendEquationCandidateDecorations(
      pendingDecorations,
      candidate,
      _selection,
      activeBlockKey,
      activeEquationKey,
    )
    return
  }

  const blockActivationKey = buildBlockActivationKey(candidate.kind, candidate.from, candidate.to)
  if (activeBlockKey === blockActivationKey) {
    return
  }

  if (candidate.kind === 'figure') {
    const figureWidget = createFigureRenderer(candidate, resources.assetBasePath)
    pendingDecorations.push({
      from: candidate.from,
      to: candidate.to,
      decoration: Decoration.replace({
        block: true,
        widget: new SemanticWidget(
          candidate.from,
          candidate.to,
          figureWidget.signature,
          true,
          figureWidget.render,
          { from: candidate.from, to: candidate.to },
        ),
      }),
    })
    return
  }

  const tableWidget = createTableRenderer(candidate, resources.assetBasePath, images)
  pendingDecorations.push({
    from: candidate.from,
    to: candidate.to,
    decoration: Decoration.replace({
      block: true,
      widget: new SemanticWidget(
        candidate.from,
        candidate.to,
        tableWidget.signature,
        true,
        tableWidget.render,
        { from: candidate.from, to: candidate.to },
      ),
    }),
  })
}

function buildIncrementalBlockDecorations(
  snapshot: SemanticSnapshot,
  selection: EditorSelection | null,
  affectedRanges: readonly SemanticRange[],
  resources: SemanticResources,
  activeBlockKey: string | null,
  activeEquationKey: string | null,
) {
  const pendingDecorations: PendingDecoration[] = []

  for (const candidate of snapshot.blockCandidates) {
    if (affectedRanges.some((range) => candidate.from === range.from && candidate.to === range.to)) {
      appendBlockCandidateDecorations(
        pendingDecorations,
        candidate,
        selection,
        resources,
        snapshot.images,
        activeBlockKey,
        activeEquationKey,
        snapshot,
      )
    }
  }

  return pendingDecorations
    .sort((left, right) => left.from - right.from || left.to - right.to)
    .map((entry) => entry.decoration.range(entry.from, entry.to))
}

function getSelectionSemanticKey(
  selection: EditorSelection,
  snapshot: SemanticSnapshot,
): string {
  const tokens: string[] = []

  for (const candidate of snapshot.blockCandidates) {
    if (intersectsBlockSelection(candidate.from, candidate.to, selection)) {
      tokens.push(buildBlockActivationKey(candidate.kind, candidate.from, candidate.to))
    }
  }

  for (const candidate of snapshot.citationCandidates) {
    if (intersectsSelection(candidate.from, candidate.to, selection)) {
      tokens.push(`c:${candidate.from}:${candidate.to}`)
    }
  }

  for (const candidate of snapshot.referenceCandidates) {
    if (intersectsSelection(candidate.from, candidate.to, selection)) {
      tokens.push(`r:${candidate.from}:${candidate.to}`)
    }
  }

  for (const candidate of snapshot.inlineMathCandidates) {
    if (intersectsSelection(candidate.from, candidate.to, selection)) {
      tokens.push(`m:${candidate.from}:${candidate.to}`)
    }
  }

  return tokens.join('|')
}

function buildViewportSnapshot(view: EditorView): CodeEditorViewportSnapshot {
  const visibleBlocks = view.viewportLineBlocks
  const firstBlock = visibleBlocks[0]
  const lastBlock = visibleBlocks.at(-1) ?? firstBlock
  const centerBlock = visibleBlocks[Math.floor(visibleBlocks.length / 2)] ?? firstBlock

  if (!firstBlock || !lastBlock || !centerBlock) {
    return {
      topLine: 1,
      centerLine: 1,
      bottomLine: 1,
      scrollTop: view.scrollDOM.scrollTop,
    }
  }

  return {
    topLine: view.state.doc.lineAt(firstBlock.from).number,
    centerLine: view.state.doc.lineAt(centerBlock.from).number,
    bottomLine: view.state.doc.lineAt(lastBlock.to).number,
    scrollTop: view.scrollDOM.scrollTop,
  }
}

function buildCitationWidgets(
  candidates: readonly CitationCandidate[],
  bibliographyFiles: readonly MdtexResolvedTextFile[],
  citationStyle: CitationStyleSelection,
) {
  const citationHtml: Array<string | undefined> = []
  const citationNumbers = new Map<string, number>()
  const entryMap = buildCitationEntryMap(bibliographyFiles)
  const citedEntries: CitationEntry[] = []

  for (const candidate of candidates) {
    for (const id of candidate.ids) {
      const entry = entryMap.get(id)
      if (!entry) {
        continue
      }

      if (!citationNumbers.has(id)) {
        citationNumbers.set(id, citationNumbers.size + 1)
        citedEntries.push(entry)
      }
    }
  }

  if (citedEntries.length === 0) {
    return {
      citationHtml,
      citationNumbers,
      entryMap,
    }
  }

  try {
    const engine = getCslConfig().engine(citedEntries, citationStyle.template, 'en-US', 'html')
    const seenCitationIds: string[] = []

    for (const [index, candidate] of candidates.entries()) {
      const resolvedIds = candidate.ids.filter((id) => entryMap.has(id))
      if (resolvedIds.length === 0) {
        continue
      }

      const citationId = `mdtex-editor-cite-${index}`
      const [, updates] = engine.processCitationCluster(
        {
          citationID: citationId,
          citationItems: resolvedIds.map((id) => ({ id })),
          properties: {
            noteIndex: 0,
          },
        },
        seenCitationIds.map((seenId) => [seenId, 0]),
        [],
      )

      seenCitationIds.push(citationId)

      const currentCitation = updates.find((entry) => entry[2] === citationId)
      if (currentCitation?.[1]) {
        citationHtml[index] = sanitizeHtml(currentCitation[1])
      }
    }
  } catch {
    // Fall back to numeric chips if the CSL engine cannot be prepared.
  }

  return {
    citationHtml,
    citationNumbers,
    entryMap,
  }
}

function getCitationCacheKey(
  candidates: readonly CitationCandidate[],
  bibliographyFiles: readonly MdtexResolvedTextFile[],
  citationStyle: CitationStyleSelection,
) {
  const candidateKey = candidates
    .map((candidate) => candidate.ids.join('\u001f'))
    .join('\u001e')
  const bibliographyKey = bibliographyFiles
    .map((file) => `${file.path}\u0000${file.content.length}\u0000${hashString(file.content)}`)
    .join('\u001d')

  return [
    citationStyle.template,
    bibliographyKey,
    candidateKey,
  ].join('\u0001')
}

function getCitationWidgetSnapshot(
  snapshot: SemanticSnapshot,
  resources: SemanticResources,
): CitationWidgetSnapshot {
  const citationStyle = resolveCitationStyle(snapshot.citationTemplate, resources.cslFile)
  const cacheKey = getCitationCacheKey(
    snapshot.citationCandidates,
    resources.bibliographyFiles,
    citationStyle,
  )
  const cached = citationWidgetCache.get(cacheKey)

  if (cached) {
    touchCacheEntry(citationWidgetCache, cacheKey, cached)
    return cached
  }

  const next = buildCitationWidgets(
    snapshot.citationCandidates,
    resources.bibliographyFiles,
    citationStyle,
  )
  touchCacheEntry(citationWidgetCache, cacheKey, next)
  return next
}

function buildCitationWidgetHtml(
  candidate: CitationCandidate,
  renderedHtml: string | undefined,
  citationNumbers: Map<string, number>,
  entryMap: Map<string, CitationEntry>,
) {
  const unresolved = candidate.ids.filter((id) => !entryMap.has(id))

  if (renderedHtml) {
    const unresolvedHtml = unresolved.length
      ? `<span class="mdtex-citation-unresolved">${unresolved
          .map((id) => `?${escapeHtml(id)}`)
          .join(', ')}</span>`
      : ''

    return sanitizeHtml(
      `<span class="mdtex-citation-widget">${renderedHtml}${unresolvedHtml}</span>`,
    )
  }

  const numbers = candidate.ids
    .map((id) => citationNumbers.get(id))
    .filter((value): value is number => Boolean(value))
  const fallback =
    numbers.length > 0 ? `[${numbers.join(', ')}]` : unresolved.map((id) => `?${id}`).join(', ')

  return sanitizeHtml(
    `<span class="mdtex-citation-widget">${escapeHtml(
      fallback,
    )}</span>`,
  )
}

const inlineCache = new Map<string,string>()
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return
  // Release derived data only. EditorState owns history and unsaved edits.
  for (const cache of [semanticSnapshotCache,citationWidgetCache,inlineCache,
    equationPreviewRenderCache,headingRenderCache,markdownBlockRenderCache]) {
    while (cache.size > (cache === semanticSnapshotCache ? 1 : 24)) cache.delete(cache.keys().next().value!)
  }
})
function buildInlineMathHtml(candidate: InlineMathCandidate) {
  const hit = inlineCache.get(candidate.content)
  if (hit) return hit
  const html = sanitizeHtml(
    `<span class="mdtex-inline-math-widget">
      ${renderMathCached(candidate.content, {
        displayMode: false,
        output: 'htmlAndMathml',
        throwOnError: false,
        strict: 'ignore',
      })}
    </span>`,
  )
  if (html.length < 16000) touchCacheEntry(inlineCache, candidate.content, html, RENDER_CACHE_LIMIT)
  return html
}

function buildCollapsedEquationHtml(candidate: BlockEquationCandidate) {
  const numberHtml = candidate.number
    ? `<div class="mdtex-block-equation-number">(${candidate.number})</div>`
    : ''

  return sanitizeHtml(
    `<div class="mdtex-block-equation-collapsed ${candidate.number ? 'numbered' : ''}">
      <div class="mdtex-block-equation-hitbox" aria-hidden="true"></div>
      <div class="mdtex-block-equation-collapsed-body">
        ${renderMathCached(candidate.content, {
          displayMode: true,
          output: 'htmlAndMathml',
          throwOnError: false,
          strict: 'ignore',
        })}
      </div>
      ${numberHtml}
    </div>`,
  )
}

function buildEditingEquationPreviewHtml(candidate: BlockEquationCandidate) {
  const numberHtml = candidate.number
    ? `<div class="mdtex-block-equation-number">(${candidate.number})</div>`
    : ''

  return sanitizeHtml(
    `<div class="mdtex-block-equation-live ${candidate.number ? 'numbered' : ''}">
      <div class="mdtex-block-equation-live-meta">
        <span class="mdtex-block-equation-state">formula</span>
      </div>
      <div class="mdtex-block-equation-live-body">
        ${renderMathCached(candidate.content, {
          displayMode: true,
          output: 'htmlAndMathml',
          throwOnError: false,
          strict: 'ignore',
        })}
      </div>
      ${numberHtml}
    </div>`,
  )
}

function createEquationPreviewRenderer(
  candidate: BlockEquationCandidate,
  mode: 'collapsed' | 'editing',
) {
  const signature = [
    mode,
    candidate.content,
    candidate.label ?? '',
    candidate.number?.toString() ?? '',
  ].join('\u0000')
  const cacheKey = `equation-preview:${getSourceCacheKey(signature)}`
  let html = equationPreviewRenderCache.get(cacheKey)
  if (html) {
    touchCacheEntry(equationPreviewRenderCache, cacheKey, html, RENDER_CACHE_LIMIT)
  } else {
    html =
      mode === 'collapsed'
        ? buildCollapsedEquationHtml(candidate)
        : buildEditingEquationPreviewHtml(candidate)
    touchCacheEntry(equationPreviewRenderCache, cacheKey, html, RENDER_CACHE_LIMIT)
  }

  return {
    signature,
    render: (wrapper: HTMLElement) => {
      wrapper.classList.add('mdtex-equation-preview-slot')
      wrapper.innerHTML = html
    },
  }
}

function appendEquationCandidateDecorations(
  pendingDecorations: PendingDecoration[],
  candidate: BlockEquationCandidate,
  _selection: EditorSelection | null,
  activeBlockKey: string | null,
  activeEquationKey: string | null,
) {
  const equationActivationKey = buildEquationActivationKey(candidate.from, candidate.to)
  const equationMode =
    (_selection && intersectsBlockSelection(candidate.from, candidate.to, _selection)) ||
    activeEquationKey === equationActivationKey ||
    activeBlockKey === equationActivationKey
      ? 'editing'
      : 'collapsed'
  const equationPreview = createEquationPreviewRenderer(candidate, equationMode)

  if (equationMode === 'collapsed') {
    pendingDecorations.push({
      from: candidate.from,
      to: candidate.to,
      decoration: Decoration.replace({
        block: true,
        widget: new SemanticWidget(
          candidate.from,
          candidate.to,
          equationPreview.signature,
          true,
          equationPreview.render,
          candidate.editRange,
          null,
          equationActivationKey,
        ),
      }),
    })
    return
  }

  if (candidate.singleLine) {
    pendingDecorations.push({
      from: candidate.openingLineStart,
      to: candidate.openingLineStart,
      decoration: Decoration.line({
        attributes: {
          class:
            'mdtex-equation-source-line mdtex-equation-source-first mdtex-equation-source-last mdtex-equation-source-delimiter',
        },
      }),
    })
  } else {
    pendingDecorations.push({
      from: candidate.openingLineStart,
      to: candidate.openingLineStart,
      decoration: Decoration.line({
        attributes: {
          class: 'mdtex-equation-source-line mdtex-equation-source-first mdtex-equation-source-delimiter',
        },
      }),
    })
    for (const lineStart of candidate.bodyLineStarts) {
      pendingDecorations.push({
        from: lineStart,
        to: lineStart,
        decoration: Decoration.line({
          attributes: {
            class: 'mdtex-equation-source-line mdtex-equation-source-body',
          },
        }),
      })
    }
    pendingDecorations.push({
      from: candidate.closingLineStart,
      to: candidate.closingLineStart,
      decoration: Decoration.line({
        attributes: {
          class: 'mdtex-equation-source-line mdtex-equation-source-last mdtex-equation-source-delimiter',
        },
      }),
    })
  }

  pendingDecorations.push({
    from: candidate.to,
    to: candidate.to,
    decoration: Decoration.widget({
      block: true,
      side: 1,
      widget: new SemanticWidget(
        candidate.from,
        candidate.to,
        equationPreview.signature,
        true,
        equationPreview.render,
        null,
        '.mdtex-block-equation-live',
        null,
      ),
    }),
  })
}

function renderMarkdownWidget(source: string, images: ImageReferences) {
  // Reference definitions are shared across blocks, but the block parser can add new ones.
  const env = images && source.includes('[') ? { references: { ...images.references } } : {}
  return sanitizeHtml(renderBlocks(markdownRenderer, source, env))
}

function createHeadingRenderer(candidate: HeadingCandidate, base: string | null, images: ImageReferences) {
  const signature = [candidate.level, candidate.markdown, base, images?.key].join('\u0000')
  const cacheKey = `heading:${getSourceCacheKey(signature)}`
  let html = headingRenderCache.get(cacheKey)
  if (html) {
    touchCacheEntry(headingRenderCache, cacheKey, html, RENDER_CACHE_LIMIT)
  } else {
    html = renderMarkdownWidget(candidate.markdown, images)
    touchCacheEntry(headingRenderCache, cacheKey, html, RENDER_CACHE_LIMIT)
  }

  return {
    signature,
    render: (wrapper: HTMLElement) => {
      const shell = document.createElement('div')
      shell.className = `markdown-body mdtex-heading-widget level-${candidate.level}`
      setMarkdownHtml(shell, html, base)
      wrapper.append(shell)
    },
  }
}

function createThematicBreakRenderer() {
  return {
    signature: 'thematic-break',
    render: (wrapper: HTMLElement) => {
      const shell = document.createElement('div')
      shell.className = 'mdtex-thematic-break-widget'
      shell.innerHTML = '<hr />'
      wrapper.append(shell)
    },
  }
}

function createMarkdownBlockRenderer(candidate: MarkdownBlockCandidate, base: string | null, images: ImageReferences,
  snapshot: SemanticSnapshot | undefined, resources: SemanticResources) {
  const chips: {from: number; to: number; signature: string; render: SemanticWidgetRenderer}[] = []
  let markdown = candidate.markdown
  if (snapshot && containsReferenceOrCitationSyntax(markdown)) {
    for (const ref of snapshot.referenceCandidates) {
      if (ref.from >= candidate.from && ref.to <= candidate.to)
        chips.push({ ...ref, ...createReferenceRenderer(ref, snapshot.labelMap) })
    }
    snapshot.citationCandidates.forEach((cite, i) => {
      if (cite.from < candidate.from || cite.to > candidate.to) return
      const widgets = getCitationWidgetSnapshot(snapshot, resources)
      const html = buildCitationWidgetHtml(cite, widgets.citationHtml[i], widgets.citationNumbers, widgets.entryMap)
      chips.push({ ...cite, signature: html, render: el => { el.innerHTML = html } })
    })
    chips.sort((a,b) => b.from - a.from)
    chips.forEach((chip,i) => {
      markdown = markdown.slice(0, chip.from - candidate.from) + '\uE000' + i + '\uE001' +
        markdown.slice(chip.to - candidate.from)
    })
  }
  const signature = [candidate.markdown, base, images?.key, ...chips.map(c => c.signature)].join('\u0000')
  return {
    signature,
    render: (wrapper: HTMLElement) => {
      const cacheKey = `markdown-block:${getSourceCacheKey(signature)}`
      const cached = markdownBlockRenderCache.get(cacheKey) ?? renderMarkdownWidget(markdown, images)
      touchCacheEntry(markdownBlockRenderCache, cacheKey, cached, RENDER_CACHE_LIMIT)
      const shell = document.createElement('div')
      shell.className = 'mdtex-markdown-block markdown-body'
      setMarkdownHtml(shell, cached, base)
      if (chips.length) {
        const walker = document.createTreeWalker(shell, NodeFilter.SHOW_TEXT)
        const nodes: Text[] = []
        while (walker.nextNode()) nodes.push(walker.currentNode as Text)
        for (const node of nodes) {
          const parts = node.data.split(/\uE000(\d+)\uE001/)
          if (parts.length === 1) continue
          node.replaceWith(...parts.map((part, i) => {
            if (!(i % 2) || !chips[Number(part)]) return part
            const span = document.createElement('span')
            chips[Number(part)].render(span)
            return span
          }))
        }
      }
      wrapper.append(shell)
    },
  }
}

async function requestEditorTextInput(view: EditorView, label: string, currentValue: string) {
  const originalDocument = view.state.doc
  try {
    const nextValue = await requestTextInput(label, currentValue)
    // Dialogs are asynchronous: a tab can be closed or the document replaced
    // while waiting. Never apply a stale source range to a changed editor.
    return view.dom.isConnected && view.state.doc === originalDocument ? nextValue : null
  } catch (error) {
    console.error('Unable to open editor text input', error)
    return null
  }
}

async function promptToReplaceRange(
  wrapper: HTMLElement,
  range: SourceRange,
  currentValue: string,
  label: string,
) {
  const view = findEditorViewFromDom(wrapper)
  if (!view) {
    return
  }

  const nextValue = await requestEditorTextInput(view, label, currentValue)
  if (nextValue === null) return

  replaceWidgetSourceRange(view, range, nextValue)
}

function getTableBodyLines(view: EditorView, candidate: TableCandidate) {
  const bodyText = view.state.doc.sliceString(candidate.bodyRange.from, candidate.bodyRange.to)
  const trimmedBody = bodyText.endsWith('\n') ? bodyText.slice(0, -1) : bodyText
  return trimmedBody.split('\n')
}

function addTableRow(wrapper: HTMLElement, candidate: TableCandidate) {
  const view = findEditorViewFromDom(wrapper)
  if (!view) {
    return
  }

  const blankRow = normalizeMarkdownTableRow(Array.from({ length: candidate.columnCount }, () => ''))
  replaceWidgetSourceRange(view, {from:candidate.bodyRange.to, to:candidate.bodyRange.to}, `${blankRow}\n`)
}

function addTableColumn(wrapper: HTMLElement, candidate: TableCandidate) {
  const view = findEditorViewFromDom(wrapper)
  if (!view) {
    return
  }

  const lines = getTableBodyLines(view, candidate).filter((line) => line.length > 0)

  if (lines.length < 2) {
    return
  }

  const rewrittenLines = lines.map((line, index) => {
    const cells = splitMarkdownTableRow(line)

    if (index === 0) {
      return normalizeMarkdownTableRow([...cells, `Column ${cells.length + 1}`])
    }

    if (index === 1) {
      return normalizeMarkdownTableRow([...cells, '---'])
    }

    return normalizeMarkdownTableRow([...cells, ''])
  })

  replaceWidgetSourceRange(view, candidate.bodyRange, `${rewrittenLines.join('\n')}\n`)
}

async function editTableCell(
  wrapper: HTMLElement,
  candidate: TableCandidate,
  rowIndex: number,
  columnIndex: number,
) {
  const view = findEditorViewFromDom(wrapper)
  if (!view) {
    return
  }

  const lines = getTableBodyLines(view, candidate)

  if (lines.length < 2) {
    return
  }

  const targetLineIndex = rowIndex === 0 ? 0 : rowIndex + 1
  if (targetLineIndex >= lines.length) {
    return
  }

  const cells = splitMarkdownTableRow(lines[targetLineIndex])
  if (columnIndex >= cells.length) {
    return
  }

  const nextValue = await requestEditorTextInput(view, 'Edit table cell', cells[columnIndex] ?? '')
  if (nextValue === null) {
    return
  }

  cells[columnIndex] = nextValue
  lines[targetLineIndex] = normalizeMarkdownTableRow(cells)
  replaceWidgetSourceRange(view, candidate.bodyRange, `${lines.join('\n')}\n`)
}

function createFigureRenderer(candidate: FigureCandidate, assetBasePath: string | null) {
  const resolvedSrc = resolveFigureSource(candidate.src, assetBasePath)
  const signature = [
    candidate.src,
    candidate.caption,
    candidate.label,
    String(candidate.number),
    candidate.width ?? '',
    candidate.align ?? '',
    resolvedSrc ?? '',
  ].join('\u0000')

  const render: SemanticWidgetRenderer = (wrapper) => {
    const figure = document.createElement('figure')
    figure.className = 'mdtex-block-widget-shell mdtex-block-figure-widget'
    if (candidate.align) {
      figure.dataset.align = candidate.align
      figure.style.justifyItems =
        candidate.align === 'left'
          ? 'start'
          : candidate.align === 'right'
            ? 'end'
            : 'center'
    }

    const frame = document.createElement('div')
    frame.className = 'mdtex-block-figure-frame'
    if (candidate.width) {
      frame.style.width = candidate.width
      frame.style.maxWidth = '100%'
    }

    if (resolvedSrc) {
      const image = document.createElement('img')
      image.className = 'mdtex-block-figure-image'
      image.alt = candidate.caption
      image.src = resolvedSrc
      if (candidate.width) {
        image.style.width = '100%'
      }
      image.addEventListener('error', () => {
        frame.replaceChildren()
        const fallback = document.createElement('div')
        fallback.className = 'mdtex-block-figure-placeholder'
        fallback.textContent = `Could not load image: ${candidate.src}`
        frame.append(fallback)
      })
      frame.append(image)
    } else {
      const placeholder = document.createElement('div')
      placeholder.className = 'mdtex-block-figure-placeholder'
      placeholder.textContent = 'Save the document to load this image.'
      frame.append(placeholder)
    }

    const caption = document.createElement('figcaption')
    caption.className = 'mdtex-block-figure-caption'
    caption.textContent = `Figure ${candidate.number}. ${candidate.caption}`

    const footer = document.createElement('div')
    footer.className = 'mdtex-block-widget-footer'

    const path = document.createElement('span')
    path.className = 'mdtex-block-figure-path'
    path.textContent = [
      candidate.label,
      candidate.src,
      candidate.width ? `width=${candidate.width}` : null,
      candidate.align ? `align=${candidate.align}` : null,
    ]
      .filter(Boolean)
      .join(' · ')

    const actions = document.createElement('div')
    actions.className = 'mdtex-widget-actions'

    const captionButton = document.createElement('button')
    captionButton.textContent = 'Caption'
    configureWidgetButton(captionButton, () =>
      promptToReplaceRange(
        wrapper,
        candidate.captionRange,
        candidate.caption,
        'Edit figure caption',
      ))

    const pathButton = document.createElement('button')
    pathButton.textContent = 'Path'
    configureWidgetButton(pathButton, () =>
      promptToReplaceRange(wrapper, candidate.srcRange, candidate.src, 'Edit image path'))

    const labelButton = document.createElement('button')
    labelButton.textContent = 'Label'
    configureWidgetButton(labelButton, () =>
      promptToReplaceRange(wrapper, candidate.labelRange, candidate.label, 'Edit figure label'))

    const widthButton = document.createElement('button')
    widthButton.textContent = 'Width'
    configureWidgetButton(widthButton, async () => {
      const view = findEditorViewFromDom(wrapper)
      if (!view) return
      const nextWidth = await requestEditorTextInput(
        view,
        'Edit image width (empty to clear)',
        candidate.width ?? '',
      )
      if (nextWidth === null) {
        return
      }

      updateFigureLine(view, candidate, {
        width: nextWidth.trim() || null,
      })
    })

    const alignButton = document.createElement('button')
    alignButton.textContent = 'Align'
    configureWidgetButton(alignButton, async () => {
      const view = findEditorViewFromDom(wrapper)
      if (!view) return
      const nextAlign = await requestEditorTextInput(
        view,
        'Edit image alignment: left, center, right (empty to clear)',
        candidate.align ?? '',
      )
      if (nextAlign === null) {
        return
      }

      updateFigureLine(view, candidate, {
        align: normalizeFigureAlign(nextAlign),
      })
    })

    actions.append(captionButton, pathButton, labelButton, widthButton, alignButton)
    footer.append(actions, path)
    figure.append(frame, caption, footer)
    wrapper.append(figure)
  }

  return {
    signature,
    render,
  }
}

function createTableRenderer(candidate: TableCandidate, base: string | null, images: ImageReferences) {
  const signature = [
    candidate.markdown,
    candidate.caption,
    candidate.label,
    String(candidate.number),
    String(candidate.columnCount),
    base,
    images?.key,
  ].join('\u0000')

  const render: SemanticWidgetRenderer = (wrapper) => {
    const container = document.createElement('figure')
    container.className = 'mdtex-block-widget-shell mdtex-block-table-widget'

    const shell = document.createElement('div')
    shell.className = 'mdtex-block-table-shell'
    setMarkdownHtml(shell, renderMarkdownWidget(candidate.markdown, images), base)

    const rowElements = [...shell.querySelectorAll('tr')]
    rowElements.forEach((rowElement, rowIndex) => {
      const cellElements = [...rowElement.children]
      cellElements.forEach((cellElement, columnIndex) => {
        if (!(cellElement instanceof HTMLElement)) {
          return
        }

        cellElement.title = 'Click to edit this cell'
        cellElement.addEventListener('mousedown', (event) => {
          event.preventDefault()
          event.stopPropagation()
        })
        cellElement.addEventListener('click', async (event) => {
          event.preventDefault()
          event.stopPropagation()
          try {
            await editTableCell(wrapper, candidate, rowIndex, columnIndex)
          } catch (error) {
            console.error('Unable to edit table cell', error)
          }
        })
      })
    })

    const caption = document.createElement('figcaption')
    caption.className = 'mdtex-block-table-caption'
    caption.textContent = `Table ${candidate.number}. ${candidate.caption}`

    const footer = document.createElement('div')
    footer.className = 'mdtex-block-widget-footer'

    const actions = document.createElement('div')
    actions.className = 'mdtex-widget-actions'

    const addRowButton = document.createElement('button')
    addRowButton.textContent = '+ Row'
    configureWidgetButton(addRowButton, () => {
      addTableRow(wrapper, candidate)
    })

    const addColumnButton = document.createElement('button')
    addColumnButton.textContent = '+ Col'
    configureWidgetButton(addColumnButton, () => {
      addTableColumn(wrapper, candidate)
    })

    const captionButton = document.createElement('button')
    captionButton.textContent = 'Caption'
    configureWidgetButton(captionButton, () =>
      promptToReplaceRange(
        wrapper,
        candidate.captionRange,
        candidate.caption,
        'Edit table caption',
      ))

    actions.append(addRowButton, addColumnButton, captionButton)

    const meta = document.createElement('span')
    meta.className = 'mdtex-block-figure-path'
    meta.textContent = `${candidate.label} · ${candidate.columnCount} cols`

    footer.append(actions, meta)
    container.append(shell, caption, footer)
    wrapper.append(container)
  }

  return {
    signature,
    render,
  }
}

function createReferenceRenderer(
  candidate: ReferenceCandidate,
  labels: ReadonlyMap<string, LabelRecord>,
) {
  const resolved = labels.get(candidate.label)
  const signature = [
    candidate.label,
    resolved?.kind ?? 'missing',
    resolved?.number?.toString() ?? 'missing',
    resolved ? `${resolved.range.from}:${resolved.range.to}` : 'missing',
  ].join('\u0000')

  const render: SemanticWidgetRenderer = (wrapper) => {
    const chip = document.createElement('span')
    chip.className = `mdtex-reference-widget ${resolved ? '' : 'unresolved'}`.trim()

    const body = document.createElement('span')
    body.textContent = resolved
      ? resolved.kind === 'eq'
        ? `Eq. (${resolved.number})`
        : resolved.kind === 'fig'
          ? `Figure ${resolved.number}`
          : `Table ${resolved.number}`
      : `??(${candidate.label})`
    chip.title = resolved
      ? `${candidate.label}`
      : `Undefined cross reference ${candidate.label}`

    chip.append(body)
    wrapper.append(chip)

    if (!resolved) {
      return
    }

    const jumpButton = document.createElement('button')
    jumpButton.textContent = 'Jump'
    configureWidgetButton(jumpButton, () => {
      const view = findEditorViewFromDom(wrapper)
      if (!view) {
        return
      }

      selectSourceRange(view, resolved.range)
    })
    wrapper.append(jumpButton)
  }

  return {
    signature,
    render,
  }
}

class SemanticWidget extends WidgetType {
  private readonly from: number
  private readonly to: number
  private readonly signature: string
  private readonly block: boolean
  private readonly renderer: SemanticWidgetRenderer
  private readonly focusRange: SourceRange | null
  private readonly blockActivationKey: string | null
  private readonly activationKey: string | null
  private readonly activateOnPointer: boolean

  constructor(
    from: number,
    to: number,
    signature: string,
    block: boolean,
    renderer: SemanticWidgetRenderer,
    focusRange: SourceRange | null = null,
    blockActivationKey: string | null = null,
    activationKey: string | null = null,
    activateOnPointer = false,
  ) {
    super()
    this.from = from
    this.to = to
    this.signature = signature
    this.block = block
    this.renderer = renderer
    this.focusRange = focusRange
    this.blockActivationKey = blockActivationKey
    this.activationKey = activationKey
    this.activateOnPointer = activateOnPointer
  }

  get prose(){
    const kind=this.blockActivationKey&&parseSingleBlockSelectionKey(this.blockActivationKey)?.kind
    return kind==='heading'||kind==='markdownBlock'
  }
  eq(other: SemanticWidget) {
    return (
      this.from === other.from &&
      this.to === other.to &&
      this.signature === other.signature &&
      this.block === other.block
    )
  }

  toDOM(view: EditorView) {
    const wrapper = document.createElement(this.block ? 'div' : 'span')
    wrapper.className = `mdtex-editor-widget ${this.block ? 'block' : 'inline'}`
    this.renderer(wrapper)
    if (wrapper.querySelector("img")) wrapper.dataset.imageSpan = String(this.to - this.from)
    if (this.focusRange || this.activationKey || this.activateOnPointer) {
      const fallback = Math.max(0, (this.focusRange?.from ?? this.from) - this.from)
      bindRenderedText(wrapper, view, this.to - this.from, fallback, ({ anchor, from, to }) => {
        // Mapped decorations can survive an edit above this block.
        const key = this.blockActivationKey && parseSingleBlockSelectionKey(this.blockActivationKey)?.kind
        const equation = this.activationKey ? buildEquationActivationKey(from, to) : null
        view.dispatch({
          selection: { anchor },
          effects: [
            localEdit.of(true),
            setActiveBlockKey.of(key ? buildBlockActivationKey(key, from, to) : equation),
            setActiveEquationKey.of(equation),
          ],
          scrollIntoView: true,
        })
        view.focus()
      })
    }
    return wrapper
  }

  ignoreEvent() {
    return true
  }
}

class DisclosureWidget extends WidgetType {
  readonly fold: Disclosure
  readonly path: string
  readonly open: boolean
  constructor(fold: Disclosure, path: string, open: boolean) {
    super()
    this.fold = fold
    this.path = path
    this.open = open
  }
  eq(other: DisclosureWidget) {
    return this.fold === other.fold && this.open === other.open && this.path === other.path
  }
  toDOM(view: EditorView) {
    const { fold, open, path } = this
    const node = document.createElement('div')
    node.className = 'mdtex-editor-widget block markdown-body mdtex-fold-header'
    node.innerHTML = disclosureHeader(markdownRenderer, fold, open) +
      (open && fold.inline ? sanitizeHtml(renderBlocks(markdownRenderer, fold.inline)) : '') + '</details>'
    const summary = node.querySelector('summary')!
    summary.onmousedown = e => e.preventDefault()
    summary.onclick = e => {
      e.preventDefault()
      e.stopPropagation()
      const top = summary.getBoundingClientRect().top
      const from = view.posAtDOM(node)
      const selection = view.state.selection.main
      setExpanded(path, fold, !open)
      view.dispatch({
        selection: open && selection.to > from && selection.from < from + fold.to - fold.from
          ? { anchor: from } : undefined,
        effects: [localEdit.of(false), refreshSemanticDecorations.of(undefined)],
      })
      const current = view.contentDOM.querySelector<HTMLElement>('[data-fold-key="' + fold.key + '"] > summary')
      if (current) {
        view.scrollDOM.scrollTop += current.getBoundingClientRect().top - top
        if (!e.detail) current.focus({ preventScroll: true })
      }
    }
    return node
  }
  ignoreEvent() { return true }
}

function foldDecorations(folds: Disclosure[], path: string, selection: EditorSelection | null) {
  const result: PendingDecoration[] = []
  let hiddenUntil = -1
  for (const f of folds) {
    if (f.from < hiddenUntil) continue
    const open = expanded(path, f)
    // Let keyboard editing expose the tags at the cursor like other blocks.
    const head = selection?.main.head ?? -1
    if (head < f.from || head >= f.body) {
      result.push({ from: f.from, to: open ? f.body : f.to, decoration: Decoration.replace({
        widget: new DisclosureWidget(f, path, open), block: true,
      }) })
      if (!open) { hiddenUntil = f.to; continue }
    }
    if (f.close < f.to && (head < f.close || head >= f.to)) {
      result.push({ from: f.close, to: f.to, decoration: Decoration.replace({ block: true }) })
    }
  }
  return result.sort((a, b) => a.from - b.from)
}

function buildSemanticDecorations(
  state: EditorView['state'],
  resources: SemanticResources,
  isFocused: boolean,
  activeBlockKey: string | null,
  activeEquationKey: string | null,
) {
  const builder = new RangeSetBuilder<Decoration>()
  if (resources.surfaceMode === 'source') {
    return builder.finish()
  }

  if (resources.documentFormat === 'tex') {
    return buildTexWritingDecorations(state, resources, isFocused)
  }

  const pendingDecorations: PendingDecoration[] = []
  const source = state.doc.toString()
  const snapshot = getSemanticSnapshot(source)
  const {
    blockCandidates,
    labelMap,
    referenceCandidates,
    citationCandidates,
    inlineMathCandidates,
  } = snapshot
  const selection = isFocused ? state.selection : null

  const structural = foldDecorations(snapshot.folds, resources.foldPath, selection)
  const hidden = (range: SourceRange) => {
    let lo = 0, hi = structural.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (structural[mid].to <= range.from) lo = mid + 1
      else hi = mid
    }
    return lo < structural.length && structural[lo].from < range.to
  }
  for (const candidate of blockCandidates) {
    if (hidden(candidate)) continue
    appendBlockCandidateDecorations(
      pendingDecorations,
      candidate,
      selection,
      resources,
      snapshot.images,
      activeBlockKey,
      activeEquationKey,
      snapshot,
    )
  }

  const citationWidgets =
    citationCandidates.length > 0 ? getCitationWidgetSnapshot(snapshot, resources) : null

  for (const candidate of referenceCandidates) {
    if (hidden(candidate)) continue
    if (overlapsRange(candidate.from, candidate.to, snapshot.blockRanges)) continue
    if (selection && intersectsSelection(candidate.from, candidate.to, selection)) {
      continue
    }

    const referenceWidget = createReferenceRenderer(candidate, labelMap)
    pendingDecorations.push({
      from: candidate.from,
      to: candidate.to,
      decoration: Decoration.replace({
        widget: new SemanticWidget(
          candidate.from,
          candidate.to,
          referenceWidget.signature,
          false,
          referenceWidget.render,
        ),
      }),
    })
  }

  for (const candidate of citationCandidates) {
    if (hidden(candidate)) continue
    if (overlapsRange(candidate.from, candidate.to, snapshot.blockRanges)) continue
    if ((selection && intersectsSelection(candidate.from, candidate.to, selection)) || !citationWidgets) {
      continue
    }

    const snapshotIndex = citationCandidates.findIndex(
      (entry) => entry.from === candidate.from && entry.to === candidate.to,
    )
    if (snapshotIndex < 0) {
      continue
    }

    const html = buildCitationWidgetHtml(
      candidate,
      citationWidgets.citationHtml[snapshotIndex],
      citationWidgets.citationNumbers,
      citationWidgets.entryMap,
    )

    pendingDecorations.push({
      from: candidate.from,
      to: candidate.to,
      decoration: Decoration.replace({
        widget: new SemanticWidget(candidate.from, candidate.to, html, false, (wrapper) => {
          wrapper.innerHTML = html
        }),
      }),
    })
  }

  for (const candidate of inlineMathCandidates) {
    if (hidden(candidate)) continue
    if (selection && intersectsSelection(candidate.from, candidate.to, selection)) {
      continue
    }

    // CodeMirror calls toDOM only for the viewport. Keeping the whole
    // rendered formula in each decoration also bloats parked undo states.
    pendingDecorations.push({
      from: candidate.from,
      to: candidate.to,
      decoration: Decoration.replace({
        widget: new SemanticWidget(candidate.from, candidate.to, 'math:' + candidate.content, false, (wrapper) => {
          wrapper.innerHTML = buildInlineMathHtml(candidate)
        }, { from: candidate.from + 1, to: candidate.to }),
      }),
    })
  }

  pendingDecorations.push(...structural)
  pendingDecorations
    .sort((left, right) => left.from - right.from || left.to - right.to)
    .forEach((entry) => {
      builder.add(entry.from, entry.to, entry.decoration)
    })

  return builder.finish()
}

import {reviewSlot} from '../lib/reviewSlot'
import {applyDisk,diskEdit} from '../lib/externalEdit'
// A change confined to an isolated prose paragraph or ATX heading can't
// change numbering, reference definitions, math delimiters or block structure.
// Map the untouched ranges, keeping their lazy widgets and measured heights.
function patchProse(value: SemanticDecorationState, tr: import('@codemirror/state').Transaction) {
  let first=-1,last=-1,count=0
  tr.changes.iterChangedRanges((a,b)=>{first=a;last=b;count++})
  if(count!==1)return
  const old=tr.startState.doc, next=tr.newDoc
  if(old.lines!==next.lines)return
  const line=old.lineAt(first)
  if(last>line.to || (line.number>1&&old.line(line.number-1).length) ||
    (line.number<old.lines&&old.line(line.number+1).length))return
  const after=next.line(line.number)
  const simple=/^(#{1,6} )?[\p{L}][\p{L}\p{N} .,，。！？、；：“”‘’（）…!?]*$/u
  const before=simple.exec(line.text)
  const match=simple.exec(after.text)
  if(!before||!match||before[1]!==match[1])return
  const end=line.to+(line.number<old.lines?1:0)
  let found=false
  value.decorations.between(line.from,end,(a,b,d)=>{
    if(a===line.from&&b===end&&d.spec.widget?.prose)found=true
  })
  if(!found)return
  const to=after.to+(line.number<next.lines?1:0)
  const candidate=collectBlockSemanticCandidates(after.text)[0]
  if(!candidate||(candidate.kind!=='markdownBlock'&&candidate.kind!=='heading'))return
  candidate.from=after.from
  candidate.to=to
  candidate.editRange={from:candidate.editRange.from+after.from,to:candidate.editRange.to+after.from}
  const add:PendingDecoration[]=[]
  appendBlockCandidateDecorations(add,candidate,null,value.resources,imageReferences(markdownRenderer,after.text),null,null)
  const retained=value.decorations.update({filterFrom:line.from,filterTo:end,filter:(a,b)=>a!==line.from||b!==end})
  return retained.map(tr.changes).update({add:add.map(x=>x.decoration.range(x.from,x.to))})
}

const semanticDecorationsField = StateField.define<SemanticDecorationState>({
  create(state) {
    const resources = DEFAULT_SEMANTIC_RESOURCES
    return {
      resources,
      decorations: buildSemanticDecorations(state, resources, false, null, null),
      selectionKey: '',
      isFocused: false,
      activeBlockKey: null,
      activeEquationKey: null,
    }
  },
  update(value, transaction) {
    let resources = value.resources
    let shouldRebuild = false
    let selectionKey = value.selectionKey
    let isFocused = editingAfter(transaction, value.isFocused)
    if (isFocused !== value.isFocused) shouldRebuild = true
    let activeBlockKey = value.activeBlockKey
    let activeEquationKey = value.activeEquationKey
    let activeBlockChanged = false
    let activeEquationChanged = false

    for (const effect of transaction.effects) {
      if (effect.is(setSemanticResources)) {
        if (resources.surfaceMode !== effect.value.surfaceMode) isFocused = false
        resources = effect.value
        shouldRebuild = true
        continue
      }


      if (effect.is(setActiveBlockKey)) {
        activeBlockKey = effect.value
        activeBlockChanged = activeBlockKey !== value.activeBlockKey
        shouldRebuild = true
        continue
      }

      if (effect.is(setActiveEquationKey)) {
        activeEquationKey = effect.value
        activeEquationChanged = activeEquationKey !== value.activeEquationKey
        shouldRebuild = true
        continue
      }

      if (effect.is(refreshSemanticDecorations)) {
        shouldRebuild = true
      }
    }

    if (transaction.annotation(diskEdit)&&transaction.docChanged&&!isFocused&&!shouldRebuild&&
      !activeBlockKey&&!activeEquationKey&&resources.documentFormat==='markdown'&&resources.surfaceMode==='writing'){
      const decorations=patchProse(value,transaction)
      if(decorations)return {...value,decorations}
    }
    if (resources.documentFormat === 'tex' && resources.surfaceMode === 'writing') {
      if(transaction.annotation(diskEdit))shouldRebuild=true
      // Keep typing synchronous and cheap; the existing idle refresh renders
      // changed TeX blocks after 220 ms. CodeMirror retains source and undo.
      return {
        resources,
        isFocused,
        selectionKey: '',
        activeBlockKey: null,
        activeEquationKey: null,
        decorations: transaction.docChanged && !shouldRebuild
          ? value.decorations.map(transaction.changes)
          : buildTexWritingDecorations(transaction.state, resources, isFocused),
      }
    }

    if (
      transaction.docChanged &&
      resources.surfaceMode === 'writing' &&
      isFocused &&
      !shouldRebuild &&
      !activeBlockChanged &&
      !activeEquationChanged
    ) {
      const previousActiveBlock = activeBlockKey
        ? parseSingleBlockSelectionKey(activeBlockKey)
        : null
      const previousActiveEquation = activeEquationKey
        ? parseSingleEquationSelectionKey(activeEquationKey)
        : null
      const changesInsideActiveBlock =
        previousActiveBlock !== null &&
        areDocumentChangesContainedInRange(transaction.changes, previousActiveBlock)
      const changesInsideActiveEquation =
        previousActiveEquation !== null &&
        areDocumentChangesContainedInRange(transaction.changes, previousActiveEquation)

      if (changesInsideActiveBlock || changesInsideActiveEquation) {
        const mappedBlockKey =
          activeBlockKey && changesInsideActiveBlock
            ? mapBlockActivationKey(activeBlockKey, transaction.changes)
            : activeBlockKey
        const mappedEquationKey =
          activeEquationKey && changesInsideActiveEquation
            ? mapEquationActivationKey(activeEquationKey, transaction.changes)
            : activeEquationKey
        const mappedBlockRange = mappedBlockKey
          ? parseSingleBlockSelectionKey(mappedBlockKey)
          : null
        const mappedEquationRange = mappedEquationKey
          ? parseSingleEquationSelectionKey(mappedEquationKey)
          : null
        const activeEditRange = mappedEquationRange ?? mappedBlockRange

        if (activeEditRange && selectionHeadIntersectsRange(transaction.state.selection, activeEditRange)) {
          return {
            resources,
            decorations: value.decorations.map(transaction.changes),
            selectionKey,
            isFocused,
            activeBlockKey: mappedBlockKey,
            activeEquationKey: mappedEquationKey,
          }
        }
      }
    }

    if (transaction.docChanged) {
      shouldRebuild = true
    }

    const searching = transaction.isUserEvent('select.search') || transaction.isUserEvent('select.jump') || transaction.isUserEvent('move.agent') || transaction.isUserEvent('move.history')
    const snapshot = resources.surfaceMode === 'writing' && (isFocused || searching)
      ? getSemanticSnapshot(transaction.state.doc.toString()) : null
    if (snapshot && resources.documentFormat === 'markdown') {
      const doc = transaction.state.doc
      const { folds } = snapshot
      if (transaction.selection && folds.length) {
        const pos = transaction.state.selection.main.from
        const line = doc.lineAt(pos).number - 1
        if (searching || folds.some(f => pos >= f.body && pos < f.close && !expanded(resources.foldPath, f))) {
          if (revealDisclosures(resources.foldPath, folds, line)) shouldRebuild = true
        }
        const before = transaction.startState.selection.main.head, after = transaction.state.selection.main.head
        if (folds.some(f => [before, after].some(p => (p >= f.from && p < f.body) || (p >= f.close && p < f.to))))
          shouldRebuild = true
      }
    }
    if (snapshot && isFocused) {
      const nextSelectionKey = getSelectionSemanticKey(transaction.state.selection, snapshot)
      const previousEquation = parseSingleEquationSelectionKey(value.selectionKey)
      const nextEquation = parseSingleEquationSelectionKey(nextSelectionKey)
      const previousActiveBlock = value.activeBlockKey
        ? parseSingleBlockSelectionKey(value.activeBlockKey)
        : null
      const nextActiveBlock = activeBlockKey ? parseSingleBlockSelectionKey(activeBlockKey) : null
      const previousActiveEquation = value.activeEquationKey
        ? parseSingleEquationSelectionKey(value.activeEquationKey)
        : null

      if (!activeEquationChanged && activeEquationKey !== null) {
        const activeEquationRange = parseSingleEquationSelectionKey(activeEquationKey)
        if (
          activeEquationRange &&
          !intersectsSelection(
            activeEquationRange.from,
            activeEquationRange.to,
            transaction.state.selection,
          )
        ) {
          activeEquationKey = null
          activeEquationChanged = true
          shouldRebuild = true
        }
      }

      if (!activeBlockChanged && activeBlockKey !== null) {
        const activeBlockRange = parseSingleBlockSelectionKey(activeBlockKey)
        if (
          activeBlockRange &&
          !intersectsSelection(
            activeBlockRange.from,
            activeBlockRange.to,
            transaction.state.selection,
          )
        ) {
          activeBlockKey = null
          activeBlockChanged = true
          shouldRebuild = true
        }
      }

      const nextActiveEquation = activeEquationKey
        ? parseSingleEquationSelectionKey(activeEquationKey)
        : null

      if (!transaction.docChanged) {
        const semanticSelectionChanged = nextSelectionKey !== value.selectionKey
        if (activeBlockChanged || activeEquationChanged || semanticSelectionChanged) {
          const canUseEquationIncrementalUpdate =
            isSingleBlockSelectionKey(value.selectionKey) &&
            isSingleBlockSelectionKey(nextSelectionKey)
          const affectedRanges = [
            previousActiveBlock,
            nextActiveBlock,
            previousEquation,
            nextEquation,
            previousActiveEquation,
            nextActiveEquation,
          ].filter((range, index, ranges): range is SemanticRange => {
            if (!range) {
              return false
            }

            return ranges.findIndex(
              (entry) => entry?.from === range.from && entry?.to === range.to,
            ) === index
          })

          if (!snapshot.folds.length && canUseEquationIncrementalUpdate && affectedRanges.length > 0) {
            const incrementalDecorations = buildIncrementalBlockDecorations(
              snapshot,
              transaction.state.selection,
              affectedRanges,
              resources,
              activeBlockKey,
              activeEquationKey,
            )

            if (incrementalDecorations.length > 0) {
              return {
                resources,
                decorations: value.decorations.update({
                  filter: (from, to) => !matchesDecorationRange(from, to, affectedRanges),
                  add: incrementalDecorations,
                }),
                selectionKey: nextSelectionKey,
                isFocused,
                activeBlockKey,
                activeEquationKey,
              }
            }
          }

          shouldRebuild = true
        }
      }

      selectionKey = nextSelectionKey
    } else {
      selectionKey = ''
      if (!activeBlockChanged && activeBlockKey !== null) {
        activeBlockKey = null
        shouldRebuild = true
      }
      if (!activeEquationChanged && activeEquationKey !== null) {
        activeEquationKey = null
        shouldRebuild = true
      }
    }

    if (
      !shouldRebuild &&
      resources === value.resources &&
      selectionKey === value.selectionKey &&
      isFocused === value.isFocused &&
      activeBlockKey === value.activeBlockKey &&
      activeEquationKey === value.activeEquationKey
    ) {
      return value
    }

    return {
      resources,
      decorations: shouldRebuild
        ? buildSemanticDecorations(
            transaction.state,
            resources,
            isFocused,
            activeBlockKey,
            activeEquationKey,
          )
        : value.decorations,
      selectionKey,
      isFocused,
      activeBlockKey,
      activeEquationKey,
    }
  },
})

export const CodeEditor = forwardRef<CodeEditorHandle, CodeEditorProps>(function CodeEditor({
  locked = false,
  pastePath = null,
  onPasteFailure,
  value,
  onChange,
  onSourceDoubleClick,
  documentId,
  historyCache,
  onViewportChange,
  bibliographyFiles = [],
  cslFile = null,
  assetBasePath = null,
  mode = 'source',
  documentFormat = 'markdown',
  languageMode = 'en',
  initialViewState = null,
}: CodeEditorProps, ref) {
  const phrasesCompartment = useRef(new Compartment())
  const pasteOptions = useRef({ documentId, pastePath, documentFormat, onPasteFailure })
  useLayoutEffect(() => { pasteOptions.current = { documentId, pastePath, documentFormat, onPasteFailure } })
  const initialLock = useRef(locked)
  const initialLanguage = useRef(languageMode)
  const historyIdentityRef = useRef({ documentId, historyCache })
  const hostRef = useRef<HTMLDivElement | null>(null)
  const viewRef = useRef<EditorView | null>(null)
  const onChangeRef = useRef(onChange)
  const onSourceDoubleClickRef = useRef(onSourceDoubleClick)
  const onViewportChangeRef = useRef(onViewportChange)
  const initialValueRef = useRef(value)
  const initialModeRef = useRef(mode)
  const initialFormatRef = useRef(documentFormat)
  const initialViewStateRef = useRef<CodeEditorViewState>(initialViewState ?? { selection: null, scrollTop: 0 })
  const modeThemeRef = useRef(modeThemeCompartment)
  const initialResourcesRef = useRef<SemanticResources>({
    foldPath: assetBasePath ?? documentId ?? '',
    bibliographyFiles,
    cslFile,
    assetBasePath,
    surfaceMode: mode,
    documentFormat,
  })
  const currentModeRef = useRef(mode)
  const localDocumentValueRef = useRef(value)
  const hasLocalDocumentEditsRef = useRef(false)
  const applyingExternalValueRef = useRef(false)
  const semanticRefreshTimerRef = useRef<number | null>(null)

  useEffect(() => {
    onChangeRef.current = onChange
  }, [onChange])

  useEffect(() => {
    onSourceDoubleClickRef.current = onSourceDoubleClick
  }, [onSourceDoubleClick])

  useEffect(() => {
    onViewportChangeRef.current = onViewportChange
  }, [onViewportChange])

  useEffect(() => {
    initialViewStateRef.current = initialViewState ?? { selection: null, scrollTop: 0 }
  }, [initialViewState])

  const scheduleSemanticRefresh = useCallback(function refresh(view: EditorView) {
    if (currentModeRef.current !== 'writing') {
      return
    }

    if (semanticRefreshTimerRef.current !== null) {
      window.clearTimeout(semanticRefreshTimerRef.current)
    }

    semanticRefreshTimerRef.current = window.setTimeout(() => {
      semanticRefreshTimerRef.current = null
      if (viewRef.current !== view) {
        return
      }

      if (view.composing) {
        refresh(view)
        return
      }

      view.dispatch({
        effects: refreshSemanticDecorations.of(undefined),
      })
    }, 220)
  }, [])

  useImperativeHandle(
    ref,
    () => ({
      search: () => { if (viewRef.current) openSearchPanel(viewRef.current) },
      measure: () => viewRef.current?.requestMeasure(),
      imageView: () => viewRef.current,
      composing: () => !!viewRef.current?.composing,
      getDocumentValue: () => {
        const view = viewRef.current
        return view ? view.state.doc.toString() : initialValueRef.current
      },
      getViewState: () => {
        const view = viewRef.current
        if (!view) {
          return initialViewStateRef.current
        }

        const selection = view.state.selection.main
        return {
          selection: {
            anchor: selection.anchor,
            head: selection.head,
          },
          scrollTop: view.scrollDOM.scrollTop,
        }
      },
      getViewportSnapshot: () => {
        const view = viewRef.current
        if (!view) {
          return {
            topLine: 1,
            centerLine: 1,
            bottomLine: 1,
            scrollTop: initialViewStateRef.current.scrollTop,
          }
        }

        return buildViewportSnapshot(view)
      },
      focus: () => {
        viewRef.current?.focus()
      },
      focusAtCoords: (clientX, clientY) => {
        const view = viewRef.current
        if (!view) {
          return false
        }

        const pos = view.posAtCoords({ x: clientX, y: clientY })
        if (pos === null) {
          view.focus()
          return false
        }

        const selection = view.state.selection.main
        if (!selection.empty && pos >= selection.from && pos <= selection.to) {
          view.focus()
          return true
        }

        view.dispatch({
          selection: { anchor: pos },
          scrollIntoView: false,
        })
        view.focus()
        return true
      },
      selectAll: () => {
        const view = viewRef.current
        if (!view) {
          return
        }

        view.focus()
        view.dispatch({
          selection: {
            anchor: 0,
            head: view.state.doc.length,
          },
          scrollIntoView: true,
        })
      },
      selectSourceRange: (from, to) => {
        const view = viewRef.current
        if (!view) return
        const anchor = Math.max(0, Math.min(view.state.doc.length, from))
        const head = Math.max(anchor, Math.min(view.state.doc.length, to))
        view.dispatch({
          selection: { anchor, head },
          userEvent: 'select.jump',
          effects: EditorView.scrollIntoView(anchor, { y: 'center' }),
        })
        view.focus()
      },
      undo: () => {
        const view = viewRef.current
        if (view) {
          undo(view)
        }
      },
      redo: () => {
        const view = viewRef.current
        if (view) {
          redo(view)
        }
      },
      getDisabledCommands: () => {
        const view = viewRef.current
        if (!view) return ['undo', 'redo', 'cut', 'copy']
        return [undoDepth(view.state) === 0 ? 'undo' : '', redoDepth(view.state) === 0 ? 'redo' : '', view.state.selection.main.empty ? 'cut' : '', view.state.selection.main.empty ? 'copy' : ''].filter(Boolean)
      },
      getSelectedText: () => {
        const view = viewRef.current
        return view ? getPrimarySelectionText(view) : ''
      },
      replaceSelection: (text, selectInserted = true) => {
        const view = viewRef.current
        if (view) {
          replacePrimarySelection(view, text, selectInserted)
        }
      },
      wrapSelection: (prefix, suffix = prefix, fallbackText = '') => {
        const view = viewRef.current
        if (view) {
          wrapPrimarySelection(view, prefix, suffix, fallbackText)
        }
      },
      setParagraph: () => {
        const view = viewRef.current
        if (view) {
          setParagraphOnSelection(view)
        }
      },
      setHeading: (level) => {
        const view = viewRef.current
        if (view) {
          setHeadingOnSelection(view, level)
        }
      },
      toggleBlockquote: () => {
        const view = viewRef.current
        if (view) {
          togglePrefixedLines(
            view,
            /^\s*>\s?/,
            (line) => line.replace(/^\s*>\s?/, ''),
            (line) => `> ${line}`,
          )
        }
      },
      toggleBulletList: () => {
        const view = viewRef.current
        if (view) {
          togglePrefixedLines(
            view,
            /^\s*(?:[-+*])\s+/,
            (line) => line.replace(/^\s*(?:[-+*])\s+/, ''),
            (line) => `- ${line}`,
          )
        }
      },
      toggleOrderedList: () => {
        const view = viewRef.current
        if (view) {
          togglePrefixedLines(
            view,
            /^\s*\d+\.\s+/,
            (line) => line.replace(/^\s*\d+\.\s+/, ''),
            (line, index) => `${index + 1}. ${line}`,
          )
        }
      },
      toggleTaskList: () => {
        const view = viewRef.current
        if (view) {
          togglePrefixedLines(
            view,
            /^\s*-\s\[(?: |x|X)\]\s+/,
            (line) => line.replace(/^\s*-\s\[(?: |x|X)\]\s+/, ''),
            (line) => `- [ ] ${line}`,
          )
        }
      },
    }),
    [],
  )

  useEffect(() => {
    const view = viewRef.current
    currentModeRef.current = mode
    if (!view) {
      return
    }

    const nextResources: SemanticResources = {
      foldPath: assetBasePath ?? documentId ?? '',
      bibliographyFiles,
      cslFile,
      assetBasePath,
      surfaceMode: mode,
    documentFormat,
    }
    initialResourcesRef.current = nextResources

    view.dispatch({
      effects: [
        setSemanticResources.of(nextResources),
        modeThemeRef.current.reconfigure(getModeThemeExtension(mode)),
        languageCompartment.reconfigure(getLanguageExtension(documentFormat)),
      ],
    })
  }, [assetBasePath, bibliographyFiles, cslFile, documentFormat, documentId, mode])

  useLayoutEffect(() => {
    if (!hostRef.current) {
      return
    }

    const updateListener = EditorView.updateListener.of((update) => {
      if (currentModeRef.current === 'source' && update.transactions.some(t =>
        t.isUserEvent('select.search') || t.isUserEvent('select.jump'))) {
        const line = update.state.doc.lineAt(update.state.selection.main.from).number
        update.view.dom.dispatchEvent(new CustomEvent('mdtex-reveal-line', { bubbles: true, detail: line }))
      }
      if (update.docChanged) {
        const nextDocumentValue = update.state.doc.toString()
        localDocumentValueRef.current = nextDocumentValue
        if (applyingExternalValueRef.current) {
          hasLocalDocumentEditsRef.current = false
        } else {
          hasLocalDocumentEditsRef.current = true
          onChangeRef.current(nextDocumentValue)
          scheduleSemanticRefresh(update.view)
        }
      }

      if (update.docChanged || update.viewportChanged || update.geometryChanged) {
        onViewportChangeRef.current?.(buildViewportSnapshot(update.view))
      }
    })

    const extensions = [
      search({ top: true }),
      markdownPaste(() => pasteOptions.current),
      basicSetup,
      access.of(permission(initialLock.current)),
      EditorState.changeFilter.of(tr => !tr.docChanged || !tr.startState.readOnly || applyingExternalValueRef.current),
      phrasesCompartment.current.of(EditorState.phrases.of(initialLanguage.current === 'zh' ? SEARCH_ZH : {})),
      // A wrapped logical line may fill an entire paragraph. Its opaque
      // background must not cover CodeMirror's selection layer during a drag.
      EditorView.editorAttributes.of((view) => ({
        class: view.state.selection.ranges.some((range) => !range.empty) ? 'mdtex-has-selection' : '',
      })),
        documentCompletion(() => initialResourcesRef.current),
        languageCompartment.of(getLanguageExtension(initialFormatRef.current)),
        modeThemeRef.current.of(getModeThemeExtension(initialModeRef.current)),
        editorTheme,
        EditorView.lineWrapping,
        updateListener,
        EditorView.domEventHandlers({
          dblclick(event, view) {
            const position = view.posAtCoords({ x: event.clientX, y: event.clientY })
            if (position !== null) onSourceDoubleClickRef.current?.(view.state.doc.lineAt(position).number)
            return false // Preserve normal word selection and editor focus.
          },
        }),
        localEditing,
        semanticDecorationsField,
        EditorView.editorAttributes.from(semanticDecorationsField, v =>
          ({ class: v.resources.surfaceMode === 'writing' && !v.isFocused && v.decorations.size > 0 ? 'rendered-idle' : '' })),
        EditorView.decorations.from(semanticDecorationsField, (value) => value.decorations),
      ]
    const identity = historyIdentityRef.current
    const cachedState = identity.documentId ? identity.historyCache?.get(identity.documentId) : undefined
    const state = cachedState && cachedState.doc.toString() === initialValueRef.current.replace(/\r\n?/g, '\n')
      ? cachedState.update({ effects: StateEffect.reconfigure.of([extensions,reviewSlot.keep?.(cachedState)??[]]) }).state
      : EditorState.create({ doc: initialValueRef.current, extensions })
    const view = new EditorView({ state, parent: hostRef.current })

    view.dispatch({
      effects: [
        setSemanticResources.of(initialResourcesRef.current),
        localEdit.of(false),
      ],
    })

    const initialSelection = initialViewStateRef.current.selection
    if (initialSelection) {
      view.dispatch({
        selection: {
          anchor: Math.max(0, Math.min(view.state.doc.length, initialSelection.anchor)),
          head: Math.max(0, Math.min(view.state.doc.length, initialSelection.head)),
        },
      })
    }

    const initialScrollTop = initialViewStateRef.current.scrollTop
    let restoreScrollFrame = 0
    if (initialScrollTop > 0) {
      restoreScrollFrame = requestAnimationFrame(() => {
        restoreScrollFrame = 0
        if (viewRef.current === view) {
          view.scrollDOM.scrollTop = initialScrollTop
          // Restoring scrollTop can happen after CodeMirror's first measurement.
          // Explicitly measure the restored viewport instead of relying on a
          // browser scroll event to replace its offscreen virtualized lines.
          view.requestMeasure()
          // The first measurement replaces estimated wrapped-line heights and
          // may adjust the scroll anchor. Restore the saved pixel offset once
          // more after that measurement so returning to a view does not drift.
          restoreScrollFrame = requestAnimationFrame(() => {
            restoreScrollFrame = 0
            if (viewRef.current !== view) return
            view.scrollDOM.scrollTop = initialScrollTop
            view.requestMeasure()
          })
        }
      })
    }

    viewRef.current = view

    let animationFrame = 0
    const handleScroll = () => {
      if (animationFrame !== 0) {
        return
      }

      animationFrame = requestAnimationFrame(() => {
        animationFrame = 0
        if (viewRef.current === view) {
          onViewportChangeRef.current?.(buildViewportSnapshot(view))
        }
      })
    }

    view.scrollDOM.addEventListener('scroll', handleScroll, { passive: true })
    onViewportChangeRef.current?.(buildViewportSnapshot(view))

  return () => {
      if (restoreScrollFrame !== 0) {
        cancelAnimationFrame(restoreScrollFrame)
      }
      view.scrollDOM.removeEventListener('scroll', handleScroll)
      if (animationFrame !== 0) {
        cancelAnimationFrame(animationFrame)
      }
      if (semanticRefreshTimerRef.current !== null) {
        window.clearTimeout(semanticRefreshTimerRef.current)
        semanticRefreshTimerRef.current = null
      }
      if (identity.documentId && identity.historyCache) {
        identity.historyCache.set(identity.documentId, view.state)
      }
      view.destroy()
      viewRef.current = null
    }
  }, [scheduleSemanticRefresh])

  useEffect(() => {
    const view = viewRef.current
    if (!view) {
      return
    }

    const current = view.state.doc.toString()
    const normalized=value.replace(/\r\n?/g,'\n')
    if (current === normalized) {
      localDocumentValueRef.current = value
      hasLocalDocumentEditsRef.current = false
      return
    }

    if (hasLocalDocumentEditsRef.current) {
      return
    }

    localDocumentValueRef.current = value
    applyingExternalValueRef.current = true
    try {
      applyDisk(view,current,normalized)
    } finally {
      applyingExternalValueRef.current = false
    }
  }, [value])

  useEffect(() => {
    viewRef.current?.dispatch({ effects: phrasesCompartment.current.reconfigure(EditorState.phrases.of(languageMode === 'zh' ? SEARCH_ZH : {})) })
  }, [languageMode])


  useEffect(() => {
    const view = viewRef.current
    if (view && view.state.readOnly !== locked) view.dispatch({ effects: access.reconfigure(permission(locked)) })
  }, [locked])

  return <div className={`code-editor mode-${mode} format-${documentFormat}`} ref={hostRef} />
})
