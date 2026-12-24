import { divider } from './divider.ts'
import { EditorView } from '@codemirror/view'
import { alignReading, capture, focusLine, restore } from './readingSync'
import { dismissMenus } from './menus'

// A reflow can move the old first column into the second one. Preserve the
// original text point until the user turns the page or changes reading mode.
const pageMarks = new WeakMap<HTMLElement, { mode: string; left: number; node: Node; offset: number }>()

// Keep a single anchor throughout a drag. Re-sampling each reflow accumulates
// rounding errors, particularly on wrapped lines and paginated books.
function bookmark() {
  const el = document.querySelector<HTMLElement>('.code-editor > .cm-editor, main > .cm-editor, #page.txt .cm-editor')
  const view = el && EditorView.findFromDOM(el)
  if (view) {
    const pos = capture(view)
    const doc = view.state.doc
    return (final: boolean) => {
      if (view.dom.isConnected && view.state.doc === doc)
        (final ? restore : alignReading)(view, pos)
    }
  }
  const page = document.getElementById('page')
  const main = page?.parentElement
  if (!page || !main) return
  const paged = !!main.dataset.paged
  const start = paged ? main.scrollLeft : main.scrollTop
  const extent = paged ? main.scrollWidth - main.clientWidth : main.scrollHeight - main.clientHeight
  const fraction = extent > 0 ? start / extent : 0
  const rect = main.getBoundingClientRect()
  const x = rect.left + rect.width * (main.dataset.paged === 'spread' ? .25 : .5)
  const y = rect.top + main.clientHeight * focusLine
  const hit = document.elementFromPoint(x, y)?.closest('figure, img, canvas')
  const image = hit && page.contains(hit) ? hit : null
  const previous = pageMarks.get(page)
  let range = document.caretRangeFromPoint(x, y)
  if (paged && previous && previous.mode === main.dataset.paged && page.contains(previous.node)
    && Math.abs(previous.left - start) < 1 && previous.offset <= (previous.node.textContent?.length ?? 0)) {
    range = document.createRange()
    range.setStart(previous.node, previous.offset)
    range.collapse(true)
  } else pageMarks.delete(page)
  const text = range && page.contains(range.startContainer) && range.startContainer.nodeType === Node.TEXT_NODE ? range : null
  const mark = paged ? text ?? image : image ?? text
  const before = mark?.getBoundingClientRect()
  const chapter = main.dataset.chapter
  return () => {
    if (!page.isConnected || main.dataset.chapter !== chapter) return
    const after = mark?.getBoundingClientRect()
    const valid = before?.height && after?.height
    if (paged) {
      const w = main.clientWidth
      if (!w) return
      const index = valid ? Math.floor((main.scrollLeft + after.left - main.getBoundingClientRect().left) / w)
        : Math.round(fraction * (main.scrollWidth - w) / w)
      main.scrollLeft = Math.max(0, index) * w
      if (text && main.dataset.paged) pageMarks.set(page, {
        mode: main.dataset.paged, left: main.scrollLeft, node: text.startContainer, offset: text.startOffset,
      })
    } else if (valid && start > 1 && start < extent - 1) {
      const offset = image ? (y - before.top) * (after.height / before.height - 1) : 0
      main.scrollTop += after.top - before.top + offset
    } else main.scrollTop = fraction * (main.scrollHeight - main.clientHeight)
  }
}

export function agentDock(box: HTMLElement, button: HTMLButtonElement, save: (width: number) => void) {
  const handle = divider('ag-divider', '调整 Codex 侧栏宽度', () => {
    dismissMenus()
    const start = width, pin = bookmark()
    return {
      move(delta) { layout(start - delta); pin?.(false) },
      finish(delta, commit) {
        layout(commit ? start - delta : preferred)
        pin?.(true)
        if (commit && width !== start) save(preferred = width)
      },
    }
  }, key)
  const { grip, cancel } = handle
  box.prepend(grip)
  const body = document.body
  const controller = new AbortController()
  const { signal } = controller
  let preferred: number | undefined
  let width = 0
  function bounds() {
    const max = Math.min(720, Math.floor(innerWidth * .46), Math.max(280, innerWidth - 520))
    return { min: Math.min(max, 280), max }
  }
  function layout(value = preferred ?? Math.min(520, innerWidth * .3)) {
    if (box.hidden) return
    const { min, max } = bounds()
    const next = Math.min(max, Math.max(min, Math.round(value)))
    box.style.top = (button.closest('header')?.getBoundingClientRect().bottom || 44) + 'px'
    if (width !== next) {
      width = next
      body.style.setProperty('--agent-width', width + 'px')
    }
    grip.setAttribute('aria-valuemin', String(min))
    grip.setAttribute('aria-valuemax', String(max))
    grip.setAttribute('aria-valuenow', String(width))
    grip.setAttribute('aria-valuetext', width + ' 像素')
  }
  function key(event: KeyboardEvent) {
    const { min, max } = bounds()
    const step = event.shiftKey ? 48 : 16
    const value = new Map([['ArrowLeft', width + step], ['ArrowRight', width - step], ['Home', min], ['End', max]]).get(event.key)
    if (value === undefined) return
    event.preventDefault()
    event.stopPropagation()
    const pin = bookmark()
    layout(value)
    pin?.(true)
    save(preferred = width)
  }
  window.addEventListener('resize', () => { if (!handle.dragging) layout() }, { signal })
  document.getElementById('focus')?.addEventListener('click', () => {
    if (box.hidden) return
    const pin = bookmark()
    requestAnimationFrame(() => { if (!signal.aborted) { layout(); pin?.(true) } })
  }, { signal, capture: true })
  return {
    show(on: boolean, value: number | undefined, preserve: boolean) {
      if (on === !box.hidden && preferred === value) return
      cancel()
      const pin = preserve && (on || !box.hidden) ? bookmark() : undefined
      preferred = value
      if (!on) dismissMenus()
      button.setAttribute('aria-pressed', String(on))
      box.hidden = !on
      body.classList.toggle('with-agent', on)
      layout()
      pin?.(true)
    },
    destroy() {
      controller.abort()
      handle.destroy()
      body.classList.remove('with-agent')
      body.style.removeProperty('--agent-width')
    },
  }
}
