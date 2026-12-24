import YAML from 'yaml'

export type DocumentMetadata = {
  bibliography: string[]
  csl: string | null
  citationStyle: string | null
  suppressBibliography: boolean
  title: string | null
}

export type MetadataDiagnostic = {
  severity: 'error' | 'warning'
  line: number
  message: string
  code?: string
  construct?: string
  sourceFile?: string
  sourceLine?: number
  fallback?: 'source' | 'simplified' | 'none'
}

export type ParsedPreviewAnchorKind =
  | 'heading'
  | 'paragraph'
  | 'equation'
  | 'figure'
  | 'table'
  | 'list'
  | 'abstract'
  | 'acknowledgments'
  | 'raw'

export type ParsedPreviewAnchor = {
  id: string
  kind: ParsedPreviewAnchorKind
  sourceLineStart: number
  sourceLineEnd: number
  summary: string
  sourceFile?: string
  originalLineStart?: number
  originalLineEnd?: number
}

export type CompatibilityDebugBlock = ParsedPreviewAnchor & {
  markdown: string
  unsupported?: boolean
  environment?: string
}

export type CompatibilityDebugSnapshot = {
  translatedBody: string
  blocks: CompatibilityDebugBlock[]
  macroNames: string[]
  normalizedLabels: Array<{
    kind: 'eq' | 'fig' | 'tbl' | 'sec'
    rawLabel: string
    internalLabel: string
  }>
}

export type ParsedDocumentSource = {
  body: string
  bodyLineOffset: number
  metadata: DocumentMetadata
  diagnostics: MetadataDiagnostic[]
  sourceFormat?: 'markdown' | 'tex'
  katexMacros?: Record<string, string>
  previewAnchors?: ParsedPreviewAnchor[]
  compatibilityDebug?: CompatibilityDebugSnapshot | null
  metadataLineHints: {
    bibliography: number
    csl: number
    citationStyle: number
  }
}

const DEFAULT_METADATA: DocumentMetadata = {
  bibliography: [],
  csl: null,
  citationStyle: null,
  suppressBibliography: false,
  title: null,
}

function normalizeStringList(value: unknown) {
  if (typeof value === 'string') {
    return value.trim() ? [value.trim()] : []
  }

  if (!Array.isArray(value)) {
    return []
  }

  return value
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim())
    .filter(Boolean)
}

function findMetadataLine(lines: string[], key: string) {
  const matcher = new RegExp(`^\\s*${key}\\s*:`)
  const index = lines.findIndex((line) => matcher.test(line))
  return index === -1 ? 1 : index + 2
}

export function parseDocumentSource(source: string): ParsedDocumentSource {
  const diagnostics: MetadataDiagnostic[] = []
  const lines = source.split(/\r?\n/)

  if (lines[0]?.trim() !== '---') {
    return {
      body: source,
      bodyLineOffset: 0,
      metadata: DEFAULT_METADATA,
      diagnostics,
      sourceFormat: 'markdown',
      katexMacros: {},
      previewAnchors: [],
      compatibilityDebug: null,
      metadataLineHints: {
        bibliography: 1,
        csl: 1,
        citationStyle: 1,
      },
    }
  }

  let closingIndex = -1
  for (let index = 1; index < lines.length; index += 1) {
    const line = lines[index].trim()
    if (line === '---' || line === '...') {
      closingIndex = index
      break
    }
  }

  if (closingIndex === -1) {
    diagnostics.push({
      severity: 'error',
      line: 1,
      message: 'Unclosed YAML front matter block.',
    })

    return {
      body: source,
      bodyLineOffset: 0,
      metadata: DEFAULT_METADATA,
      diagnostics,
      sourceFormat: 'markdown',
      katexMacros: {},
      previewAnchors: [],
      compatibilityDebug: null,
      metadataLineHints: {
        bibliography: 1,
        csl: 1,
        citationStyle: 1,
      },
    }
  }

  const frontMatterLines = lines.slice(1, closingIndex)
  const body = lines.slice(closingIndex + 1).join('\n')
  const metadataLineHints = {
    bibliography: findMetadataLine(frontMatterLines, 'bibliography'),
    csl: findMetadataLine(frontMatterLines, 'csl'),
    citationStyle:
      findMetadataLine(frontMatterLines, 'citation-style') ||
      findMetadataLine(frontMatterLines, 'citation_style'),
  }

  const document = YAML.parseDocument(frontMatterLines.join('\n'))
  for (const error of document.errors) {
    diagnostics.push({
      severity: 'error',
      line: 1,
      message: `YAML front matter error: ${error.message}`,
    })
  }

  for (const warning of document.warnings) {
    diagnostics.push({
      severity: 'warning',
      line: 1,
      message: `YAML front matter warning: ${warning.message}`,
    })
  }

  const rawMetadata = document.toJS()
  const metadataObject =
    rawMetadata && typeof rawMetadata === 'object' && !Array.isArray(rawMetadata)
      ? (rawMetadata as Record<string, unknown>)
      : {}

  const citationStyleValue =
    typeof metadataObject['citation-style'] === 'string'
      ? metadataObject['citation-style']
      : typeof metadataObject.citation_style === 'string'
        ? metadataObject.citation_style
        : null

  return {
    body,
    bodyLineOffset: closingIndex + 1,
    metadata: {
      bibliography: normalizeStringList(metadataObject.bibliography),
      csl: typeof metadataObject.csl === 'string' ? metadataObject.csl : null,
      citationStyle: citationStyleValue,
      suppressBibliography: metadataObject['suppress-bibliography'] === true,
      title: typeof metadataObject.title === 'string' ? metadataObject.title : null,
    },
    diagnostics,
    sourceFormat: 'markdown',
    katexMacros: {},
    previewAnchors: [],
    compatibilityDebug: null,
    metadataLineHints,
  }
}
