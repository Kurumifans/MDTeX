import { Decoration, MatchDecorator, ViewPlugin } from '@codemirror/view'
const marks = new MatchDecorator({
  regexp: /\\(?:[a-zA-Z@]+\*?|.)|%.*|[{}[\]$&]|[0-9]+(?:\.[0-9]+)?/g,
  decoration: (m) =>
    Decoration.mark({
      class:
        'tex-' +
        (m[0][0] === '%'
          ? 'comment'
          : m[0][0] === '\\'
            ? 'keyword'
            : /^\d/.test(m[0])
              ? 'number'
              : 'string'),
    }),
})
export const syntaxColors = ViewPlugin.define(
  (view) => ({
    decorations: marks.createDeco(view),
    update(update: import('@codemirror/view').ViewUpdate) {
      this.decorations = marks.updateDeco(update, this.decorations)
    },
  }),
  { decorations: (v) => v.decorations },
)

const open = 'M3 18V6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v2M3 19l3-8h16l-3 9H4z'
const newFile = 'M13 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10M14 3v6h6L14 3M9 14h6m-3-3v6'
const icons: Record<string, string> = {
  open,
  'start-open': open,
  'new-tab': newFile,
  'start-new': newFile,
  close: 'M6 6l12 12M18 6 6 18',
  add: 'M5 12h14M12 5v14',
  library: 'M4 4v16M8 4v16m4-16v16m3-15 5 14',
  print: 'M7 8V3h10v5M6 17H3v-7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v7h-3M7 14h10v7H7zM17 11h1',
}
export function setupIcons() {
  for (const [id, d] of Object.entries(icons)) {
    const b = document.getElementById(id)!
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('viewBox', '0 0 24 24')
    svg.setAttribute('aria-hidden', 'true')
    svg.classList.add('glyph')
    const path = document.createElementNS(svg.namespaceURI, 'path')
    path.setAttribute('d', d)
    svg.append(path)
    b.prepend(svg)
    if (b.title) b.setAttribute('aria-label', b.title)
  }
}
