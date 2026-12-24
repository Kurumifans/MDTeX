const fs = require('node:fs/promises')
const path = require('node:path')
const YAML = require('yaml')

const FENCE_RE = /^\s*(```|~~~)/
const IMAGE_RE = /!\[[^\]]*]\((<[^>]+>|[^)]+)\)/g
const CITATION_KEY_PATTERN = '[A-Za-z0-9_][A-Za-z0-9:.#$%&+?<>~/_-]*'
const CITATION_CLUSTER_RE = new RegExp(
  `\\[((?:\\s*-?@${CITATION_KEY_PATTERN}\\s*(?:;\\s*-?@${CITATION_KEY_PATTERN}\\s*)*))\\]`,
  'g',
)
const SINGLE_CITATION_RE = new RegExp(`-?@(${CITATION_KEY_PATTERN})`, 'g')
const CROSS_REFERENCE_RE = /(?<!\\)@(eq|fig|tbl):([A-Za-z0-9][A-Za-z0-9:_-]*)/g
const BIB_ENTRY_RE = /@\w+\s*\{\s*([^,\s]+)/g

function createExportDiagnostic({ severity, code, message, line = null, path: targetPath = null }) {
  return {
    severity,
    code,
    message,
    line,
    path: targetPath,
  }
}

function normalizeStringList(value) {
  if (typeof value === 'string') {
    return value.trim() ? [value.trim()] : []
  }

  if (!Array.isArray(value)) {
    return []
  }

  return value
    .filter((entry) => typeof entry === 'string')
    .map((entry) => entry.trim())
    .filter(Boolean)
}

function findMetadataLine(lines, key) {
  const matcher = new RegExp(`^\\s*${key}\\s*:`)
  const index = lines.findIndex((line) => matcher.test(line))
  return index === -1 ? 1 : index + 2
}

function parseDocumentSource(source) {
  const lines = source.split(/\r?\n/)

  if (lines[0]?.trim() !== '---') {
    return {
      source,
      hasFrontMatter: false,
      frontMatter: '',
      body: source,
      bodyLineOffset: 0,
      metadata: {
        bibliography: [],
        csl: null,
      },
      metadataLineHints: {
        bibliography: 1,
        csl: 1,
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
    return {
      source,
      hasFrontMatter: false,
      frontMatter: '',
      body: source,
      bodyLineOffset: 0,
      metadata: {
        bibliography: [],
        csl: null,
      },
      metadataLineHints: {
        bibliography: 1,
        csl: 1,
      },
    }
  }

  const frontMatterLines = lines.slice(1, closingIndex)
  const body = lines.slice(closingIndex + 1).join('\n')
  const document = YAML.parseDocument(frontMatterLines.join('\n'))
  const rawMetadata = document.toJS()
  const metadataObject =
    rawMetadata && typeof rawMetadata === 'object' && !Array.isArray(rawMetadata)
      ? rawMetadata
      : {}

  return {
    source,
    hasFrontMatter: true,
    frontMatter: lines.slice(0, closingIndex + 1).join('\n'),
    body,
    bodyLineOffset: closingIndex + 1,
    metadata: {
      bibliography: normalizeStringList(metadataObject.bibliography),
      csl: typeof metadataObject.csl === 'string' ? metadataObject.csl : null,
    },
    metadataLineHints: {
      bibliography: findMetadataLine(frontMatterLines, 'bibliography'),
      csl: findMetadataLine(frontMatterLines, 'csl'),
    },
  }
}

function isExternalResource(value) {
  return /^(?:[a-z]+:)?\/\//i.test(value) || /^(?:data|file):/i.test(value)
}

function splitInlineCodeSegments(line) {
  return line.split(/(`[^`]*`)/g)
}

function normalizeMarkdownTarget(rawTarget) {
  const trimmed = rawTarget.trim()
  if (trimmed.startsWith('<') && trimmed.endsWith('>')) {
    const path = trimmed.slice(1, -1)
    try {
      return decodeURIComponent(path)
    } catch {
      return path
    }
  }

  const titledTarget = trimmed.match(/^(\S+)\s+["'(].*$/)
  return titledTarget?.[1] ?? trimmed
}

function rewriteMarkdownTarget(rawTarget, replacementPath) {
  const trimmed = rawTarget.trim()
  if (trimmed.startsWith('<') && trimmed.endsWith('>')) {
    return `<${replacementPath}>`
  }

  const titledTarget = trimmed.match(/^(\S+)(\s+["'(].*)$/)
  if (titledTarget) {
    return `${replacementPath}${titledTarget[2]}`
  }

  return replacementPath
}

function formatMarkdownPath(targetPath) {
  return targetPath.replace(/\\/g, '/')
}

function toRelativeMarkdownPath(documentDirectory, targetPath) {
  const relativePath = path.relative(documentDirectory, targetPath)
  const outputPath =
    relativePath && !relativePath.startsWith('..') && !path.isAbsolute(relativePath)
      ? relativePath
      : targetPath

  return formatMarkdownPath(outputPath)
}

function collectImageTargets(source, lineOffset) {
  const records = []
  const lines = source.split(/\r?\n/)
  let inFence = false

  lines.forEach((line, index) => {
    const lineNumber = lineOffset + index + 1

    if (FENCE_RE.test(line)) {
      inFence = !inFence
      return
    }

    if (inFence) {
      return
    }

    for (const segment of splitInlineCodeSegments(line)) {
      if (segment.startsWith('`') && segment.endsWith('`')) {
        continue
      }

      IMAGE_RE.lastIndex = 0

      for (const match of segment.matchAll(IMAGE_RE)) {
        const targetPath = normalizeMarkdownTarget(match[1] ?? '')
        if (!targetPath || isExternalResource(targetPath)) {
          continue
        }

        records.push({
          targetPath,
          line: lineNumber,
        })
      }
    }
  })

  return records
}

function collectCitationTargets(source, lineOffset) {
  const records = []
  const lines = source.split(/\r?\n/)
  let inFence = false

  lines.forEach((line, index) => {
    const lineNumber = lineOffset + index + 1

    if (FENCE_RE.test(line)) {
      inFence = !inFence
      return
    }

    if (inFence) {
      return
    }

    for (const segment of splitInlineCodeSegments(line)) {
      if (segment.startsWith('`') && segment.endsWith('`')) {
        continue
      }

      CITATION_CLUSTER_RE.lastIndex = 0
      for (const match of segment.matchAll(CITATION_CLUSTER_RE)) {
        const ids = [...match[1].matchAll(SINGLE_CITATION_RE)]
          .map((entry) => entry[1])
          .filter((id) => !/^(eq|fig|tbl):/.test(id))

        if (ids.length === 0) {
          continue
        }

        records.push({
          ids,
          line: lineNumber,
        })
      }
    }
  })

  return records
}

function extractBibKeys(content) {
  const keys = new Set()

  BIB_ENTRY_RE.lastIndex = 0
  for (const match of content.matchAll(BIB_ENTRY_RE)) {
    const key = match[1]?.trim()
    if (key) {
      keys.add(key)
    }
  }

  return keys
}

async function resolveBibliographyCatalog(documentPath, bibliographyTargets, diagnostics, bibliographyLine) {
  const entrySources = new Map()
  const availableFiles = []

  for (const bibliographyTarget of bibliographyTargets) {
    let resolvedPath

    try {
      resolvedPath = path.isAbsolute(bibliographyTarget)
        ? bibliographyTarget
        : path.resolve(path.dirname(documentPath), bibliographyTarget)
    } catch (error) {
      diagnostics.push(
        createExportDiagnostic({
          severity: 'error',
          code: 'bibliography-path',
          line: bibliographyLine,
          message: `Failed to resolve bibliography path \`${bibliographyTarget}\`: ${
            error instanceof Error ? error.message : String(error)
          }`,
        }),
      )
      continue
    }

    let stats
    try {
      stats = await fs.stat(resolvedPath)
    } catch {
      diagnostics.push(
        createExportDiagnostic({
          severity: 'error',
          code: 'missing-bibliography-file',
          line: bibliographyLine,
          path: resolvedPath,
          message: `Bibliography file not found: \`${bibliographyTarget}\` (resolved to \`${resolvedPath}\`).`,
        }),
      )
      continue
    }

    if (!stats.isFile()) {
      diagnostics.push(
        createExportDiagnostic({
          severity: 'error',
          code: 'invalid-bibliography-file',
          line: bibliographyLine,
          path: resolvedPath,
          message: `Bibliography path is not a file: \`${bibliographyTarget}\` (resolved to \`${resolvedPath}\`).`,
        }),
      )
      continue
    }

    availableFiles.push(resolvedPath)

    try {
      const content = await fs.readFile(resolvedPath, 'utf8')
      for (const key of extractBibKeys(content)) {
        const sources = entrySources.get(key) ?? new Set()
        sources.add(resolvedPath)
        entrySources.set(key, sources)
      }
    } catch (error) {
      diagnostics.push(
        createExportDiagnostic({
          severity: 'error',
          code: 'bibliography-read',
          line: bibliographyLine,
          path: resolvedPath,
          message: `Failed to read bibliography file \`${resolvedPath}\`: ${
            error instanceof Error ? error.message : String(error)
          }`,
        }),
      )
    }
  }

  return {
    entrySources,
    availableFiles,
  }
}

async function findSvgFallback(svgPath) {
  const extensions = ['.pdf', '.png', '.jpg', '.jpeg']
  const basePath = svgPath.slice(0, -path.extname(svgPath).length)

  for (const extension of extensions) {
    const fallbackPath = `${basePath}${extension}`

    try {
      const stats = await fs.stat(fallbackPath)
      if (stats.isFile()) {
        return fallbackPath
      }
    } catch {
      continue
    }
  }

  return null
}

async function resolveImagePlan(documentPath, imageTargets, diagnostics) {
  const imageReplacements = new Map()
  const documentDirectory = path.dirname(documentPath)

  for (const imageTarget of imageTargets) {
    let resolvedPath

    try {
      resolvedPath = path.isAbsolute(imageTarget.targetPath)
        ? imageTarget.targetPath
        : path.resolve(documentDirectory, imageTarget.targetPath)
    } catch (error) {
      diagnostics.push(
        createExportDiagnostic({
          severity: 'error',
          code: 'image-path',
          line: imageTarget.line,
          message: `Failed to resolve image path \`${imageTarget.targetPath}\`: ${
            error instanceof Error ? error.message : String(error)
          }`,
        }),
      )
      continue
    }

    let stats
    try {
      stats = await fs.stat(resolvedPath)
    } catch {
      diagnostics.push(
        createExportDiagnostic({
          severity: 'error',
          code: 'missing-image',
          line: imageTarget.line,
          path: resolvedPath,
          message: `Image file not found: \`${imageTarget.targetPath}\` (resolved to \`${resolvedPath}\`).`,
        }),
      )
      continue
    }

    if (!stats.isFile()) {
      diagnostics.push(
        createExportDiagnostic({
          severity: 'error',
          code: 'invalid-image',
          line: imageTarget.line,
          path: resolvedPath,
          message: `Image path is not a file: \`${imageTarget.targetPath}\` (resolved to \`${resolvedPath}\`).`,
        }),
      )
      continue
    }

    if (path.extname(resolvedPath).toLowerCase() !== '.svg') {
      continue
    }

    const fallbackPath = await findSvgFallback(resolvedPath)
    if (!fallbackPath) {
      const basePath = imageTarget.targetPath.replace(/\.svg$/i, '')
      diagnostics.push(
        createExportDiagnostic({
          severity: 'error',
          code: 'unsupported-svg',
          line: imageTarget.line,
          path: resolvedPath,
          message: `PDF export cannot use SVG image \`${imageTarget.targetPath}\` directly. Add \`${basePath}.png\` or \`${basePath}.pdf\` as a sibling fallback.`,
        }),
      )
      continue
    }

    imageReplacements.set(
      imageTarget.targetPath,
      toRelativeMarkdownPath(documentDirectory, fallbackPath),
    )

    diagnostics.push(
      createExportDiagnostic({
        severity: 'warning',
        code: 'svg-fallback',
        line: imageTarget.line,
        path: fallbackPath,
        message: `PDF export will use \`${toRelativeMarkdownPath(documentDirectory, fallbackPath)}\` instead of \`${imageTarget.targetPath}\`.`,
      }),
    )
  }

  return imageReplacements
}

function rewriteInlineSegmentForPdf(segment, imageReplacements) {
  const withImages = segment.replace(IMAGE_RE, (match, rawTarget) => {
    const targetPath = normalizeMarkdownTarget(rawTarget ?? '')
    const replacementPath = imageReplacements.get(targetPath)

    if (!replacementPath) {
      return match
    }

    return match.replace(rawTarget, rewriteMarkdownTarget(rawTarget, replacementPath))
  })

  return withImages
    .replace(CROSS_REFERENCE_RE, (_match, kind, tail) => {
      const label = `${kind}:${tail}`
      return kind === 'eq' ? `\\eqref{${label}}` : `\\ref{${label}}`
    })
    .replace(/\\@(eq|fig|tbl):/g, '@$1:')
}

function rewriteBodyForPdf(body, imageReplacements) {
  const lines = body.split(/\r?\n/)
  const outputLines = []
  let inFence = false

  for (const line of lines) {
    if (FENCE_RE.test(line)) {
      inFence = !inFence
      outputLines.push(line)
      continue
    }

    if (inFence) {
      outputLines.push(line)
      continue
    }

    const rewrittenLine = splitInlineCodeSegments(line)
      .map((segment) => {
        if (segment.startsWith('`') && segment.endsWith('`')) {
          return segment
        }

        return rewriteInlineSegmentForPdf(segment, imageReplacements)
      })
      .join('')

    outputLines.push(rewrittenLine)
  }

  return outputLines.join('\n')
}

async function preparePdfExport(content, documentPath) {
  const parsedDocument = parseDocumentSource(content)
  const diagnostics = []

  const bibliographyCatalog = await resolveBibliographyCatalog(
    documentPath,
    parsedDocument.metadata.bibliography,
    diagnostics,
    parsedDocument.metadataLineHints.bibliography,
  )

  const citationTargets = collectCitationTargets(
    parsedDocument.body,
    parsedDocument.bodyLineOffset,
  )

  if (citationTargets.length > 0 && bibliographyCatalog.availableFiles.length === 0) {
    diagnostics.push(
      createExportDiagnostic({
        severity: 'error',
        code: 'missing-bibliography',
        line: parsedDocument.metadataLineHints.bibliography,
        message:
          'Citations are present, but no readable bibliography files were found in the YAML front matter.',
      }),
    )
  }

  const bibliographySources = bibliographyCatalog.availableFiles
    .map((filePath) => path.basename(filePath))
    .join(', ')

  for (const citationTarget of citationTargets) {
    for (const id of citationTarget.ids) {
      if (bibliographyCatalog.entrySources.has(id)) {
        continue
      }

      diagnostics.push(
        createExportDiagnostic({
          severity: 'error',
          code: 'missing-bib-key',
          line: citationTarget.line,
          message: bibliographySources
            ? `Bibliography key \`@${id}\` was not found in: ${bibliographySources}.`
            : `Bibliography key \`@${id}\` was not found because no readable bibliography file is configured.`,
        }),
      )
    }
  }

  const imageReplacements = await resolveImagePlan(
    documentPath,
    collectImageTargets(parsedDocument.body, parsedDocument.bodyLineOffset),
    diagnostics,
  )

  return {
    content: parsedDocument.hasFrontMatter
      ? `${parsedDocument.frontMatter}\n${rewriteBodyForPdf(parsedDocument.body, imageReplacements)}`
      : rewriteBodyForPdf(parsedDocument.body, imageReplacements),
    diagnostics,
  }
}

function summarizeProcessOutput(stdout, stderr) {
  const diagnostics = []
  const seen = new Set()

  for (const line of `${stderr || ''}\n${stdout || ''}`.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) {
      continue
    }

    const severity =
      /\b(error|fatal)\b/i.test(trimmed) && !/\bwarning\b/i.test(trimmed) ? 'error' : 'warning'
    const key = `${severity}:${trimmed}`

    if (seen.has(key)) {
      continue
    }
    seen.add(key)

    diagnostics.push(
      createExportDiagnostic({
        severity,
        code: severity === 'error' ? 'export-stderr-error' : 'export-stderr-warning',
        message: trimmed,
      }),
    )
  }

  return diagnostics
}

module.exports = {
  preparePdfExport,
  summarizeProcessOutput,
}
