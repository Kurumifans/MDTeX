// Keep selection inside a single editable run group. Word fields, links and
// drawings between groups must not be rewritten by a formatting command.
export function setupWordTools(page: HTMLElement, bar: HTMLElement) {
  const buttons = Array.from(bar.querySelectorAll<HTMLButtonElement>('[data-command]'))
  function hide() {
    bar.hidden = true
  }
  function selection() {
    const selected = window.getSelection()
    const field = document.activeElement
    if (!selected?.rangeCount || selected.isCollapsed ||
        !field?.matches('.word-text[contenteditable=true]') || !page.contains(field) ||
        !field.contains(selected.anchorNode) || !field.contains(selected.focusNode)) return
    return selected.getRangeAt(0)
  }
  function show() {
    const range = selection()
    if (!range || document.body.classList.contains('focus')) return hide()
    const rect = range.getBoundingClientRect()
    const viewport = page.parentElement!.getBoundingClientRect()
    if (rect.bottom < viewport.top || rect.top > viewport.bottom) return hide()
    bar.hidden = false
    // Use the nearest empty page margin when there is enough space.
    const area = document.activeElement!.closest('p')!.getBoundingClientRect()
    const left = area.left - bar.offsetWidth - 12
    const right = area.right + 12
    const nearLeft = left >= viewport.left + 8 && rect.left - area.left < 96
    const nearRight = right + bar.offsetWidth < viewport.right - 8 && area.right - rect.right < 96
    const centered = rect.left + (rect.width - bar.offsetWidth) / 2
    const above = rect.top - bar.offsetHeight - 8
    const x = nearLeft ? left : nearRight ? right : centered
    const y = nearLeft || nearRight
      ? rect.top + (rect.height - bar.offsetHeight) / 2
      : above >= viewport.top ? above : rect.bottom + 8
    bar.style.left = Math.max(viewport.left + 8, Math.min(viewport.right - bar.offsetWidth - 8, x)) + 'px'
    bar.style.top = Math.max(viewport.top, Math.min(y, viewport.bottom - bar.offsetHeight)) + 'px'
    for (const button of buttons)
      button.setAttribute('aria-pressed', String(document.queryCommandState(button.dataset.command!)))
  }
  for (const button of buttons) {
    button.onmousedown = e => e.preventDefault()
    button.onclick = () => {
      if (selection()) document.execCommand(button.dataset.command!)
      show()
    }
  }
  document.addEventListener('selectionchange', show)
  document.addEventListener('focusin', hide)
  document.addEventListener('scroll', hide, true)
  document.addEventListener('keydown', e => { if (e.key === 'Escape') hide() })
  window.addEventListener('resize', hide)
  window.addEventListener('mdtex-dismiss', hide)
  window.addEventListener('blur', hide)
}
