type Entry = { html: string; nodes: ChildNode[] }
const snapshots = new WeakMap<HTMLElement, { html: string; entries: Entry[] }>()

export function serializePreviewNode(node: ChildNode): string {
  if (node.nodeType === Node.ELEMENT_NODE) return (node as Element).outerHTML
  if (node.nodeType === Node.COMMENT_NODE) return `<!--${node.textContent ?? ''}-->`
  return (node.textContent ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

// Keep unchanged paragraphs, formulas and hydrated figures alive. Compare the
// original markup, not live DOM (PDF hydration and jump highlights mutate it).
export function updatePreviewDom(root: HTMLElement, html: string, blocks?: string[]) {
  const previous = snapshots.get(root)
  if (previous?.html === html) return
  const template = document.createElement('template')
  if (!blocks) template.innerHTML = html
  const available = new Map<string, Entry[]>()
  for (const entry of previous?.entries ?? []) {
    if (entry.nodes.some(node => node.parentNode !== root)) continue
    const entries = available.get(entry.html) ?? []
    entries.push(entry)
    available.set(entry.html, entries)
  }
  const prepared = blocks ? blocks.map(markup => ({ markup, node: null as ChildNode | null }))
    : [...template.content.childNodes].map(node => ({ markup: serializePreviewNode(node), node }))
  const entries = prepared.map(({ markup, node }) => {
    const reused = available.get(markup)?.shift()
    if (reused) return reused
    let nodes: ChildNode[]
    if (!node) {
      template.innerHTML = markup
      // HTML parsing may split a paragraph containing a semantic block into
      // several siblings. Keep all of them, including trailing text/whitespace.
      nodes = [...template.content.childNodes]
    } else nodes = [node]
    return { html: markup, nodes }
  })
  let next = root.firstChild
  for (const node of entries.flatMap(entry => entry.nodes)) {
    if (node === next) next = next.nextSibling
    else root.insertBefore(node, next)
  }
  while (next) {
    const removed = next
    next = next.nextSibling
    removed.remove()
  }
  snapshots.set(root, { html, entries })
}

