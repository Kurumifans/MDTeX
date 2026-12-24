import { EditorView } from '@codemirror/view'

// A fractional UTF-16 offset represents progress through a wrapped line or
// replacement block. Negative values pin the actual ends of the viewport.
export const focusLine = 0.3
export const start = -1,
  end = -2
export const unit = (n: number) => Math.max(0, Math.min(0.999999, n))
export function edge(el: HTMLElement) {
  if (el.scrollTop <= 1) return start
  if (el.scrollHeight - el.clientHeight - el.scrollTop <= 1) return end
}
export function place(el: HTMLElement, pos: number, y: number) {
  const top = pos === start ? 0 : pos === end ? el.scrollHeight : y - el.clientHeight * focusLine
  const target = Math.max(0, Math.min(top, el.scrollHeight - el.clientHeight))
  if (Math.abs(el.scrollTop - target) > 0.6) el.scrollTop = target
}
// CodeMirror estimates offscreen heights. Once the block is mounted, use
// its actual rectangle, including any gaps introduced by paper typography.
function measured(view: EditorView, point: number, byPosition: boolean) {
  const root = view.contentDOM
  const nodes = root.childNodes
  let lo = 0,
    hi = nodes.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    const node = nodes[mid]
    const value = byPosition
      ? view.posAtDOM(root, mid)
      : node instanceof HTMLElement
        ? node.getBoundingClientRect().top
        : Infinity
    if (value <= point) lo = mid + 1
    else hi = mid
  }
  const index = lo - 1
  const node = nodes[index]
  if (!(node instanceof HTMLElement) || node.classList.contains('cm-gap')) return
  const box = node.getBoundingClientRect()
  if (box.height < 1) return
  const from = view.posAtDOM(root, index)
  const to = view.posAtDOM(root, index + 1)
  if (byPosition && point > to) return
  const nested = node.classList.contains('embedded') && node.querySelector<HTMLElement>('.cm-editor')
  const child = nested ? EditorView.findFromDOM(nested) : null
  // A folded block may stand for hundreds of lines. Its visible height
  // represents the summary alone, never a point deep in the hidden body.
  const length = node.classList.contains('mdtex-fold-header') ? 1 : child ? Math.min(to, view.state.doc.lineAt(from).to) - from : to - from
  return { from, length: Math.max(1, length), top: box.top, height: box.height, child }
}

export function locate(view: EditorView) {
  const el = view.scrollDOM
  const pin = edge(el)
  if (pin !== undefined) return pin
  const row = el.getBoundingClientRect().top + el.clientHeight * focusLine
  return positionAt(view, row)
}
function positionAt(view: EditorView, row: number): number {
  const actual = measured(view, row, false)
  if (actual?.child && actual.child !== view) {
    const child = actual.child
    return actual.from + actual.length * unit(positionAt(child, row) / Math.max(1, child.state.doc.length))
  }
  if (actual) return actual.from + actual.length * unit((row - actual.top) / actual.height)
  const y = Math.max(0, row - view.documentTop)
  const b = view.lineBlockAtHeight(y)
  return b.from + unit((y - b.top) / Math.max(1, b.height)) * Math.max(1, b.length)
}
function screenY(view: EditorView, pos: number): number {
  const actual = measured(view, pos, true)
  if (actual) {
    const fraction = unit((pos - actual.from) / actual.length)
    if (actual.child && actual.child !== view)
      return screenY(actual.child, fraction * actual.child.state.doc.length)
    return actual.top + actual.height * fraction
  }
  const b = view.lineBlockAt(Math.max(0, Math.min(view.state.doc.length, Math.floor(pos))))
  return view.documentTop + b.top + b.height * unit((pos - b.from) / Math.max(1, b.length))
}
export function reveal(view: EditorView, pos: number) {
  const el = view.scrollDOM
  const y = pos < 0 ? 0 : el.scrollTop + screenY(view, pos) - el.getBoundingClientRect().top
  const before = el.scrollTop
  place(el, pos, y)
  if (before !== el.scrollTop) view.requestMeasure()
}
export function sourceView() {
  const el = document.querySelector<HTMLElement>(
    '.code-editor > .cm-editor, main > .cm-editor:not(.tex-preview)',
  )
  return el && EditorView.findFromDOM(el)
}
type Peer = { read(): number | undefined; write(pos: number): void }
const links = new WeakMap<EditorView, { capture(): number; align(pos: number): void }>()
const moving = new WeakMap<EditorView, { pos: number; stop(): void }>()
export function capture(view: EditorView) {
  return moving.get(view)?.pos ?? links.get(view)?.capture() ?? locate(view)
}
export function alignReading(view: EditorView, pos: number) {
  moving.get(view)?.stop()
  reveal(view, pos)
  links.get(view)?.align(pos)
}
export function restore(view: EditorView, pos: number) {
  moving.get(view)?.stop()
  const ctrl = new AbortController()
  let frame = 0,
    remaining = 8
  const stop = () => {
    ctrl.abort()
    cancelAnimationFrame(frame)
    moving.delete(view)
  }
  const apply = () => {
    if (!view.dom.isConnected) return stop()
    reveal(view, pos)
    links.get(view)?.align(pos)
    if (--remaining > 0) frame = requestAnimationFrame(apply)
    else stop()
  }
  moving.set(view, { pos, stop })
  for (const type of ['pointerdown', 'wheel', 'touchstart', 'keydown', 'beforeinput', 'desk-deactivate'])
    window.addEventListener(type, stop, { signal: ctrl.signal, capture: true, passive: true })
  frame = requestAnimationFrame(apply)
}

// Only the input owner drives alignment. A scroll from a follower (including
// CodeMirror height corrections) cannot elect itself as the new owner.
const heldPreviews = new WeakSet<HTMLElement>()
export function keepPreviewPosition(el: HTMLElement) { heldPreviews.add(el) }

export function linkReading(view: EditorView, right: HTMLElement, peer: Peer, track?: HTMLElement | null) {
  const left = view.scrollDOM
  const ctrl = new AbortController()
  let owner = heldPreviews.delete(right) ? right : left,
    frame = 0,
    retries = 0
  let current = owner === right ? (peer.read() ?? locate(view)) : capture(view)
  let resizing = false,
    pinBottom = false
  function read() {
    return owner === right ? (peer.read() ?? locate(view)) : locate(view)
  }
  let independentUntil=0
  function sync() {
    frame = 0
    if (moving.has(view)||independentUntil>performance.now()) return
    if (resizing || pinBottom || owner !== left) reveal(view, current)
    if (resizing || pinBottom || owner !== right) peer.write(current)
    if (--retries > 0) frame = requestAnimationFrame(sync)
    else resizing = false
  }
  function schedule() {
    retries = 5
    if (!frame) frame = requestAnimationFrame(sync)
  }
  function align(pos: number) {
    owner = left
    current = pos
    pinBottom = pos === end
    peer.write(pos)
  }
  const opts = { signal: ctrl.signal, passive: true, capture: true }
  for (const el of [left, right, track]) {
    if (!el) continue
    for (const type of [
      'wheel',
      'pointerdown',
      'pointermove',
      'touchstart',
      'touchmove',
      'keydown',
      'beforeinput',
    ]) {
      el.addEventListener(
        type,
        (event: Event) => {
          if (type === 'pointermove' && !(event as PointerEvent).buttons) return
          independentUntil=0
          owner = el === right ? right : left
          resizing = pinBottom = false
          cancelAnimationFrame(frame)
          frame = 0
        },
        opts,
      )
    }
    if (el !== track)
      el.addEventListener(
        'scroll',
        () => {
          if (owner !== el || moving.has(view) || resizing) return
          if (pinBottom && !frame && el.scrollTop < el.scrollHeight - el.clientHeight - 2) pinBottom = false
          if (!pinBottom) current = read()
          pinBottom = current === end
          schedule()
        },
        opts,
      )
  }
  const onResize = () => {
    if (!resizing) current = read()
    resizing = true
    schedule()
  }
  left.closest('.tex-split,.workspace-source')?.addEventListener('split-resize', onResize, opts)
  let width = left.clientWidth
  const resize = new ResizeObserver(() => {
    if (width !== left.clientWidth) resizing = true
    width = left.clientWidth
    // Late image and formula layout can move the reading point without a scroll event.
    if (owner === right && !resizing && !pinBottom && !moving.has(view)) current = read()
    schedule()
  })
  resize.observe(left)
  resize.observe(right)
  resize.observe(view.contentDOM)
  const content = right.querySelector('.cm-content')
  if (content) resize.observe(content)
  links.set(view, { capture: read, align })
  schedule()
  return {
    // A tall figure and its short source label need different center points.
    centerIndependently() {
      independentUntil=performance.now()+500
      cancelAnimationFrame(frame)
      frame=0
    },
    refresh() {
      if (!resizing && !pinBottom && !moving.has(view) && width === left.clientWidth) current = read()
      schedule()
    },
    destroy() {
      cancelAnimationFrame(frame)
      resize.disconnect()
      ctrl.abort()
      links.delete(view)
    },
  }
}
