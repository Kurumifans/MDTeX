import { Language, Parser } from 'web-tree-sitter'
import runtime from 'web-tree-sitter/web-tree-sitter.wasm?url'
import grammar from '@lumis-sh/wasm-latex/tree-sitter-latex.wasm?url'
import { SyntaxBuffer, type Request } from '../tex/syntax/buffer'
import { analyzeProject, type Frame } from '../tex/semantics/analyze'

async function start() {
  await Parser.init({ locateFile: () => new URL(runtime, self.location.href).href })
  const parser = new Parser()
  parser.setLanguage(await Language.load(new Uint8Array(await (await fetch(grammar)).arrayBuffer())))
  return new SyntaxBuffer(parser)
}
const ready = start()
type Job = Request & {
  entry: string
  files?: Record<string, string>
  edges?: Record<string, string>
  refs?: Record<string, string>
  modified?: Record<string, string>
}
const frames = new Map<string, Frame>()
let links: Record<string, string> = {}
let refs: Record<string, string> = {}
const children = new Map<string, SyntaxBuffer>()
function difference(a: string, b: string) {
  let i = 0,
    endA = a.length,
    endB = b.length
  while (i < endA && i < endB && a[i] === b[i]) i++
  while (endA > i && endB > i && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }
  if (i && /[\uD800-\uDBFF]/.test(a[i - 1])) i--
  if (endA < a.length && /[\uDC00-\uDFFF]/.test(a[endA])) {
    endA++
    endB++
  }
  return { from: i, to: endA, insert: b.slice(i, endB) }
}
self.onmessage = async ({ data }: MessageEvent<Job>) => {
  const { epoch, version } = data
  try {
    const session = await ready
    const tree =
      'full' in data && session.tree && session.epoch === epoch && version > session.version
        ? session.update({
            epoch,
            version,
            base: session.version,
            changes: [difference(session.source, data.full)],
          })
        : session.update(data)
    if (!tree) {
      self.postMessage({ epoch, version, report: null })
      return
    }
    if (data.edges) links = data.edges
    if (data.refs) refs = data.refs
    for (const [key, source] of Object.entries(data.files ?? data.modified ?? {})) {
      if (key === data.entry) continue
      const old = frames.get(key)
      if (old?.source === source) continue
      const buffer = children.get(key) ?? new SyntaxBuffer(session.parser)
      children.set(key, buffer)
      const child = buffer.update(
        old
          ? { epoch, version, base: buffer.version, changes: [difference(old.source, source)] }
          : { epoch, version, full: source },
      )
      if (!child) throw Error('子文件解析中止')
      frames.set(key, { tree: child, source })
    }
    frames.set(data.entry, { tree, source: session.source })
    const report = analyzeProject(
      data.entry,
      frames,
      (parent, command) => links[JSON.stringify([parent, command])],
      refs,
    )
    for (const child of report.occurrences.slice(1)) {
      const parent = report.occurrences.find((x) => x.id === child.parent)!
      parent.items.push({ kind: 'child', value: child.id, from: child.from!, to: child.to! })
    }
    for (const occurrence of report.occurrences) occurrence.items.sort((a, b) => a.from - b.from)
    self.postMessage({ epoch, version, report })
  } catch (error) {
    self.postMessage({ epoch, version, error: String(error) })
  }
}
