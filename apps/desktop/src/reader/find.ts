import type { openText } from './plain'
// Search only the open document and never insert markup into editable text.
export function documentSearch(page: HTMLElement, main: HTMLElement, counter: HTMLElement, editor: () => ReturnType<typeof openText> | undefined) {
  let positions: number[] = []
  let nodes: { node: Text; offset: number }[] = []
  let selected = 0,
    term = ''
  const highlight = new Highlight()
  const current = new Highlight()
  current.priority = 1
  CSS.highlights.set('matches', highlight)
  CSS.highlights.set('selected-match', current)
  let scan: HTMLElement | null = null
  function revealScan(layer: HTMLElement | null) {
    if (scan === layer) return
    scan?.classList.remove('search-hit')
    scan = layer
    scan?.classList.add('search-hit')
  }
  function reset(clear = true) {
    revealScan(null)
    if (clear && positions.length) editor()?.showMatches([], 0, 0)
    selected = 0
    term = ''
    nodes = []
    positions = []
    highlight.clear()
    current.clear()
    counter.textContent = ''
  }
  function locate(index: number) {
    let lo = 0,
      hi = nodes.length
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1
      if (nodes[mid].offset <= index) lo = mid
      else hi = mid
    }
    return nodes[lo]
  }
  function range(pos: number) {
    const r = new Range()
    const start = locate(pos),
      end = locate(pos + term.length - 1)
    r.setStart(start.node, pos - start.offset)
    r.setEnd(end.node, pos + term.length - end.offset)
    return r
  }
  function find(input: string, back = false, next = false) {
    const text = editor()
    if (!input) {
      reset()
      return
    }
    if (input !== term || !next) {
      reset()
      term = input
      let source = text?.value() ?? ''
      if (!text) {
        const walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT)
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const node = n as Text
          if (!node.length) continue
          nodes.push({ node, offset: source.length })
          source += node.data
        }
      }
      const pattern = new RegExp(input.replace(/[.*+?^{}$()|[\]\\]/g, '\\$&'), 'gi')
      for (const match of source.matchAll(pattern)) {
        positions.push(match.index)
        if (!text && positions.length <= 1500) highlight.add(range(match.index))
      }
    } else if (positions.length)
      selected = (selected + (back ? -1 : 1) + positions.length) % positions.length
    if (!positions.length) {
      counter.textContent = '无匹配'
      return
    }
    counter.textContent = selected + 1 + ' / ' + positions.length
    const p = positions[selected]
    if (text) {
      text.showMatches(positions, selected, term.length)
      return
    }
    current.clear()
    const match = range(p)
    current.add(match)
    const layer = match.startContainer.parentElement
    revealScan(layer?.classList.contains('scan-text') ? layer : null)
    if (scan) {
      scan.scrollIntoView({ block: 'nearest' })
      const rect = scan.getBoundingClientRect()
      scan.scrollTop += match.getBoundingClientRect().top - rect.top - rect.height / 2
      return
    }
    if (main.dataset.paged && main.clientWidth) {
      const first = match.getClientRects()[0]
      if (first) {
        const x = first.left - main.getBoundingClientRect().left + main.scrollLeft
        main.scrollLeft = Math.floor(x / main.clientWidth) * main.clientWidth
      }
      return
    }
    const box = match.getBoundingClientRect(),
      viewport = main.getBoundingClientRect()
    if (box.top < viewport.top + 50 || box.bottom > viewport.bottom - 35)
      main.scrollBy(0, box.top - viewport.top - viewport.height / 3)
  }
  new MutationObserver(() => { if (!editor()) reset() }).observe(page, { subtree: true, childList: true, characterData: true })
  page.addEventListener('input', () => reset(false))
  return { find, reset }
}
