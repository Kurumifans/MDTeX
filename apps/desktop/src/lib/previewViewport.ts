import { cloneMathFragment } from './renderMarkdown'

// Preserve the paragraph, source anchors, figure links and scroll geometry.
// Only the expensive KaTeX descendants leave the live tree.
const rendered = new WeakMap<HTMLElement, string>()
export function watchFormulas(root: HTMLElement, formulas: string[]) {
  const slots = Array.from(root.querySelectorAll<HTMLElement>('.mdtex-formula-slot[data-math-index]'))
  const scroll = root.closest('.preview-scroll')
  const controller = new AbortController()
  const options = { signal: controller.signal }
  function mount(slot: HTMLElement) {
    const html = formulas[Number(slot.dataset.mathIndex)]
    if (!html || rendered.get(slot) === html) return
    slot.style.removeProperty('width')
    slot.style.removeProperty('height')
    slot.replaceChildren(cloneMathFragment(html))
    rendered.set(slot, html)
  }
  function park(slot: HTMLElement, rect: DOMRectReadOnly) {
    if (!rendered.has(slot) || !rect.height || !rect.width) return
    const selection = window.getSelection()
    if (selection && !selection.isCollapsed && selection.containsNode(slot, true)) return
    slot.style.width = rect.width + 'px'
    slot.style.height = rect.height + 'px'
    slot.replaceChildren()
    rendered.delete(slot)
  }
  if (!window.IntersectionObserver) { slots.forEach(mount); return }
  let stopped = false
  const observer = new IntersectionObserver(entries => {
    if (stopped || document.hidden) return
    for (const entry of entries) {
      const slot = entry.target as HTMLElement
      if (entry.isIntersecting) mount(slot)
      else park(slot, entry.boundingClientRect)
    }
  }, { root: scroll, rootMargin: '650px 0px' })
  // A first frame must not depend on an observer delivery. Chromium can
  // delay it for a covered window or a recently reactivated document.
  function observe() {
    observer.disconnect()
    for (const slot of slots) observer.observe(slot)
  }
  // A child WebContents can have keyboard focus while Chromium still reports
  // "hidden". In that state scroll events and intersections can stop entirely.
  // Only measure again if the active pane actually moved.
  let timer: number | undefined
  let previous = ''
  function checkPosition() {
    if (!scroll || !document.hidden || !document.hasFocus()) return
    const key = [scroll.scrollTop,scroll.clientWidth,scroll.clientHeight].join('/')
    if (previous === key) return
    previous = key
    const box = scroll.getBoundingClientRect()
    const rects = slots.map(slot => slot.getBoundingClientRect())
    slots.forEach((slot,i) => {
      const rect = rects[i]
      if (rect.bottom >= box.top - 600 && rect.top <= box.bottom + 600) mount(slot)
      else park(slot, rect)
    })
  }
  function visibility() {
    clearInterval(timer)
    previous = ''
    if (!document.hidden) observe()
    else if (document.hasFocus()) {
      checkPosition()
      timer = window.setInterval(checkPosition, 150)
    }
  }
  slots.slice(0, 12).forEach(mount)
  document.addEventListener('visibilitychange', visibility, options)
  window.addEventListener('focus', visibility, options)
  window.addEventListener('blur', () => clearInterval(timer), options)
  visibility()
  // Materialize selected math before copying a range spanning several screens.
  root.addEventListener('copy', () => {
    const selection = window.getSelection()
    if (!selection || selection.isCollapsed) return
    for (const slot of slots) if (selection.containsNode(slot, true)) mount(slot)
  }, options)
  return () => {
    stopped = true
    clearInterval(timer)
    observer.disconnect()
    controller.abort()
  }
}
