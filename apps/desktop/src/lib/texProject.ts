import { parseTexDocumentSource } from './texDocumentAdapter.ts'
import { maskTexCommentEnvironments } from './texComments.ts'
import type { MetadataDiagnostic, ParsedDocumentSource } from './documentMetadata'

export type TexProjectFile = { path: string; content: string }
export type TexSourceLocation = { file: string; line: number; entryLine: number }
export type TexProjectSnapshot = {
  entryFile: string
  source: string
  locations: TexSourceLocation[]
  files: TexProjectFile[]
  diagnostics: MetadataDiagnostic[]
  graphics?: Record<string, string>
}
export type TexProjectReader = (entryFile: string, target: string) => Promise<TexProjectFile>

export function normalizeTexPath(path: string) {
  return path.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^([A-Z]):/, (_, drive: string) => `${drive.toLowerCase()}:`)
}

// Only standalone input/include statements are expanded. Inline/conditional or
// macro-generated file loading stays visible rather than guessing TeX execution.
export async function loadTexProject(entry: TexProjectFile, read: TexProjectReader,
  exists?: (entryFile: string, target: string) => Promise<boolean>): Promise<TexProjectSnapshot> {
  const diagnostics: MetadataDiagnostic[] = []
  const locations: TexSourceLocation[] = []
  const output: string[] = []
  const files = new Map<string, TexProjectFile>([[normalizeTexPath(entry.path), entry]])
  const cache = new Map<string, Promise<TexProjectFile>>()
  let total = 0
  const push = (text: string, file: string, line: number, entryLine: number) => {
    total += text.length + 1
    if (total > 4_000_000 || output.length > 100_000) throw new Error('TeX project expansion exceeds 4 MB / 100,000 lines')
    output.push(text)
    locations.push({ file, line, entryLine })
  }
  const expand = async (file: TexProjectFile, ancestors: string[], inheritedEntryLine?: number) => {
    const key = normalizeTexPath(file.path)
    const comments = maskTexCommentEnvironments(file.content)
    const lines = file.content.replace(/\r\n?/g, '\n').split('\n')
    let literal = false
    let conditional = 0
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index]
      const entryLine = inheritedEntryLine ?? index + 1
      if (comments.excludedLines.has(index)) {
        // Keep source and coordinates intact for the parser, but never resolve
        // dependencies or interpret conditionals inside excluded text.
        push(line, file.path, index + 1, entryLine)
        continue
      }
      const uncommented = line.replace(/(?<!\\)%.*$/, '')
      if (/\\begin\{(?:verbatim|lstlisting|minted)\}/.test(uncommented)) literal = true
      if (literal) {
        push(line, file.path, index + 1, entryLine)
        if (/\\end\{(?:verbatim|lstlisting|minted)\}/.test(uncommented)) literal = false
        continue
      }
      if (/^\s*\\endinput\b/.test(uncommented)) break
      if (/^\s*\\if[A-Za-z]*\b/.test(uncommented)) conditional++
      if (/^\s*\\fi\b/.test(uncommented)) conditional = Math.max(0, conditional - 1)
      const bibliographyCommand = /^\s*\\bibliography\s*\{([^}]+)\}\s*$/.exec(uncommented)
      if (!conditional && bibliographyCommand) {
        // A generated BBL can be stale or use package-specific markup. Preserve
        // the established BibTeX route whenever all requested databases exist.
        const databases = bibliographyCommand[1].split(',').map(name => name.trim()).filter(Boolean)
          .map(name => /\.bib$/i.test(name) ? name : `${name}.bib`)
        let databasesReadable = databases.length > 0
        for (const target of databases) {
          try {
            let promise = cache.get(target)
            if (!promise) { promise = read(entry.path, target); cache.set(target, promise) }
            await promise
          } catch { databasesReadable = false; break }
        }
        if (databasesReadable) {
          push(line, file.path, index + 1, entryLine)
          continue
        }
        const basename = entry.path.replace(/\\/g, '/').split('/').at(-1)!.replace(/\.tex$/i, '')
        try {
          const target = `${basename}.bbl`
          let promise = cache.get(target)
          if (!promise) { promise = read(entry.path, target); cache.set(target, promise) }
          const bibliography = await promise
          if (!/\\begin\{thebibliography\}/.test(bibliography.content)) throw Error('Unsupported BBL format')
          files.set(normalizeTexPath(bibliography.path), bibliography)
          push('', file.path, index + 1, entryLine)
          await expand(bibliography, [...ancestors, key], entryLine)
          push('', file.path, index + 1, entryLine)
          continue
        } catch { /* No generated classic BBL: retain the application's BibTeX route. */ }
      }
      const match = /^\s*\\(input|include)\s*(?:\{([^{}]+)\}|([^\s{}%]+))\s*$/.exec(uncommented)
      if (!match || conditional) {
        push(line, file.path, index + 1, entryLine)
        continue
      }
      const target = (match[2] ?? match[3]).trim()
      const diagnostic = (code: string, message: string) => diagnostics.push({
        severity: 'warning', code, message, line: entryLine, sourceFile: file.path,
        sourceLine: index + 1, construct: match[1], fallback: 'source',
      })
      if (/[\\#$]/.test(target) || /^(?:[a-z]+:|\/)/i.test(target) || target.split('/').includes('..')) {
        diagnostic('TEX_PROJECT_PATH', `Cannot safely expand TeX input: ${target}`)
        push(line, file.path, index + 1, entryLine)
        continue
      }
      try {
        if (ancestors.length >= 24 || files.size >= 256) throw new Error('Project dependency limit exceeded')
        const withExtension = /\.[a-z0-9]+$/i.test(target) ? target : `${target}.tex`
        // Standard TeX resolves input paths from the compilation root, not the
        // including file's directory. Preserve that convention consistently.
        let promise = cache.get(withExtension)
        if (!promise) {
          promise = read(entry.path, withExtension)
          cache.set(withExtension, promise)
        }
        const child = await promise
        const childKey = normalizeTexPath(child.path)
        if ([...ancestors, key].includes(childKey)) throw new Error('Cyclic TeX input')
        files.set(childKey, child)
        push('', file.path, index + 1, entryLine)
        await expand(child, [...ancestors, key], entryLine)
        push('', file.path, index + 1, entryLine)
      } catch (error) {
        diagnostic('TEX_PROJECT_INPUT', `${target}: ${error instanceof Error ? error.message : String(error)}`)
        push(line, file.path, index + 1, entryLine)
      }
    }
  }
  try {
    await expand(entry, [])
  } catch (error) {
    // An over-limit project must never publish a silently truncated manuscript.
    return { entryFile: entry.path, source: entry.content,
      locations: entry.content.split(/\r?\n/).map((_, i) => ({ file: entry.path, line: i + 1, entryLine: i + 1 })),
      files: [entry], diagnostics: [{ severity: 'error', line: 1, code: 'TEX_PROJECT_LIMIT',
        message: String(error), fallback: 'source', sourceFile: entry.path }] }
  }
  const source = output.join('\n')
  const graphics: Record<string, string> = {}
  if (exists) {
    const visibleSource = maskTexCommentEnvironments(source).lines.join('\n')
    const paths = [...(visibleSource.match(/\\graphicspath\{((?:\{[^}]+\})+)\}/)?.[1] ?? '').matchAll(/\{([^}]+)\}/g)].map(match => match[1])
    for (const match of visibleSource.matchAll(/\\includegraphics\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}/g)) {
      const target = match[1].trim()
      if (target in graphics || /[\\#$]/.test(target)) continue
      const candidates = ['', ...paths].flatMap(base => /\.[a-z0-9]+$/i.test(target)
        ? [base + target] : ['.pdf', '.png', '.jpg', '.jpeg', '.svg', '.eps'].map(extension => base + target + extension))
      for (const candidate of candidates) {
        if (await exists(entry.path, candidate).catch(() => false)) { graphics[target] = candidate; break }
      }
    }
  }
  return { entryFile: entry.path, source, locations, files: [...files.values()], diagnostics, graphics }
}

function attr(value: string) { return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;') }

export function parseTexProject(project: TexProjectSnapshot): ParsedDocumentSource {
  const parsed = parseTexDocumentSource(project.source, { graphics: project.graphics })
  const blocks = parsed.compatibilityDebug?.blocks ?? []
  for (const block of blocks) {
    const start = project.locations[block.sourceLineStart - 1]
    const end = project.locations[block.sourceLineEnd - 1] ?? start
    if (!start) continue
    block.sourceFile = start.file
    block.originalLineStart = start.line
    block.originalLineEnd = end?.file === start.file ? end.line : start.line
    block.sourceLineStart = start.entryLine
    block.sourceLineEnd = end?.entryLine ?? start.entryLine
  }
  parsed.body = blocks.filter(block => block.environment !== 'preamble' && block.environment !== 'trailer')
    .map(block => `<mdtex-anchor data-source-anchor="${block.id}" data-kind="${block.kind}" data-source-start="${block.sourceLineStart}" data-source-end="${block.sourceLineEnd}" data-source-file="${attr(block.sourceFile ?? project.entryFile)}" data-original-start="${block.originalLineStart}" data-original-end="${block.originalLineEnd}"></mdtex-anchor>\n${block.markdown}`).join('\n\n')
  parsed.previewAnchors = blocks.map(block => ({ ...block }))
  parsed.diagnostics = [...parsed.diagnostics.map(diagnostic => {
    const location = project.locations[diagnostic.line - 1]
    return location ? { ...diagnostic, line: location.entryLine, sourceFile: location.file, sourceLine: location.line } : diagnostic
  }), ...project.diagnostics]
  return parsed
}
