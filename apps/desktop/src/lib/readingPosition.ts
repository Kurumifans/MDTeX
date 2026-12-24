import { alignReading, capture } from './readingSync'
import { restoreSplit, splitRatio } from './splitHandle'
import { EditorView } from '@codemirror/view'

export type Position = {
  cursor?:number
  anchor?: { length: number; from: number; offset: number; focus?: boolean }
  top: number
  range: number
  locked: boolean
  source: boolean
  splitRatio?: number
  chapter?: number
}

let pending: Position | undefined
let stop: (() => void) | undefined
export function scroller() {
  return document.querySelector<HTMLElement>(
    '.code-editor > .cm-editor > .cm-scroller, main > .cm-editor > .cm-scroller, #page.txt .cm-scroller',
  ) ?? document.querySelector<HTMLElement>('main')
}

export function readingPosition(): Position | undefined {
  if (pending) return pending
  const el = scroller()
  if (!el) return
  const view = EditorView.findFromDOM(el)
  let anchor
  const writing = el.closest('.code-editor, main > .cm-editor')
  if (writing && view) {
    const pos = capture(view)
    if (pos >= 0) {
      const from = Math.floor(pos)
      anchor = { length: view.state.doc.length, from, offset: pos - from, focus: true }
    }
  } else if (view && el.scrollTop > view.documentPadding.top) {
    const y = el.scrollTop - view.documentPadding.top
    const block = view.lineBlockAtHeight(y)
    anchor = { length: view.state.doc.length, from: block.from, offset: (y - block.top) / Math.max(1, block.height) }
  }
  return {
    anchor,
    ...(view?{cursor:view.state.selection.main.head}:{}),
    top: el.dataset.paged ? el.scrollLeft : el.scrollTop, range: Math.max(0, el.dataset.paged ? el.scrollWidth-el.clientWidth : el.scrollHeight - el.clientHeight),
    splitRatio: writing ? splitRatio() : undefined,
    chapter: el.dataset.chapter === undefined ? undefined : Number(el.dataset.chapter),
    source: document.getElementById('source')?.getAttribute('aria-pressed') === 'true',
    locked: document.getElementById('lock')?.getAttribute('aria-pressed') === 'true',
  }
}

// One explicit origin per user jump, never one entry per scroll event.
export function recordOrigin(skipRestoring=false){
  if(window.desk&&!(skipRestoring&&pending)){
    const before=readingPosition()
    if(before)window.desk.send('origin',before)
  }
}
// TeX projection, CM viewport estimates, fonts and book images can all change
// the scroll range after opening. Stop correcting as soon as the reader acts.
export function resumeReading(value?: Position) {
  stop?.()
  if (!value) return
  const controller = new AbortController()
  const { signal } = controller
  pending = value
  const cancel = () => {
    pending = undefined
    controller.abort()
    stop = undefined
  }
  stop = cancel
  for (const event of ['wheel', 'pointerdown', 'keydown', 'touchstart', 'beforeinput'])
    window.addEventListener(event, cancel, { capture: true, signal })
  restoreSplit(value.splitRatio)
  for (const id of ['source', 'lock'] as const) {
    const button = document.getElementById(id)
    if (button && !button.hidden && value[id === 'lock' ? 'locked' : 'source'] !== (button.getAttribute('aria-pressed') === 'true'))
      button.click()
  }
  if (value.chapter !== undefined)
    window.dispatchEvent(new CustomEvent('mdtex-chapter', { detail: value.chapter }))

  let restored:EditorView|undefined
  const apply = () => {
    if (signal.aborted) return
    const el = scroller()
    if (!el) return
    if(el.dataset.paged){el.scrollLeft=Math.round((value.range?value.top/value.range:0)*(el.scrollWidth-el.clientWidth)/el.clientWidth)*el.clientWidth;return}
    const range = Math.max(0, el.scrollHeight - el.clientHeight)
    const fraction = value.range ? value.top / value.range : 0
    let next = Math.abs(range - value.range) < 3 ? value.top : range * fraction
    const view = EditorView.findFromDOM(el)
    const anchor = value.anchor
    if(view&&view!==restored&&value.cursor!==undefined&&value.cursor<=view.state.doc.length&&(!anchor||anchor.length===view.state.doc.length)){
      restored=view
      if(!view.composing&&view.state.selection.main.head!==value.cursor)
        view.dispatch({selection:{anchor:value.cursor},userEvent:'move.history'})
    }
    // Keep the same text at the top after reflow or virtual viewport measurement.
    if (anchor && view && view.state.doc.length === anchor.length && fraction < 1) {
      if (anchor.focus) {
        alignReading(view, anchor.from + anchor.offset)
        return
      }
      const block = view.lineBlockAt(anchor.from)
      next = view.documentPadding.top + block.top + block.height * anchor.offset
    }
    if (Math.abs(el.scrollTop - next) > 0.5) el.scrollTop = next
  }
  apply()
  requestAnimationFrame(apply)
  void document.fonts.ready.then(apply)
  document.addEventListener('load', apply, { signal, capture: true })
  for (const delay of [50, 150, 400, 950, 1700]) window.setTimeout(apply, delay)
  window.setTimeout(() => { if (!signal.aborted) cancel() }, 1900)
}
