import { linkReading, locate, reveal } from '../../lib/readingSync'
import { attachSplit } from '../../lib/splitHandle'
import type { joinPaper } from '../../tex/semantics/paper'
import { EditorState } from '@codemirror/state'
import { Decoration, EditorView } from '@codemirror/view'
import { projection, publish } from './projection'

// A short line such as a single space is a poor sample of the manuscript's
// proportional font. CodeMirror 6 may repeatedly rebuild the height map with
// very different mean character widths at the end of a long document. Wrap
// such lines in a neutral mark so its standard sample string is used instead.
const shortLine = Decoration.mark({ class: 'paper-short' })
const stableMetrics = EditorView.decorations.of((view) => {
  if (view.state.doc.length < 50000) return Decoration.none
  const ranges = []
  const doc = view.state.doc
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to;) {
      const line = doc.lineAt(pos)
      if (line.length > 0 && line.length <= 20 && line.from >= from && /^[ -~]+$/.test(line.text))
        ranges.push(shortLine.range(line.from, line.to))
      pos = line.to + 1
    }
  }
  return Decoration.set(ranges, true)
})

// The same document offsets drive the editable source and its read-only
// projection. Only the source owns the undo history, parser and file session.
export function livePreview(source: EditorView) {
  const parent = source.dom.parentElement!
  parent.classList.add('tex-split')
  const preview = new EditorView({
    parent,
    state: EditorState.create({
      doc: source.state.doc,
      extensions: [
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
        EditorView.lineWrapping,
        projection,
        stableMetrics,
        EditorView.editorAttributes.of({ class: 'tex-preview' }),
        EditorView.contentAttributes.of({ 'aria-label': '实时预览', 'aria-readonly': 'true' }),
      ],
    }),
  })
  const detach = attachSplit(parent)
  let anchors: ReturnType<typeof joinPaper>['anchors'] = []
  function map(pos: number, reverse: boolean) {
    if (pos < 0) return pos
    let delta = 0
    for (const a of anchors) {
      const from = reverse ? a.start : a.from
      const to = reverse ? a.to + a.delta : a.to
      if (pos < from) break
      if (pos < to) {
        // joinPaper inserts one newline on either side of the expanded span.
        const span = Math.max(1, a.to + a.delta - a.start - 2)
        const fraction = reverse
          ? Math.min(0.999999, Math.max(0, (pos - a.start - 1) / span))
          : (pos - a.from) / Math.max(1, a.to - a.from)
        return reverse ? a.from + fraction * (a.to - a.from) : a.start + 1 + fraction * span
      }
      delta = a.delta
    }
    return pos + (reverse ? -delta : delta)
  }
  // The citation handler is lazy. Reuse the same offset mapping as scroll sync.
  const sourceDOM=source.dom as HTMLElement & {citationPeer?:{center:()=>void,view:EditorView,map:(n:number)=>number}}
  sourceDOM.citationPeer={center:()=>link.centerIndependently(),view:preview,map:n=>Math.floor(map(n,false))}
  const link = linkReading(source, preview.scrollDOM, {
    read: () => map(locate(preview), true),
    write: (pos) => reveal(preview, map(pos, false)),
  })
  function render(paper?: ReturnType<typeof joinPaper>) {
    anchors = paper?.anchors ?? []
    const doc = paper?.doc ?? source.state.doc.toString()
    const changes =
      preview.state.doc.toString() === doc
        ? undefined
        : { from: 0, to: preview.state.doc.length, insert: doc }
    preview.dispatch({ changes, effects: publish.of(paper?.items ?? source.state.field(projection).items) })
    link.refresh()
  }
  return {
    get joined() {
      return anchors.length > 0
    },
    preview,
    render,
    destroy() {
      delete sourceDOM.citationPeer
      link.destroy()
      detach()
      preview.destroy()
      parent.classList.remove('tex-split')
    },
  }
}
