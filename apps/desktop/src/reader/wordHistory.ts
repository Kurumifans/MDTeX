import {primary} from '../lib/commands'
// All Word tabs share one HTML document. Chromium's document-wide undo stack
// can otherwise target a field that is now parked in a different tab.
export function wordHistory() {
  type Edit = { field: HTMLElement; nodes: Node[] }
  type Step = Edit | {field: HTMLElement; run: () => void; inverse: () => void}
  const undo: Step[] = [],
    redo: Step[] = []
  function snapshot(field: HTMLElement): Edit {
    return { field, nodes: Array.from(field.childNodes, (n) => n.cloneNode(true)) }
  }
  let prior: Edit | undefined
  let applying = false
  function bind(page: HTMLElement, signal: AbortSignal) {
    function replay(back: boolean) {
      const stack = back ? undo : redo,
        entry = stack.at(-1)
      if (!entry || !entry.field.isContentEditable || !page.contains(entry.field)) return
      stack.pop()
      const field = entry.field
      if ('run' in entry) {
        ;(back ? redo : undo).push({field, run: entry.inverse, inverse: entry.run})
        entry.run()
        field.focus({preventScroll:true})
        prior = snapshot(field)
        return
      }
      ;(back ? redo : undo).push(snapshot(field))
      applying = true
      try {
        field.replaceChildren(...entry.nodes)
        field.focus({ preventScroll: true })
        const r = document.createRange()
        r.selectNodeContents(field)
        r.collapse(false)
        const selection = getSelection()
        selection?.removeAllRanges()
        selection?.addRange(r)
        field.dispatchEvent(new Event('input', { bubbles: true }))
        prior = snapshot(field)
      } finally {
        applying = false
      }
    }
    page.addEventListener(
      'keydown',
      (e) => {
        if (!primary(e) || e.altKey || e.isComposing) return
        const key = e.key.toLowerCase()
        if (key === 'z' || key === 'y') {
          e.preventDefault()
          replay(key === 'z' && !e.shiftKey)
        }
      },
      { capture: true, signal },
    )
    page.addEventListener(
      'beforeinput',
      (e) => {
        if (e.inputType === 'historyUndo' || e.inputType === 'historyRedo') {
          e.preventDefault()
          replay(e.inputType === 'historyUndo')
        }
      },
      { capture: true, signal },
    )
    page.addEventListener(
      'focusin',
      (e) => {
        if (e.target instanceof HTMLElement && e.target.classList.contains('word-text'))
          prior = snapshot(e.target)
      },
      { signal },
    )
    page.addEventListener(
      'input',
      (e) => {
        if (applying || !prior || prior.field !== e.target) return
        undo.push(prior)
        if (undo.length > 100) undo.shift()
        redo.length = 0
        prior = snapshot(prior.field)
      },
      { signal },
    )
  }
  return Object.assign(bind, {
    batch(field: HTMLElement, run: () => void, inverse: () => void) {
      undo.push({field, run, inverse})
      if (undo.length > 100) undo.shift()
      redo.length = 0
      if (prior) prior = snapshot(prior.field)
    }
  })
}
