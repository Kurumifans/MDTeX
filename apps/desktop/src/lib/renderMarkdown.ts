import type { Config } from 'dompurify'
import { expanded, type Disclosure } from './markdownFolds'
import { disclosureHeader } from './disclosureView'
import { markdownEngine, renderBlocks } from './markdownEngine'
import { markdownPurifier as DOMPurify, resolveImages, resolveFigureSource } from './markdownImageDom.ts'
import {citationRuntime,prepareCitations} from './citationRuntime'
import { renderMathCached } from './mathRenderCache'
import MarkdownIt from 'markdown-it'

import { serializePreviewNode } from './previewDom'
import type { ParsedDocumentSource, ParsedPreviewAnchor } from './documentMetadata'
import {
  normalizeInlineTexMathDelimiters,
} from './texMathDelimiters'

type SemanticKind = 'eq' | 'fig' | 'tbl' | 'sec'
type FigureAlign = 'left' | 'center' | 'right'

type BibliographyFile = {
  path: string
  content: string
}

type CslStyleFile = {
  path: string
  content: string
} | null

export type PreviewDiagnostic = {
  severity: 'error' | 'warning'
  line: number
  message: string
}

export type PreviewStats = {
  equations: number
  figures: number
  tables: number
  crossReferences: number
  citations: number
  bibliographyEntries: number
}

export type RenderedPreview = {
  html: string
  blocks?: string[]
  formulas?: string[]
  diagnostics: PreviewDiagnostic[]
  stats: PreviewStats
}

export type PreviewUiText = {
  openLabel: string
  downloadLabel: string
  copyLinkLabel: string
  loadingPdfPreview: string
  figurePrefix: string
  tablePrefix: string
  equationPrefix: string
  referencesLabel: string
}

type LabelRecord = {
  kind: SemanticKind
  label: string
  number: number
  targetId: string
  line: number
  referenceText?: string
}

type EquationRecord = {
  key: string
  content: string
  label: string | null
  number: number | null
  targetId: string | null
}

type FigureRecord = {
  key: string
  src: string
  textContent?: string
  caption: string
  label: string
  number: number
  targetId: string
  width: string | null
  align: FigureAlign | null
  aliases: FigureAliasRecord[]
}

type FigureAliasRecord = {
  label: string
  referenceSuffix: string | null
}

type TableRecord = {
  key: string
  markdown: string
  caption: string
  label: string
  number: number
  targetId: string
}

type ReferenceRecord = {
  key: string
  label: string
  kind: SemanticKind
  line: number
}

type CitationRecord = {
  key: string
  ids: string[]
  line: number
  textual?: boolean
}

type SemanticModel = {
  markdownSource: string
  diagnostics: PreviewDiagnostic[]
  labels: Map<string, LabelRecord>
  equations: EquationRecord[]
  figures: FigureRecord[]
  tables: TableRecord[]
  references: ReferenceRecord[]
  citations: CitationRecord[]
  bibliographyPlaceholderSeen: boolean
}

type CitationEntry = Record<string, unknown> & {
  id?: string
  'citation-key'?: string
}

type CitationStyleSelection = {
  template: string
  label: string
}

type CitationRenderState = {
  citationNumbers: Map<string, number>
  citationHtml: Map<string, string>
  citedEntries: CitationEntry[]
  bibliographyHtml: string | null
  bibliographyEntryIds: string[]
  entryMap: Map<string, CitationEntry>
}

type CiteprocClusterResult = [
  {
    bibchange?: boolean
    citation_errors?: string[]
  },
  Array<[number, string, string]>,
]

type CiteprocBibliographyMeta = {
  bibstart?: string
  bibend?: string
  entry_ids?: string[][]
  bibliography_errors?: string[]
}

type CiteprocEngine = {
  processCitationCluster: (
    citation: {
      citationID: string
      citationItems: Array<{ id: string }>
      properties: { noteIndex: number; mode?: 'composite' }
    },
    citationsPre: Array<[string, number]>,
    citationsPost: Array<[string, number]>,
  ) => CiteprocClusterResult
  makeBibliography: () => [CiteprocBibliographyMeta, string[]]
}

const DEFAULT_PREVIEW_UI_TEXT: PreviewUiText = {
  openLabel: 'Open',
  downloadLabel: 'Download',
  copyLinkLabel: 'Copy Link',
  loadingPdfPreview: 'Loading PDF preview...',
  figurePrefix: 'Figure',
  tablePrefix: 'Table',
  equationPrefix: 'Eq.',
  referencesLabel: 'References',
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
  ) => CiteprocEngine
}

const deferredMath = new WeakMap<MarkdownIt, Map<string, string>>()
const mathFragments = new Map<string, HTMLTemplateElement>()
let mathFragmentCharacters = 0

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { mathFragments.clear(); mathFragmentCharacters = 0 }
  })
}

export function cloneMathFragment(html: string) {
  let template = mathFragments.get(html)
  if (!template) {
    template = document.createElement('template')
    template.innerHTML = sanitizeFragment(html)
    if (html.length <= 450_000) {
      while (mathFragments.size >= 96 || mathFragmentCharacters + html.length > 450_000) {
        const key = mathFragments.keys().next().value!
        mathFragmentCharacters -= key.length
        mathFragments.delete(key)
      }
      mathFragments.set(html, template)
      mathFragmentCharacters += html.length
    }
  }
  return template.content.cloneNode(true)
}
function createMarkdownRenderer(katexMacros: Record<string, string> = {}) {
  const markdown = markdownEngine(katexMacros)

  // Sanitize math once, then insert cloned fragments after cleaning prose.
  const fragments = new Map<string, string>()
  deferredMath.set(markdown, fragments)
  for (const name of Object.keys(markdown.renderer.rules).filter(name => name.startsWith('math'))) {
    const render = markdown.renderer.rules[name]!
    markdown.renderer.rules[name] = (...args) => {
      const key = String(fragments.size)
      fragments.set(key, render(...args))
      return `<mdtex-math data-key="${key}"></mdtex-math>`
    }
  }
  return markdown
}

const LABEL_PATTERN = '[A-Za-z0-9][A-Za-z0-9:_-]*'
const CITATION_KEY_PATTERN = '[A-Za-z0-9_][A-Za-z0-9:.#$%&+?<>~/_-]*'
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
const TEXT_FIGURE_RE = new RegExp(`^<mdtex-text-figure data-label="(fig:${LABEL_PATTERN})" data-align="(left|center|right|none)" data-caption="([^"]*)" data-content="([^"]*)"></mdtex-text-figure>$`)
const TABLE_CAPTION_RE = new RegExp(
  `^Table:\\s+(.+?)\\s*\\{#(tbl:${LABEL_PATTERN})\\}\\s*$`,
)
const REFERENCE_RE = /(?<!\\)@(eq|fig|tbl|sec):([A-Za-z0-9][A-Za-z0-9:_-]*)/g
const CITATION_CLUSTER_RE = new RegExp(
  `\\[((?:\\s*-?@${CITATION_KEY_PATTERN}\\s*(?:;\\s*-?@${CITATION_KEY_PATTERN}\\s*)*))\\](\\{\\.mdtex-citet\\})?`,
  'g',
)
const SINGLE_CITATION_RE = new RegExp(`-?@(${CITATION_KEY_PATTERN})`, 'g')
const FENCE_RE = /^\s*(```|~~~)/
const REFS_DIV_OPEN_RE = /^:::\s*\{#refs\}\s*$/
const REFS_DIV_CLOSE_RE = /^:::\s*$/
const SOURCE_ANCHOR_RE =
  /^<mdtex-anchor\b[^>]*\bdata-source-anchor="([^"]+)"[^>]*\bdata-source-start="(\d+)"[^>]*><\/mdtex-anchor>\s*$/
const DEFAULT_CITATION_TEMPLATE = 'vancouver'
const BUILTIN_CITATION_TEMPLATES = new Map<string, string>([
  ['apa', 'apa'],
  ['harvard', 'harvard1'],
  ['harvard1', 'harvard1'],
  ['vancouver', 'vancouver'],
])

const SANITIZE_CONFIG: Config = {
  USE_PROFILES: {
    html: true,
    svg: true,
    mathMl: true,
  },
  ADD_TAGS: [
    'mdtex-math',
    'mdtex-anchor',
    'mdtex-equation',
    'mdtex-figure',
    'mdtex-table',
    'mdtex-ref',
    'mdtex-citation',
    'mdtex-bibliography',
    'mdtex-raw-block',
  ],
  ADD_ATTR: [
    'data-key',
    'data-source-anchor',
    'data-kind',
    'data-source-start',
    'data-source-end',
    'data-mdtex-action',
    'data-copy-text',
    'data-pdf-src',
    'data-pdf-asset',
    'data-pdf-title',
    'download',
  ],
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
  const aliasesMatch = attributeTail.match(/(?:^|\s)aliases=([^\s}]+)/i)

  return {
    width: widthMatch?.[1]?.trim() || null,
    align: normalizeFigureAlign(alignMatch?.[1]),
    aliases:
      aliasesMatch?.[1]
        ?.split(',')
        .map((entry) => entry.trim())
        .filter(Boolean)
        .map((entry) => {
          const [label, referenceSuffix] = entry.split('@', 2)
          return {
            label,
            referenceSuffix: referenceSuffix?.trim() || null,
          }
        }) ?? [],
  }
}



function buildTargetId(label: string) {
  return `mdtex-${label.replace(/[^A-Za-z0-9_-]+/g, '-')}`
}

function buildCitationTargetId(id: string) {
  return `mdtex-bib-${id.replace(/[^A-Za-z0-9_-]+/g, '-')}`
}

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

function sanitizeFragment(html: string) {
  return DOMPurify.sanitize(html, SANITIZE_CONFIG)
}

function isPdfAssetPath(src: string) {
  return /\.pdf(?:$|[?#])/i.test(src)
}

function toPlainTextCaption(input: string) {
  return input
    .replace(/\$([^$]+)\$/g, '$1')
    .replace(/\\\((.+?)\\\)/g, '$1')
    .replace(/\\\[(.+?)\\\]/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
    .replace(/[*_~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function renderInlineRichText(markdownRenderer: MarkdownIt, content: string) {
  return sanitizeFragment(markdownRenderer.renderInline(normalizeInlineTexMathDelimiters(content)))
}

function registerLabel(
  labels: Map<string, LabelRecord>,
  diagnostics: PreviewDiagnostic[],
  label: string,
  kind: SemanticKind,
  number: number,
  line: number,
) {
  const existing = labels.get(label)
  if (existing) {
    diagnostics.push({
      severity: 'warning',
      line,
      message: `Duplicate label \`${label}\`; first defined on line ${existing.line}.`,
    })
    return {
      record: existing,
      isDuplicate: true,
    }
  }

  const record: LabelRecord = {
    kind,
    label,
    number,
    targetId: buildTargetId(label),
    line,
  }

  labels.set(label, record)
  return {
    record,
    isDuplicate: false,
  }
}

function registerAliasLabel(
  labels: Map<string, LabelRecord>,
  diagnostics: PreviewDiagnostic[],
  label: string,
  number: number,
  line: number,
  targetId: string,
  referenceText: string,
) {
  const existing = labels.get(label)
  if (existing) {
    diagnostics.push({
      severity: 'warning',
      line,
      message: `Duplicate label \`${label}\`; first defined on line ${existing.line}.`,
    })
    return
  }

  labels.set(label, {
    kind: 'fig',
    label,
    number,
    targetId,
    line,
    referenceText,
  })
}

function splitInlineCodeSegments(line: string) {
  return line.split(/(`[^`]*`)/g)
}

function replaceSemanticTokensInLine(
  line: string,
  lineNumber: number,
  references: ReferenceRecord[],
  citations: CitationRecord[],
) {
  return splitInlineCodeSegments(line)
    .map((segment, index) => {
      if (index % 2 === 1) {
        return segment
      }

      const withCitations = segment.replace(CITATION_CLUSTER_RE, (_match, cluster: string, textual: string | undefined) => {
        const ids = [...cluster.matchAll(SINGLE_CITATION_RE)].map((entry) => entry[1])
        const key = `cite-${citations.length}`

        citations.push({
          key,
          ids,
          line: lineNumber,
          textual: Boolean(textual),
        })

        return `<mdtex-citation data-key="${key}"></mdtex-citation>`
      })

      return withCitations.replace(REFERENCE_RE, (_match, rawKind: SemanticKind, tail: string) => {
        const label = `${rawKind}:${tail}`
        const key = `ref-${references.length}`

        references.push({
          key,
          label,
          kind: rawKind,
          line: lineNumber,
        })

        return `<mdtex-ref data-key="${key}"></mdtex-ref>`
      })
    })
    .join('')
    .replace(/\\@(eq|fig|tbl):/g, '@$1:')
}

function isLikelyTableRow(line: string) {
  return /^\s*\|?.+\|.+\|?\s*$/.test(line)
}

function isTableSeparator(line: string) {
  return /^\s*\|?[:\-\s|]+\|[:\-\s|]*\s*$/.test(line)
}

function analyzeSource(source: string, lineOffset: number, anchors: ParsedPreviewAnchor[] = [],
  folding?: RenderMarkdownOptions['folding'], md?: MarkdownIt): SemanticModel {
  const starts = folding && new Map(folding.folds.map(f => [f.first, f]))
  const ends = folding && new Map<number, number>()
  const anchorsByLine = new Map(anchors.map(anchor => [anchor.sourceLineStart, anchor]))
  const lines = source.split(/\r?\n/)
  const outputLines: string[] = []
  const diagnostics: PreviewDiagnostic[] = []
  const labels = new Map<string, LabelRecord>()
  const equations: EquationRecord[] = []
  const figures: FigureRecord[] = []
  const tables: TableRecord[] = []
  const references: ReferenceRecord[] = []
  const citations: CitationRecord[] = []

  let equationCounter = 0
  let figureCounter = 0
  let tableCounter = 0
  let inFence = false
  let lineIndex = 0
  let bibliographyPlaceholderSeen = false
  let currentSourceLineOverride: number | null = null

  while (lineIndex < lines.length) {
    const rawLine = lines[lineIndex]
    const end = ends?.get(lineIndex)
    if (end !== undefined) {
      // Analyze every line for global numbering, but never render closed bodies.
      if (end >= 0) outputLines.length = end
      outputLines.push('', '</details>', '')
      lineIndex++
      continue
    }
    const sourceAnchor = anchorsByLine.get(lineOffset + lineIndex + 1)
    if (sourceAnchor) {
      outputLines.push('', `<mdtex-anchor data-source-anchor="${sourceAnchor.id}" data-kind="${sourceAnchor.kind}" data-source-start="${sourceAnchor.sourceLineStart}" data-source-end="${sourceAnchor.sourceLineEnd}"></mdtex-anchor>`, '')
    }
    if (folding?.unmatched.has(lineIndex)) {
      // An unfinished opening tag must not swallow the rest of the preview.
      outputLines.push(rawLine.replace('<', '&lt;'))
      lineIndex++
      continue
    }
    const fold = starts?.get(lineIndex)
    if (fold && md && folding && ends) {
      const open = expanded(folding.path, fold)
      outputLines.push('', disclosureHeader(md, fold, open), '')
      if (fold.inline !== undefined) {
        if (open) outputLines.push(fold.inline)
        outputLines.push('', '</details>', '')
      } else ends.set(fold.last, open ? -1 : outputLines.length)
      lineIndex = fold.content
      continue
    }
    const anchorMatch = rawLine.trim().match(SOURCE_ANCHOR_RE)
    if (anchorMatch) {
      currentSourceLineOverride = Number(anchorMatch[2]) || null
      outputLines.push(rawLine)
      lineIndex += 1
      continue
    }

    const lineNumber = currentSourceLineOverride ?? lineOffset + lineIndex + 1

    if (FENCE_RE.test(rawLine)) {
      inFence = !inFence
      outputLines.push(rawLine)
      lineIndex += 1
      continue
    }

    if (inFence) {
      outputLines.push(rawLine)
      lineIndex += 1
      continue
    }

    const sectionMarker = /^<mdtex-section data-label="(sec:[A-Za-z0-9][A-Za-z0-9:_-]*)" data-number="(\d+(?:\.\d+)*)"><\/mdtex-section>$/.exec(rawLine.trim())
    if (sectionMarker) {
      const registration = registerLabel(labels, diagnostics, sectionMarker[1], 'sec', Number(sectionMarker[2].split('.')[0]), lineNumber)
      if (!registration.isDuplicate) registration.record.referenceText = sectionMarker[2]
      outputLines.push(`<span id="${registration.record.targetId}"></span>`)
      lineIndex++
      continue
    }

    if (
      REFS_DIV_OPEN_RE.test(rawLine.trim()) &&
      REFS_DIV_CLOSE_RE.test(lines[lineIndex + 1]?.trim() ?? '')
    ) {
      outputLines.push('<mdtex-bibliography data-key="refs"></mdtex-bibliography>')
      bibliographyPlaceholderSeen = true
      lineIndex += 2
      continue
    }

    const trimmedLine = rawLine.trim()
    const isDollarEquationOpen = trimmedLine === '$$'
    const isBracketEquationOpen = BRACKET_EQUATION_OPEN_RE.test(trimmedLine)

    if (isDollarEquationOpen || isBracketEquationOpen) {
      const closingRegex = isDollarEquationOpen ? EQUATION_CLOSE_RE : BRACKET_EQUATION_CLOSE_RE
      let closingIndex = lineIndex + 1

      while (closingIndex < lines.length && !closingRegex.test(lines[closingIndex].trim())) {
        closingIndex += 1
      }

      if (closingIndex < lines.length) {
        const closingLine = lines[closingIndex].trim()
        const closingMatch = closingLine.match(closingRegex)
        const equationBody = lines.slice(lineIndex + 1, closingIndex).join('\n')
        const label = closingMatch?.[1] ?? null
        const key = `eq-${equations.length}`

        let number: number | null = null
        let targetId: string | null = null

        if (label) {
          equationCounter += 1
          const registration = registerLabel(
            labels,
            diagnostics,
            label,
            'eq',
            equationCounter,
            lineNumber,
          )
          number = equationCounter
          targetId = registration.isDuplicate
            ? `${buildTargetId(label)}-duplicate-${lineNumber}`
            : registration.record.targetId
        }

        equations.push({
          key,
          content: equationBody,
          label,
          number,
          targetId,
        })

        outputLines.push(`<mdtex-equation data-key="${key}"></mdtex-equation>`)
        lineIndex = closingIndex + 1
        continue
      }
    }

    const singleLineEquationMatch =
      trimmedLine.match(SINGLE_LINE_EQUATION_RE) ??
      trimmedLine.match(SINGLE_LINE_BRACKET_EQUATION_RE)
    if (singleLineEquationMatch) {
      const [, rawContent, label] = singleLineEquationMatch
      const key = `eq-${equations.length}`
      const content = rawContent.trim()

      let number: number | null = null
      let targetId: string | null = null

      if (label) {
        equationCounter += 1
        const registration = registerLabel(
          labels,
          diagnostics,
          label,
          'eq',
          equationCounter,
          lineNumber,
        )
        number = equationCounter
        targetId = registration.isDuplicate
          ? `${buildTargetId(label)}-duplicate-${lineNumber}`
          : registration.record.targetId
      }

      equations.push({
        key,
        content,
        label: label ?? null,
        number,
        targetId,
      })

      outputLines.push(`<mdtex-equation data-key="${key}"></mdtex-equation>`)
      lineIndex += 1
      continue
    }

    const textFigureMatch = rawLine.trim().match(TEXT_FIGURE_RE)
    const figureMatch = rawLine.trim().match(FIGURE_RE)
    if (textFigureMatch) {
      const [, label, align, encodedCaption, encodedContent] = textFigureMatch
      let caption: string, textContent: string
      try {
        caption = decodeURIComponent(encodedCaption)
        textContent = decodeURIComponent(encodedContent)
      } catch {
        diagnostics.push({ severity: 'error', line: lineNumber, message: 'Invalid text figure encoding; original marker is shown.' })
        outputLines.push(`<pre>${rawLine.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')}</pre>`)
        lineIndex++
        continue
      }
      figureCounter++
      const registration = registerLabel(labels, diagnostics, label, 'fig', figureCounter, lineNumber)
      const key = `fig-${figures.length}`
      figures.push({ key, src: '', caption: replaceSemanticTokensInLine(caption, lineNumber, references, citations),
        textContent: replaceSemanticTokensInLine(textContent, lineNumber, references, citations), label,
        number: figureCounter, targetId: registration.isDuplicate ? `${buildTargetId(label)}-duplicate-${lineNumber}` : registration.record.targetId,
        width: null, align: align === 'none' ? null : align as FigureAlign, aliases: [] })
      outputLines.push(`<mdtex-figure data-key="${key}"></mdtex-figure>`)
      lineIndex++
      continue
    }
    if (figureMatch) {
      const [, caption, src, label, attributeTail] = figureMatch
      const attributes = parseFigureAttributes(attributeTail ?? '')
      figureCounter += 1
      const registration = registerLabel(
        labels,
        diagnostics,
        label,
        'fig',
        figureCounter,
        lineNumber,
      )
      const key = `fig-${figures.length}`

      figures.push({
        key,
        src,
        caption,
        label,
        number: figureCounter,
        targetId: registration.isDuplicate
          ? `${buildTargetId(label)}-duplicate-${lineNumber}`
          : registration.record.targetId,
        width: attributes.width,
        align: attributes.align,
        aliases: attributes.aliases,
      })

      for (const alias of attributes.aliases) {
        registerAliasLabel(
          labels,
          diagnostics,
          alias.label,
          figureCounter,
          lineNumber,
          registration.isDuplicate
            ? `${buildTargetId(label)}-duplicate-${lineNumber}`
            : registration.record.targetId,
          alias.referenceSuffix
            ? `Figure ${figureCounter}(${alias.referenceSuffix})`
            : `Figure ${figureCounter}`,
        )
      }

      outputLines.push(`<mdtex-figure data-key="${key}"></mdtex-figure>`)
      lineIndex += 1
      continue
    }

    if (
      lineIndex + 1 < lines.length &&
      isLikelyTableRow(rawLine) &&
      isTableSeparator(lines[lineIndex + 1])
    ) {
      let tableEnd = lineIndex + 2

      while (
        tableEnd < lines.length &&
        lines[tableEnd].trim() !== '' &&
        isLikelyTableRow(lines[tableEnd])
      ) {
        tableEnd += 1
      }

      let captionIndex = tableEnd
      while (captionIndex < lines.length && lines[captionIndex].trim() === '') captionIndex++
      const captionLine = lines[captionIndex]
      const captionMatch = captionLine?.trim().match(TABLE_CAPTION_RE)

      if (captionMatch) {
        const [, caption, label] = captionMatch
        tableCounter += 1
        const registration = registerLabel(
          labels,
          diagnostics,
          label,
          'tbl',
          tableCounter,
          lineNumber,
        )
        const key = `tbl-${tables.length}`

        tables.push({
          key,
          markdown: lines.slice(lineIndex, tableEnd).join('\n'),
          caption,
          label,
          number: tableCounter,
          targetId: registration.isDuplicate
            ? `${buildTargetId(label)}-duplicate-${lineNumber}`
            : registration.record.targetId,
        })

        outputLines.push(`<mdtex-table data-key="${key}"></mdtex-table>`)
        lineIndex = captionIndex + 1
        continue
      }
    }

    outputLines.push(replaceSemanticTokensInLine(rawLine, lineNumber, references, citations))
    lineIndex += 1
  }

  for (const reference of references) {
    if (!labels.has(reference.label)) {
      diagnostics.push({
        severity: 'error',
        line: reference.line,
        message: `Undefined cross reference \`@${reference.label}\`.`,
      })
    }
  }

  return {
    markdownSource: outputLines.join('\n'),
    diagnostics,
    labels,
    equations,
    figures,
    tables,
    references,
    citations,
    bibliographyPlaceholderSeen,
  }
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

function buildCitationCatalog(
  bibliographyFiles: BibliographyFile[],
  diagnostics: PreviewDiagnostic[],
  bibliographyLine: number,
) {
  const entries = new Map<string, CitationEntry>()

  for (const file of bibliographyFiles) {
    try {
      const cite = new (citationRuntime().Cite)(file.content)
      for (const rawEntry of cite.data as CitationEntry[]) {
        const id = getEntryId(rawEntry)
        if (!id) {
          continue
        }

        if (entries.has(id)) {
          diagnostics.push({
            severity: 'warning',
            line: bibliographyLine,
            message: `Duplicate bibliography key \`${id}\` encountered in ${file.path}.`,
          })
          continue
        }

        entries.set(id, {
          ...rawEntry,
          id,
        })
      }
    } catch (error) {
      diagnostics.push({
        severity: 'error',
        line: bibliographyLine,
        message: `Failed to parse bibliography file ${file.path}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      })
    }
  }

  return entries
}

function buildFallbackBibliographyHtml(citedEntries: CitationEntry[]) {
  if (citedEntries.length === 0) {
    return null
  }

  const cite = new (citationRuntime().Cite)(citedEntries)
  return sanitizeFragment(
    cite.format('bibliography', {
      format: 'html',
      template: DEFAULT_CITATION_TEMPLATE,
      lang: 'en-US',
    }),
  )
}

function buildCustomTemplateName(styleFile: NonNullable<CslStyleFile>) {
  const fileName = styleFile.path.split(/[\\/]/).at(-1) ?? 'style'
  const styleLabel = fileName.replace(/\.[^.]+$/u, '').replace(/[^A-Za-z0-9_-]+/g, '-').toLowerCase()
  return `mdtex-${styleLabel}-${hashString(`${styleFile.path}\u0000${styleFile.content}`)}`
}

function registerCustomTemplate(
  styleFile: NonNullable<CslStyleFile>,
  diagnostics: PreviewDiagnostic[],
  line: number,
) {
  try {
    const cslConfig = getCslConfig()
    const templateName = buildCustomTemplateName(styleFile)

    if (!cslConfig.templates.has(templateName)) {
      cslConfig.templates.add(templateName, styleFile.content)
    }

    return templateName
  } catch (error) {
    diagnostics.push({
      severity: 'error',
      line,
      message: `Failed to register CSL style file ${styleFile.path}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    })
    return null
  }
}

function resolveCitationStyle(
  parsedDocument: ParsedDocumentSource,
  cslFile: CslStyleFile,
  diagnostics: PreviewDiagnostic[],
): CitationStyleSelection {
  if (cslFile) {
    const templateName = registerCustomTemplate(
      cslFile,
      diagnostics,
      parsedDocument.metadataLineHints.csl,
    )

    if (templateName) {
      return {
        template: templateName,
        label: cslFile.path.split(/[\\/]/).at(-1) ?? cslFile.path,
      }
    }
  }

  const citationStyleValue = parsedDocument.metadata.citationStyle?.trim()
  if (citationStyleValue) {
    const normalizedStyle = citationStyleValue.toLowerCase()
    const template = BUILTIN_CITATION_TEMPLATES.get(normalizedStyle)

    if (template) {
      return {
        template,
        label: citationStyleValue,
      }
    }

    diagnostics.push({
      severity: 'warning',
      line: parsedDocument.metadataLineHints.citationStyle,
      message: `Unsupported preview citation style \`${citationStyleValue}\`; falling back to \`${DEFAULT_CITATION_TEMPLATE}\`. Use \`csl:\` for arbitrary CSL files.`,
    })
  }

  return {
    template: DEFAULT_CITATION_TEMPLATE,
    label: DEFAULT_CITATION_TEMPLATE,
  }
}

function buildCitationState(
  model: SemanticModel,
  bibliographyFiles: BibliographyFile[],
  diagnostics: PreviewDiagnostic[],
  bibliographyLine: number,
  citationStyle: CitationStyleSelection,
) {
  const entryMap = buildCitationCatalog(bibliographyFiles, diagnostics, bibliographyLine)
  const citationNumbers = new Map<string, number>()
  const citedEntries: CitationEntry[] = []
  const bibliographySourceList = bibliographyFiles.map((file) => file.path).join(', ')

  if (model.citations.length > 0 && bibliographyFiles.length === 0) {
    diagnostics.push({
      severity: 'error',
      line: bibliographyLine,
      message:
        'Citations are present, but no readable bibliography file is configured in the YAML front matter.',
    })
  }

  for (const citation of model.citations) {
    for (const id of citation.ids) {
      const entry = entryMap.get(id)
      if (!entry) {
        diagnostics.push({
          severity: 'error',
          line: citation.line,
          message: bibliographySourceList
            ? `Undefined bibliography key \`@${id}\`; searched: ${bibliographySourceList}.`
            : `Undefined bibliography key \`@${id}\`.`,
        })
        continue
      }

      if (!citationNumbers.has(id)) {
        const citationNumber = citationNumbers.size + 1
        citationNumbers.set(id, citationNumber)
        citedEntries.push(entry)
      }
    }
  }

  const citationHtml = new Map<string, string>()
  let bibliographyHtml = buildFallbackBibliographyHtml(citedEntries)
  let bibliographyEntryIds = citedEntries
    .map((entry) => getEntryId(entry))
    .filter((entryId): entryId is string => Boolean(entryId))

  if (citedEntries.length > 0) {
    try {
      const engine = getCslConfig().engine(citedEntries, citationStyle.template, 'en-US', 'html')
      // Numeric styles cannot supply an author-year narrative. Use APA for
      // textual citations while retaining the selected bibliography style.
      const textualKeys = new Set(model.citations.filter(record => record.textual).map(record => record.key))
      const textualEngine = textualKeys.size ? getCslConfig().engine(citedEntries,
        ['vancouver', 'ieee'].includes(citationStyle.template) ? 'apa' : citationStyle.template, 'en-US', 'html') : null
      const seenCitationIds: string[] = []
      const seenTextualIds: string[] = []

      for (const citation of model.citations) {
        const resolvedIds = citation.ids.filter((id) => entryMap.has(id))
        if (resolvedIds.length === 0) {
          continue
        }

        // Register every citation with the bibliography engine, including
        // textual ones; otherwise narrative-only references disappear.
        const [resultMeta, updates] = engine.processCitationCluster(
          {
            citationID: citation.key,
            citationItems: resolvedIds.map((id) => ({ id })),
            properties: {
              noteIndex: 0,
            },
          },
          seenCitationIds.map((citationId) => [citationId, 0]),
          [],
        )

        seenCitationIds.push(citation.key)

        for (const warning of resultMeta.citation_errors ?? []) {
          diagnostics.push({
            severity: 'warning',
            line: citation.line,
            message: `CSL citation warning (${citationStyle.label}): ${warning}`,
          })
        }

        for (const [, html, key] of updates) {
          if (html && !textualKeys.has(key)) citationHtml.set(key, sanitizeFragment(html))
        }
        if (citation.textual && textualEngine) {
          const [, textualUpdates] = textualEngine.processCitationCluster({
            citationID: citation.key,
            citationItems: resolvedIds.map(id => ({ id })),
            properties: { noteIndex: 0, mode: 'composite' },
          }, seenTextualIds.map(id => [id, 0]), [])
          seenTextualIds.push(citation.key)
          for (const [, html, key] of textualUpdates) {
            if (html) citationHtml.set(key, sanitizeFragment(html))
          }
        }
      }

      const [bibliographyMeta, entries] = engine.makeBibliography()
      bibliographyHtml = sanitizeFragment(
        `${bibliographyMeta.bibstart ?? ''}${entries.join('')}${bibliographyMeta.bibend ?? ''}`,
      )
      bibliographyEntryIds = (bibliographyMeta.entry_ids ?? [])
        .map((entryIds) => entryIds[0])
        .filter((entryId): entryId is string => Boolean(entryId))

      for (const warning of bibliographyMeta.bibliography_errors ?? []) {
        diagnostics.push({
          severity: 'warning',
          line: bibliographyLine,
          message: `CSL bibliography warning (${citationStyle.label}): ${warning}`,
        })
      }
    } catch (error) {
      diagnostics.push({
        severity: 'error',
        line: bibliographyLine,
        message: `Failed to apply CSL style \`${citationStyle.label}\`: ${
          error instanceof Error ? error.message : String(error)
        }`,
      })
    }
  }

  return {
    citationNumbers,
    citationHtml,
    citedEntries,
    bibliographyHtml,
    bibliographyEntryIds,
    entryMap,
  } satisfies CitationRenderState
}

function formulaNode(html: string, formulas?: string[]) {
  if (!formulas) return cloneMathFragment(html)
  const slot = document.createElement('span')
  slot.className = 'mdtex-formula-slot'
  slot.dataset.mathIndex = String(formulas.push(html) - 1)
  slot.dataset.mathHash = hashString(html)
  return slot
}

function renderEquation(record: EquationRecord, katexMacros: Record<string, string> = {}, formulas?: string[]) {
  const container = document.createElement('div')
  container.className = record.number ? 'mdtex-equation numbered' : 'mdtex-equation'

  if (record.targetId) {
    container.id = record.targetId
  }

  const body = document.createElement('div')
  body.className = 'mdtex-equation-body'
  body.append(formulaNode(renderMathCached(record.content, {
    displayMode: true,
    output: 'htmlAndMathml',
    throwOnError: false,
    strict: 'ignore',
    macros: katexMacros,
  }), formulas))

  container.append(body)

  if (record.number) {
    const number = document.createElement('div')
    number.className = 'mdtex-equation-number'
    number.textContent = `(${record.number})`
    container.append(number)
  }

  return container
}

function renderFigure(
  record: FigureRecord,
  documentPath: string | null,
  markdownRenderer: MarkdownIt,
  uiText: PreviewUiText,
) {
  const figure = document.createElement('figure')
  figure.className = 'mdtex-figure'
  figure.id = record.targetId
  if (record.align) {
    figure.dataset.align = record.align
  }

  const media = document.createElement('div')
  media.className = 'mdtex-figure-media'
  if (record.width) {
    media.style.width = record.width
    media.style.maxWidth = '100%'
  }

  if (record.textContent !== undefined) {
    media.dataset.kind = 'text'
    media.innerHTML = renderInlineRichText(markdownRenderer, record.textContent)
  } else {
    const resolvedSrc = resolveFigureSource(record.src, documentPath)
    const controls = document.createElement('div')
    controls.className = 'mdtex-figure-controls'

    const openControl = document.createElement('a')
    openControl.className = 'mdtex-figure-control'
    openControl.href = resolvedSrc
    openControl.target = '_blank'
    openControl.rel = 'noreferrer'
    openControl.textContent = uiText.openLabel
    controls.append(openControl)

    const downloadControl = document.createElement('a')
    downloadControl.className = 'mdtex-figure-control'
    downloadControl.href = resolvedSrc
    downloadControl.setAttribute('download', record.src.split(/[\\/]/).at(-1) ?? `figure-${record.number}`)
    downloadControl.textContent = uiText.downloadLabel
    controls.append(downloadControl)

    const copyControl = document.createElement('button')
    copyControl.className = 'mdtex-figure-control'
    copyControl.type = 'button'
    copyControl.setAttribute('data-mdtex-action', 'copy-figure-source')
    copyControl.setAttribute('data-copy-text', resolvedSrc)
    copyControl.textContent = uiText.copyLinkLabel
    controls.append(copyControl)

    if (isPdfAssetPath(record.src)) {
      media.dataset.kind = 'pdf'
      const pdfPreview = document.createElement('div')
      pdfPreview.className = 'mdtex-pdf-preview is-loading'
      pdfPreview.setAttribute('data-pdf-src', resolvedSrc)
      pdfPreview.setAttribute('data-pdf-asset', record.src)
      pdfPreview.setAttribute('data-pdf-title', toPlainTextCaption(record.caption) || `Figure ${record.number}`)

      const placeholder = document.createElement('div')
      placeholder.className = 'mdtex-pdf-placeholder'
      placeholder.textContent = uiText.loadingPdfPreview
      pdfPreview.append(placeholder)
      media.append(pdfPreview)
    } else {
      media.dataset.kind = 'image'
      const image = document.createElement('img')
      image.alt = toPlainTextCaption(record.caption)
      image.src = resolvedSrc
      image.style.maxWidth = '100%'
      media.append(image)
    }

    media.append(controls)
  }

  const caption = document.createElement('figcaption')
  caption.className = 'mdtex-figure-caption'
  const number = document.createElement('span')
  number.className = 'mdtex-caption-number'
  number.textContent = `${uiText.figurePrefix} ${record.number}. `
  const body = document.createElement('span')
  body.className = 'mdtex-caption-body'
  body.innerHTML = renderInlineRichText(markdownRenderer, record.caption)
  caption.append(number, body)

  figure.append(media, caption)
  return figure
}

function renderTable(record: TableRecord, markdownRenderer: MarkdownIt, uiText: PreviewUiText) {
  const container = document.createElement('figure')
  container.className = 'mdtex-table-block'
  container.id = record.targetId

  const wrapper = document.createElement('div')
  wrapper.className = 'mdtex-table-shell'
  wrapper.innerHTML = sanitizeFragment(
    renderBlocks(markdownRenderer, record.markdown),
  )

  const caption = document.createElement('figcaption')
  caption.className = 'mdtex-table-caption'
  const number = document.createElement('span')
  number.className = 'mdtex-caption-number'
  number.textContent = `${uiText.tablePrefix} ${record.number}. `
  const body = document.createElement('span')
  body.className = 'mdtex-caption-body'
  body.innerHTML = renderInlineRichText(markdownRenderer, record.caption)
  caption.append(number, body)

  container.append(wrapper, caption)
  return container
}

function renderReference(
  record: ReferenceRecord,
  labels: Map<string, LabelRecord>,
  uiText: PreviewUiText,
) {
  const target = labels.get(record.label)

  if (!target) {
    const unresolved = document.createElement('span')
    unresolved.className = 'mdtex-ref unresolved'
    unresolved.textContent = `??(${record.label})`
    unresolved.title = `Undefined cross reference @${record.label}`
    return unresolved
  }

  const anchor = document.createElement('a')
  anchor.className = 'mdtex-ref'
  anchor.href = `#${target.targetId}`

  if (target.kind === 'eq') {
    anchor.textContent = `${uiText.equationPrefix} (${target.number})`
  } else if (target.referenceText) {
    anchor.textContent = target.referenceText
  } else if (target.kind === 'fig') {
    anchor.textContent = `${uiText.figurePrefix} ${target.number}`
  } else {
    anchor.textContent = `${uiText.tablePrefix} ${target.number}`
  }

  return anchor
}

function renderNumericCitationFallback(
  record: CitationRecord,
  citationNumbers: Map<string, number>,
) {
  const wrapper = document.createElement('span')
  wrapper.className = 'mdtex-citation'
  wrapper.append('[')

  record.ids.forEach((id, index) => {
    const number = citationNumbers.get(id)

    if (index > 0) {
      wrapper.append(', ')
    }

    if (!number) {
      const unresolved = document.createElement('span')
      unresolved.className = 'mdtex-citation unresolved'
      unresolved.textContent = `?${id}`
      wrapper.append(unresolved)
      return
    }

    const anchor = document.createElement('a')
    anchor.className = 'mdtex-citation-link'
    anchor.href = `#${buildCitationTargetId(id)}`
    anchor.textContent = String(number)
    wrapper.append(anchor)
  })

  wrapper.append(']')
  return wrapper
}

function renderCitation(
  record: CitationRecord,
  renderedHtml: string | undefined,
  entryMap: Map<string, CitationEntry>,
  citationNumbers: Map<string, number>,
) {
  const missingIds = record.ids.filter((id) => !entryMap.has(id))

  if (!renderedHtml) {
    return renderNumericCitationFallback(record, citationNumbers)
  }

  const wrapper = document.createElement('span')
  wrapper.className = 'mdtex-citation'

  const rendered = document.createElement('span')
  rendered.className = 'mdtex-citation-rendered'
  rendered.innerHTML = sanitizeFragment(renderedHtml)
  wrapper.append(rendered)

  if (missingIds.length > 0) {
    wrapper.append(' ')

    missingIds.forEach((id, index) => {
      if (index > 0) {
        wrapper.append(', ')
      }

      const unresolved = document.createElement('span')
      unresolved.className = 'mdtex-citation unresolved'
      unresolved.textContent = `?${id}`
      wrapper.append(unresolved)
    })
  }

  return wrapper
}

function renderBibliography(
  bibliographyHtml: string | null,
  bibliographyEntryIds: string[],
  citedEntries: CitationEntry[],
  uiText: PreviewUiText,
) {
  if (!bibliographyHtml) {
    if (citedEntries.length === 0) {
      return null
    }

    bibliographyHtml = buildFallbackBibliographyHtml(citedEntries)
    if (!bibliographyHtml) {
      return null
    }
  }

  const section = document.createElement('section')
  section.className = 'mdtex-bibliography'
  section.id = 'refs'

  const heading = document.createElement('h2')
  heading.textContent = uiText.referencesLabel

  const body = document.createElement('div')
  body.className = 'mdtex-bibliography-body'
  body.innerHTML = sanitizeFragment(bibliographyHtml)

  const entryNodes = [...body.querySelectorAll('.csl-entry')]
  bibliographyEntryIds.forEach((entryId, index) => {
    const entryNode = entryNodes[index]
    if (entryNode) {
      entryNode.id = buildCitationTargetId(entryId)
      entryNode.setAttribute('data-csl-entry-id', entryId)
    }
  })

  for (const entry of body.querySelectorAll('[data-csl-entry-id]')) {
    const entryId = entry.getAttribute('data-csl-entry-id')
    if (entryId) {
      entry.id = buildCitationTargetId(entryId)
    }
  }

  section.append(heading, body)
  return section
}

function updateLinks(template: HTMLTemplateElement) {
  const links = template.content.querySelectorAll('a[href]')

  for (const link of links) {
    const href = link.getAttribute('href')
    if (!href || href.startsWith('#')) {
      continue
    }

    link.setAttribute('target', '_blank')
    link.setAttribute('rel', 'noreferrer')
  }
}

function* injectSemanticBlocks(
  template: HTMLTemplateElement,
  model: SemanticModel,
  documentPath: string | null,
  citationState: CitationRenderState,
  bibliographySection: HTMLElement | null,
  markdownRenderer: MarkdownIt,
  katexMacros: Record<string, string>,
  uiText: PreviewUiText,
  formulas?: string[],
) {
  for (const node of template.content.querySelectorAll('mdtex-equation')) {
    const key = node.getAttribute('data-key')
    const record = model.equations.find((entry) => entry.key === key)
    if (record) {
      node.replaceWith(renderEquation(record, katexMacros, formulas))
    }
    yield
  }

  for (const node of template.content.querySelectorAll('mdtex-figure')) {
    const key = node.getAttribute('data-key')
    const record = model.figures.find((entry) => entry.key === key)
    if (record) {
      node.replaceWith(renderFigure(record, documentPath, markdownRenderer, uiText))
    }
    yield
  }

  for (const node of template.content.querySelectorAll('mdtex-table')) {
    const key = node.getAttribute('data-key')
    const record = model.tables.find((entry) => entry.key === key)
    if (record) {
      node.replaceWith(renderTable(record, markdownRenderer, uiText))
    }
    yield
  }

  for (const node of template.content.querySelectorAll('mdtex-ref')) {
    const key = node.getAttribute('data-key')
    const record = model.references.find((entry) => entry.key === key)
    if (record) {
      node.replaceWith(renderReference(record, model.labels, uiText))
    }
    yield
  }

  for (const node of template.content.querySelectorAll('mdtex-citation')) {
    const key = node.getAttribute('data-key')
    const record = model.citations.find((entry) => entry.key === key)
    if (record) {
      node.replaceWith(
        renderCitation(
          record,
          citationState.citationHtml.get(record.key),
          citationState.entryMap,
          citationState.citationNumbers,
        ),
      )
    }
    yield
  }

  for (const node of template.content.querySelectorAll('mdtex-bibliography')) {
    if (bibliographySection) {
      node.replaceWith(bibliographySection.cloneNode(true))
    } else {
      node.remove()
    }
    yield
  }
}

type RenderMarkdownOptions = {
  folding?: { path: string; folds: Disclosure[]; unmatched: Set<number> }
  parsedDocument: ParsedDocumentSource
  documentPath: string | null
  bibliographyFiles: BibliographyFile[]
  cslFile?: CslStyleFile
  externalDiagnostics?: PreviewDiagnostic[]
  uiText?: PreviewUiText
}

function* renderMarkdownSteps({
  folding,
  parsedDocument,
  documentPath,
  bibliographyFiles,
  cslFile = null,
  externalDiagnostics = [],
  uiText = DEFAULT_PREVIEW_UI_TEXT,
}: RenderMarkdownOptions, interactive = false): Generator<void, RenderedPreview> {
  // UI controls may be localized, but changing the application language must
  // not translate generated labels in a TeX manuscript. The adapter currently
  // emits English headings and subfigure references as well.
  if (parsedDocument.sourceFormat === 'tex') {
    uiText = {
      ...uiText,
      figurePrefix: DEFAULT_PREVIEW_UI_TEXT.figurePrefix,
      tablePrefix: DEFAULT_PREVIEW_UI_TEXT.tablePrefix,
      equationPrefix: DEFAULT_PREVIEW_UI_TEXT.equationPrefix,
      referencesLabel: DEFAULT_PREVIEW_UI_TEXT.referencesLabel,
    }
  }
  const markdownRenderer = createMarkdownRenderer(parsedDocument.katexMacros)
  // Strip a UTF-8 BOM before source anchors are prepended to the first block.
  const model = analyzeSource(parsedDocument.body.replace(/^\uFEFF/, ''), parsedDocument.bodyLineOffset,
    parsedDocument.sourceFormat === 'markdown' ? parsedDocument.previewAnchors : [], folding, markdownRenderer)
  yield
  const diagnostics = [...parsedDocument.diagnostics, ...externalDiagnostics, ...model.diagnostics]
  const citationStyle = resolveCitationStyle(parsedDocument, cslFile, diagnostics)
  const citationState = buildCitationState(
    model,
    bibliographyFiles,
    diagnostics,
    parsedDocument.metadataLineHints.bibliography,
    citationStyle,
  )
  yield
  const bibliographySection =
    parsedDocument.metadata.suppressBibliography === true
      ? null
      : renderBibliography(
          citationState.bibliographyHtml,
          citationState.bibliographyEntryIds,
          citationState.citedEntries,
          uiText,
        )

  let markdownSource = model.markdownSource
  if (bibliographySection && !model.bibliographyPlaceholderSeen) {
    markdownSource = `${markdownSource}\n\n<mdtex-bibliography data-key="refs"></mdtex-bibliography>`
  }

  const rendered = renderBlocks(markdownRenderer, markdownSource)
  yield
  const sanitized = sanitizeFragment(rendered)

  const template = document.createElement('template')
  template.innerHTML = sanitized
  yield

  const fragments = deferredMath.get(markdownRenderer)
  const formulas: string[] | undefined = interactive && (fragments?.size ?? 0) + model.equations.length > 80 ? [] : undefined
  yield* injectSemanticBlocks(
    template,
    model,
    documentPath,
    citationState,
    bibliographySection,
    markdownRenderer,
    parsedDocument.katexMacros ?? {},
    uiText,
    formulas,
  )
  for (const placeholder of template.content.querySelectorAll('mdtex-math')) {
    const html = deferredMath.get(markdownRenderer)?.get(placeholder.getAttribute('data-key') ?? '')
    if (html !== undefined) placeholder.replaceWith(formulaNode(html, formulas))
    else placeholder.remove()
    yield
  }
  resolveImages(template.content, documentPath)
  updateLinks(template)
  const blocks: string[] = []
  for (const node of template.content.childNodes) { blocks.push(serializePreviewNode(node)); yield }

  return {
    html: blocks.join(''),
    blocks,
    formulas,
    diagnostics,
    stats: {
      equations: model.equations.filter((entry) => entry.number !== null).length,
      figures: model.figures.length,
      tables: model.tables.length,
      crossReferences: model.references.length,
      citations: model.citations.length,
      bibliographyEntries: citationState.citedEntries.length,
    },
  }
}

// Export/print and interactive preview share exactly the same rendering steps.
export function renderMarkdown(options: RenderMarkdownOptions): RenderedPreview {
  const steps = renderMarkdownSteps(options)
  let step = steps.next()
  while (!step.done) step = steps.next()
  return step.value
}

export async function renderMarkdownAsync(options: RenderMarkdownOptions, signal: AbortSignal): Promise<RenderedPreview> {
  if(options.bibliographyFiles.length||options.cslFile)await prepareCitations()
  const steps = renderMarkdownSteps(options, true)
  let sliceStart = performance.now()
  while (true) {
    if (signal.aborted) { steps.return(undefined as never); throw new DOMException('Preview superseded', 'AbortError') }
    const step = steps.next()
    if (step.done) return step.value
    if (performance.now() - sliceStart >= 8) {
      await new Promise<void>(resolve => setTimeout(resolve, 0))
      sliceStart = performance.now()
    }
  }
}



