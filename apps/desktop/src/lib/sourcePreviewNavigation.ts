import type { ParsedPreviewAnchor } from './documentMetadata'

export function findSourceAnchorForPreviewTarget(root: HTMLElement, target: Node): HTMLElement | null {
  if (target === root || !root.contains(target)) return null
  const element = target instanceof Element ? target : target.parentElement
  if (element?.closest('a,button,.mdtex-bibliography,.mdtex-disclosure > summary')) return null
  let found: HTMLElement | null = null
  for (const marker of root.querySelectorAll<HTMLElement>('mdtex-anchor')) {
    // A paragraph's own marker is inside the clicked paragraph, whereas block
    // equations and figures follow a marker in a preceding empty paragraph.
    if (target.contains(marker)) return marker
    if (marker.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING) found = marker
    else break
  }
  return found
}

export function mapPreviewSourceRange(before: string, after: string, firstLine: number, lastLine: number) {
  before = before.replace(/\r\n?/g, '\n')
  after = after.replace(/\r\n?/g, '\n')
  const lines = before.split('\n')
  const start = Math.max(0, Math.min(lines.length - 1, firstLine - 1))
  const end = Math.max(start, Math.min(lines.length - 1, lastLine - 1))
  const from = lines.slice(0, start).reduce((length, line) => length + line.length + 1, 0)
  const to = from + lines.slice(start, end + 1).join('\n').length
  if (before === after) return { from, to }

  // Include pending edits when the user double-clicks before the preview debounce
  // finishes. Positions outside the changed span keep their exact correspondence.
  let prefix = 0
  while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) prefix++
  let suffix = 0
  while (suffix < before.length - prefix && suffix < after.length - prefix &&
    before[before.length - suffix - 1] === after[after.length - suffix - 1]) suffix++
  const map = (position: number, endBias: boolean) => {
    if (position <= prefix) return position
    if (position >= before.length - suffix) return position + after.length - before.length
    return endBias ? after.length - suffix : prefix
  }
  return { from: map(from, false), to: map(to, true) }
}

export function rankPreviewAnchors(anchors: readonly ParsedPreviewAnchor[], line: number) {
  const distance = (anchor: ParsedPreviewAnchor) =>
    Math.max(anchor.sourceLineStart - line, line - anchor.sourceLineEnd, 0)
  return anchors.filter(anchor => anchor.kind !== 'raw').sort((a, b) =>
    distance(a) - distance(b) ||
    Number(a.sourceLineStart > line) - Number(b.sourceLineStart > line) ||
    (a.sourceLineEnd - a.sourceLineStart) - (b.sourceLineEnd - b.sourceLineStart))
}

// Anchors can live inside a paragraph or in an empty paragraph just before a
// heading, equation or figure. Their own display:none rectangles are unusable.
export function findPreviewAnchorTarget(root: HTMLElement, id: string): HTMLElement | null {
  const marker = [...root.querySelectorAll<HTMLElement>('mdtex-anchor')]
    .find(node => node.dataset.sourceAnchor === id)
  return marker ? previewTarget(root, marker) : null
}

export function previewTarget(root: HTMLElement, marker: HTMLElement): HTMLElement | null {
  const visible = (element: HTMLElement) => element.getBoundingClientRect().height > 0 &&
    Boolean(element.textContent?.trim() || element.querySelector('img,svg,math,.mdtex-pdf-preview'))
  if (marker.parentElement && marker.parentElement !== root && !marker.parentElement.matches('details.mdtex-disclosure') && visible(marker.parentElement)) {
    return marker.parentElement
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT)
  walker.currentNode = marker
  for (let next = walker.nextNode(); next; next = walker.nextNode()) {
    if (!(next instanceof HTMLElement)) continue
    if (next.tagName.toLowerCase() === 'mdtex-anchor') break
    if (next.matches('details.mdtex-disclosure')) return next.querySelector('summary')
    if (visible(next)) return next
  }
  return null
}
