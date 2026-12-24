type Gesture = {
  move(delta: number): void
  finish(delta: number, commit: boolean): void
}

// Both panes own their sizing policy. Only the interaction lifecycle lives here.
export function divider(name: string, label: string, begin: () => Gesture, key: (e: KeyboardEvent) => void) {
  const grip = document.createElement('div')
  grip.className = 'pane-divider ' + name
  grip.tabIndex = 0
  grip.setAttribute('role', 'separator')
  grip.setAttribute('aria-label', label)
  grip.setAttribute('aria-orientation', 'vertical')
  const controller = new AbortController()
  const { signal } = controller
  let drag: { id: number; start: number; delta: number; action: Gesture } | undefined
  let frame = 0
  function finish(commit: boolean) {
    if (!drag) return
    cancelAnimationFrame(frame)
    frame = 0
    const { id, delta, action } = drag
    drag = undefined
    if (grip.hasPointerCapture(id)) grip.releasePointerCapture(id)
    grip.classList.remove('dragging')
    document.body.classList.remove('resizing-pane')
    action.finish(delta, commit)
  }
  const cancel = () => finish(false)
  grip.onpointerdown = e => {
    if (drag || !e.isPrimary || e.button !== 0) return
    e.preventDefault()
    grip.setPointerCapture(e.pointerId)
    drag = { id: e.pointerId, start: e.clientX, delta: 0, action: begin() }
    grip.classList.add('dragging')
    document.body.classList.add('resizing-pane')
  }
  grip.onpointermove = e => {
    if (drag?.id !== e.pointerId) return
    drag.delta = e.clientX - drag.start
    if (!frame) frame = requestAnimationFrame(() => {
      frame = 0
      drag?.action.move(drag.delta)
    })
  }
  grip.onpointerup = e => {
    if (drag?.id !== e.pointerId) return
    drag.delta = e.clientX - drag.start
    finish(true)
  }
  grip.onpointercancel = grip.onlostpointercapture = e => { if (drag?.id === e.pointerId) cancel() }
  grip.onkeydown = e => { if (!drag) key(e) }
  for (const type of ['blur', 'desk-deactivate']) window.addEventListener(type, cancel, { signal })
  window.addEventListener('keydown', e => {
    if (drag && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel() }
  }, { capture: true, signal })
  return { grip, cancel, get dragging() { return !!drag }, destroy() {
    controller.abort()
    cancel()
    grip.remove()
  } }
}
