import { StateEffect, type Transaction } from '@codemirror/state'
import { EditorView, ViewPlugin, runScopeHandlers } from '@codemirror/view'
import { renderedCaret } from './markdownCaret'

// Focus is also acquired by session restore, toolbar actions and tab switches.
// Only an intentional edit or cursor movement should disclose source.
export const localEdit = StateEffect.define<boolean>()
export function editingAfter(tr: Transaction, previous: boolean) {
  if (tr.state.readOnly) return false
  const explicit = tr.effects.find(e => e.is(localEdit))
  if (explicit) return explicit.value
  return previous || tr.isUserEvent('select.pointer') || tr.isUserEvent('input') ||
    tr.isUserEvent('delete') || tr.isUserEvent('move')
}

export const localEditing = [
  ViewPlugin.define(view => {
    const reset = () => {
      if (view.composing) {
        view.contentDOM.addEventListener('compositionend', finishComposition, { once: true })
        return
      }
      if (view.dom.closest('.mode-writing')) view.contentDOM.blur()
      if (!view.dom.classList.contains('rendered-idle')) view.dispatch({ effects: localEdit.of(false) })
    }
    const finishComposition = () => queueMicrotask(() => {
      if (view.dom.isConnected) view.dispatch({ effects: localEdit.of(false) })
    })
    // A dormant Markdown pane should not restyle thousands of KaTeX nodes
    // on window focus. Give keyboard input to CM on the first editing key.
    const startTyping = (e: KeyboardEvent) => {
      if (e.target !== document.body || e.defaultPrevented || view.state.readOnly ||
          !view.dom.closest('.mode-writing') || document.querySelector('dialog[open], .action-menu') ||
          /^(Control|Shift|Meta|Alt|Escape|Tab|F\d+)$/.test(e.key)) return
      if ((e.ctrlKey || e.metaKey) && !/^[acvxzy]$/i.test(e.key)) return
      view.focus()
      if (!e.ctrlKey && !e.metaKey) view.dispatch({ effects: localEdit.of(true) })
      if (runScopeHandlers(view, e, 'editor')) e.preventDefault()
    }
    window.addEventListener('keydown', startTyping)
    window.addEventListener('desk-deactivate', reset)
    return { destroy() {
      window.removeEventListener('keydown', startTyping)
      window.removeEventListener('desk-deactivate', reset)
      view.contentDOM.removeEventListener('compositionend', finishComposition)
    } }
  }),
  EditorView.updateListener.of(update => {
    if (update.docChanged || update.selectionSet || update.focusChanged) CSS.highlights.delete('mdtex-drag')
  }),
  EditorView.focusChangeEffect.of((_, active) => active ? null : localEdit.of(false)),
  EditorView.domEventHandlers({
    mousedown(e, view) {
      if (e.button !== 0 || e.target !== view.contentDOM || view.composing) return false
      const rect = view.contentDOM.getBoundingClientRect()
      const style = getComputedStyle(view.contentDOM)
      if (e.clientX >= rect.left + parseFloat(style.paddingLeft) &&
          e.clientX <= rect.right - parseFloat(style.paddingRight)) return false
      view.dispatch({ effects: localEdit.of(false) })
      e.preventDefault()
      return true
    },
    keydown(e, view) {
      if (!view.dom.classList.contains('rendered-idle') && e.key !== 'Escape') return false
      if (view.state.readOnly || e.isComposing || e.defaultPrevented) return false
      if (e.key === 'Escape') view.dispatch({ effects: localEdit.of(false) })
      else if (!e.metaKey && !e.ctrlKey && !e.altKey &&
        (e.key.length === 1 || /^(Arrow.*|Home|End|Enter|Backspace|Delete|Process)$/.test(e.key))) {
        view.dispatch({ effects: localEdit.of(true) })
      }
      return false
    },
  }),
]

type Hit = { from: number; to: number; anchor: number }
const hits = new WeakMap<HTMLElement, (x: number, y: number) => Hit>()
// Defer disclosure until release so a drag can select across rendered widgets
// without replacing them halfway through the gesture.
export function bindRenderedText(node: HTMLElement, view: EditorView, length: number,
  fallback: number, activate: (hit: Hit) => void) {
  const hit = (x: number, y: number) => {
    const from = view.posAtDOM(node)
    const to = Math.min(view.state.doc.length, from + length)
    const raw = view.state.sliceDoc(from, to)
    const offset = renderedCaret(node, raw, x, y) ?? fallback
    return { from, to, anchor: Math.min(to, from + offset) }
  }
  hits.set(node, hit)
  node.addEventListener('mousedown', e => {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.defaultPrevented || !node.isConnected) return
    if ((e.target as Element).closest('button,input,textarea,select')) return
    e.preventDefault()
    e.stopPropagation()
    const doc = node.ownerDocument
    CSS.highlights.delete('mdtex-drag')
    const origin = doc.caretRangeFromPoint(e.clientX, e.clientY)
    const start = hit(e.clientX, e.clientY)
    const original = view.state.doc
    const anchor = e.shiftKey ? view.state.selection.main.anchor : start.anchor
    let dragged = e.shiftKey
    if (dragged) view.dispatch({ selection: { anchor, head: start.anchor }, effects: localEdit.of(false) })
    const stop = () => {
      doc.removeEventListener('mousemove', move, true)
      doc.removeEventListener('mouseup', release, true)
      doc.defaultView?.removeEventListener('blur', stop)
    }
    function move(ev: MouseEvent) {
      if (!node.isConnected || view.state.doc !== original) return stop()
      if (!dragged && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) return
      dragged = true
      const x = ev.clientX, y = ev.clientY
      let el = doc.elementFromPoint(x, y) as HTMLElement | null
      while (el && !hits.has(el)) el = el.parentElement
      const head = el && view.contentDOM.contains(el) && EditorView.findFromDOM(el) === view
        ? hits.get(el)!(x, y).anchor : view.posAtCoords({x,y}, false)
      view.focus()
      view.dispatch({ selection: { anchor, head }, effects: localEdit.of(false) })
      const end = doc.caretRangeFromPoint(x, y)
      if (origin && end && view.contentDOM.contains(end.startContainer)) {
        const [a, b] = origin.compareBoundaryPoints(Range.START_TO_START, end) < 0 ? [origin, end] : [end, origin]
        const range = a.cloneRange()
        range.setEnd(b.startContainer, b.startOffset)
        CSS.highlights.set('mdtex-drag', new Highlight(range))
      }
    }
    function release() {
      stop()
      if (!dragged && !view.state.readOnly && node.isConnected && view.state.doc === original) activate(start)
    }
    doc.addEventListener('mousemove', move, true)
    doc.addEventListener('mouseup', release, true)
    doc.defaultView?.addEventListener('blur', stop)
  })
}

