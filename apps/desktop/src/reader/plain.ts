import {applyDisk,diskEdit} from '../lib/externalEdit'
import { Compartment, EditorState, StateEffect, StateField } from '@codemirror/state'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { Decoration, EditorView, keymap, type DecorationSet } from '@codemirror/view'
import type { Entry } from './archive'
import { chapters } from './chapters'

const highlight = StateEffect.define<DecorationSet>()
const highlights = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    if (tr.docChanged) return Decoration.none
    for (const effect of tr.effects) if (effect.is(highlight)) return effect.value
    return value
  },
  provide: (field) => EditorView.decorations.from(field),
})
const match = Decoration.mark({ class: 'txt-match' })
const current = Decoration.mark({ class: 'txt-selected' })

export function openText(
  page: HTMLElement,
  source: string | import('@codemirror/state').Text,
  changed: (modified:boolean) => void,
  outline: (entries: Entry[]) => void,
  progress: () => void,
) {
  let saved:import('@codemirror/state').Text
  const access = new Compartment()
  const chapterIndex = new Compartment()
  const defer = source.length >= 2 * 1024 * 1024
  const permissions = (locked: boolean) => [
    EditorState.readOnly.of(locked),
    EditorView.editable.of(!locked),
    EditorView.contentAttributes.of({
      'aria-label': '文本文档',
      'aria-readonly': String(locked),
      tabindex: '0',
    }),
  ]
  const view = new EditorView({
    parent: page,
    doc: source,
    extensions: [
      access.of(permissions(false)),
      chapterIndex.of(defer ? [] : chapters),
      highlights,
      history(),
      EditorView.lineWrapping,
      EditorState.changeFilter.of((tr) => !tr.startState.readOnly || !tr.docChanged),
      keymap.of([...defaultKeymap, ...historyKeymap]),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          if(update.transactions.some(tr=>tr.annotation(diskEdit)))saved=update.state.doc
          else changed(!update.state.doc.eq(saved))
          refresh()
        }
        if (update.geometryChanged || update.viewportChanged) progress()
      }),
    ],
  })
  saved=view.state.doc
  const count = document.getElementById('amount')!
  let labels: string[] = []
  function refresh() {
    if (view.dom.isConnected) count.textContent = view.state.doc.length.toLocaleString() + ' 字符'
    const items = view.state.field(chapters, false)?.items ?? []
    if (items.length === labels.length && items.every((v, i) => v.label === labels[i])) return
    labels = items.map((item) => item.label)
    outline(
      labels.map((label, i) => ({
        label,
        go() {
          const chapter = view.state.field(chapters).items[i]
          view.dispatch({ effects: EditorView.scrollIntoView(chapter.from, { y: 'start', yMargin: 22 }) })
        },
      })),
    )
  }
  refresh()
  let cancelled = false
  if (defer)
    requestIdleCallback(
      () => {
        if (cancelled) return
        view.dispatch({ effects: chapterIndex.reconfigure(chapters) })
        refresh()
      },
      { timeout: 1000 },
    )
  return {
    editor:view,
    saved:()=>{saved=view.state.doc},
    refresh,
    destroy() {
      cancelled = true
      view.destroy()
    },
    focus: () => view.focus(),
    updateFromDisk(next:string){
      if(view.composing)return false
      const previous=view.state.doc.toString()
      if(previous!==next)applyDisk(view,previous,next)
      return true
    },
    value: () => view.state.doc.toString(),
    measure: () => view.requestMeasure(),
    lock(locked: boolean) {
      view.dispatch({ effects: access.reconfigure(permissions(locked)) })
    },
    chapter() {
      const items = view.state.field(chapters, false)?.items ?? []
      const pos = view.lineBlockAtHeight(view.scrollDOM.scrollTop + 60 - view.documentPadding.top).from
      let lo = 0,
        hi = items.length
      while (lo + 1 < hi) {
        const mid = (lo + hi) >>> 1
        if (items[mid].from > pos) hi = mid
        else lo = mid
      }
      return lo
    },
    showMatches(positions: number[], selected: number, size: number) {
      const marks = positions
        .slice(0, 1500)
        .map((p, i) => (i === selected ? current : match).range(p, p + size))
      const p = positions[selected]
      if (selected >= marks.length && p !== undefined) marks.push(current.range(p, p + size))
      const mark = highlight.of(Decoration.set(marks))
      view.dispatch({
        effects: p === undefined ? mark : [mark, EditorView.scrollIntoView(p, { y: 'center' })],
      })
    },
  }
}
