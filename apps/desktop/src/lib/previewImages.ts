import type { PreviewDiagnostic } from './renderMarkdown'
import { localImagePath, readImageDestination } from './markdownImages.ts'

type PathInfo = { path: string; exists: boolean; isFile: boolean }
type ImageValidationOptions = {
  renderedDocument: { body: string; bodyLineOffset: number }
  resolutionBasePath: string | null
  readPathInfo: (payload: { documentPath: string | null; targetPath: string }) => Promise<PathInfo>
  signal: AbortSignal
}

const IMAGE_RE = /!\[[^\]]*]\(/g
const SVG_EXPORT_FALLBACKS = ['.pdf', '.png', '.jpg', '.jpeg']

function isAbsoluteFilesystemPath(value: string) {
  return /^(?:[A-Za-z]:[\\/]|\\\\|\/)/.test(value)
}

function replaceExtension(targetPath: string, extension: string) {
  return /\.[^./\\]+$/.test(targetPath)
    ? targetPath.replace(/\.[^./\\]+$/, extension)
    : `${targetPath}${extension}`
}

function collectImageTargets(source: string, lineOffset: number) {
  const records: Array<{ targetPath: string; line: number }> = []
  const lines = source.split(/\r?\n/)

  let fence = ''
  lines.forEach((line, index) => {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1]
    if (fence) {
      if (marker?.startsWith(fence) && line.trim() === marker) fence = ''
      return
    }
    if (marker) {
      fence = marker
      return
    }
    line = line.replace(/`[^`]*`/g, '')
    if (!line.includes('![')) return
    const lineNumber = lineOffset + index + 1
    IMAGE_RE.lastIndex = 0

    for (const match of line.matchAll(IMAGE_RE)) {
      const destination = readImageDestination(line, match.index + match[0].length)
      const targetPath = destination && localImagePath(destination.path)
      if (!targetPath) {
        continue
      }

      records.push({
        targetPath,
        line: lineNumber,
      })
    }
  })

  return records
}

// Cache only within this refresh: repeated figures share IO, changed files are
// checked again on the next refresh rather than staying stale for the session.
export async function validatePreviewImages({
  renderedDocument,
  resolutionBasePath,
  readPathInfo,
  signal,
}: ImageValidationOptions): Promise<PreviewDiagnostic[]> {
  const externalDiagnostics: PreviewDiagnostic[] = []
  const paths = new Map<string, Promise<PathInfo>>()
  function getPathInfo(targetPath: string) {
    let pending = paths.get(targetPath)
    if (!pending) {
      pending = readPathInfo({ documentPath: resolutionBasePath, targetPath })
      paths.set(targetPath, pending)
    }
    return pending
  }
  const seenImageTargets = new Set<string>()
  const imageTargets = collectImageTargets(renderedDocument.body, renderedDocument.bodyLineOffset)

  for (const imageTarget of imageTargets) {
    if (signal.aborted) return []
    const dedupeKey = `${imageTarget.line}:${imageTarget.targetPath}`
    if (seenImageTargets.has(dedupeKey)) {
      continue
    }
    seenImageTargets.add(dedupeKey)

    if (!resolutionBasePath && !isAbsoluteFilesystemPath(imageTarget.targetPath)) {
      externalDiagnostics.push({
        severity: 'warning',
        line: imageTarget.line,
        message: `Save the document to validate relative image path \`${imageTarget.targetPath}\` and its PDF fallback assets.`,
      })
      continue
    }

    try {
      const info = await getPathInfo(imageTarget.targetPath)

      if (signal.aborted) return []

      if (!info.exists) {
        externalDiagnostics.push({
          severity: 'error',
          line: imageTarget.line,
          message: `Image file not found: \`${imageTarget.targetPath}\` (resolved to \`${info.path}\`).`,
        })
        continue
      }

      if (!info.isFile) {
        externalDiagnostics.push({
          severity: 'error',
          line: imageTarget.line,
          message: `Image path is not a file: \`${imageTarget.targetPath}\` (resolved to \`${info.path}\`).`,
        })
        continue
      }

      if (/\.svg$/i.test(imageTarget.targetPath)) {
        let hasPdfFallback = false

        for (const extension of SVG_EXPORT_FALLBACKS) {
          if (signal.aborted) return []
          const fallbackInfo = await getPathInfo(replaceExtension(imageTarget.targetPath, extension))

          if (fallbackInfo.exists && fallbackInfo.isFile) {
            hasPdfFallback = true
            break
          }
        }

        if (!hasPdfFallback) {
          externalDiagnostics.push({
            severity: 'warning',
            line: imageTarget.line,
            message: `SVG preview works, but PDF export needs a sibling \`.png\`, \`.pdf\`, or \`.jpg\` fallback for \`${imageTarget.targetPath}\`.`,
          })
        }
      }
    } catch (error) {
      externalDiagnostics.push({
        severity: 'error',
        line: imageTarget.line,
        message: `Failed to resolve image path \`${imageTarget.targetPath}\`: ${
          error instanceof Error ? error.message : String(error)
        }`,
      })
    }

  }
  return signal.aborted ? [] : externalDiagnostics
}
