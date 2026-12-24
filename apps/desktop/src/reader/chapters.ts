import { StateField, type Text } from '@codemirror/state'
import { Decoration, EditorView } from '@codemirror/view'

const heading = /^[ \t]*(?:第[零〇一二三四五六七八九十百千万两\d]{1,12}[章节卷部篇回]|序章|前言|后记|尾声|chapter[ \t]+[\divxlc]+\b)[^\r\n]{0,62}$/i
const title = Decoration.line({ class: 'chapter-title' })
type Chapter = { from: number; label: string }

function scan(doc: Text, first: number, last: number) {
  const found: Chapter[] = []
  let from = first
  for (const line of doc.iterRange(first, last)) {
    if (line !== '\n' && heading.test(line)) found.push({ from, label: line.trim() })
    from += line.length
  }
  return found
}
function index(items: Chapter[]) {
  return { items, lines: Decoration.set(items.map(item => title.range(item.from))) }
}

// Recheck only lines touched by the change, including both sides of a joined line.
export const chapters = StateField.define({
  create: state => index(scan(state.doc, 0, state.doc.length)),
  update(previous, tr) {
    if (!tr.docChanged) return previous
    const next: Chapter[] = []
    const { doc } = tr.startState
    let cursor = 0, scanned = -1
    function keep(before: number) {
      while (cursor < previous.items.length && previous.items[cursor].from < before) {
        const { from, label } = previous.items[cursor++]
        next.push({ from: tr.changes.mapPos(from), label })
      }
    }
    tr.changes.iterChangedRanges((a, b, c, d) => {
      keep(doc.lineAt(a).from)
      const end = doc.lineAt(b).to
      while (cursor < previous.items.length && previous.items[cursor].from <= end) cursor++
      const start = Math.max(scanned + 1, tr.newDoc.lineAt(c).from)
      scanned = tr.newDoc.lineAt(d).to
      if (start < scanned) {
        for (const entry of scan(tr.newDoc, start, scanned)) next.push(entry)
      }
    })
    keep(Infinity)
    return index(next)
  },
  provide: field => EditorView.decorations.from(field, value => value.lines),
})
