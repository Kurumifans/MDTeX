// Offsets in both DOM text nodes and CodeMirror are UTF-16 code units.
// Walk in rendering order to disambiguate repeated words around emphasis.
export function markdownOffset(source: string, before: readonly string[], target: string, offset: number) {
  let cursor = 0
  for (const piece of before) {
    if (!piece.trim()) continue
    const start = source.indexOf(piece, cursor)
    if (start >= 0) cursor = start + piece.length
  }
  if (!target) return null
  const start = source.indexOf(target, cursor)
  return start < 0 ? null : start + Math.min(target.length, Math.max(0, offset))
}

export function renderedCaret(root: HTMLElement, source: string, x: number, y: number) {
  const doc = root.ownerDocument
  const caret = doc.caretRangeFromPoint(x, y)
  if (!caret || !root.contains(caret.startContainer)) return null
  const target = caret.startContainer
  const formula = target.parentElement?.closest('.katex')
  const before: string[] = []
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const math = node.parentElement?.closest('.katex')
    if (math) {
      const tex = math.querySelector('annotation')?.textContent
      if (math === formula) return tex ? markdownOffset(source, before, tex, 0) : null
      if (tex && math.querySelector('annotation')?.contains(node)) before.push(tex)
      continue
    }
    if (node === target) return markdownOffset(source, before, node.textContent ?? '', caret.startOffset)
    if (node.textContent) before.push(node.textContent)
  }
  return null
}
