import { controlIcon } from '../../lib/controlIcon'
import { motionEnabled } from '../../lib/visualEffects'
import './objectViewer.css'

type Options = { title: string; latex?: string }

export function createObjectViewer() {
  const dialog = document.createElement('dialog')
  dialog.className = 'object-zoom'
  let cleanup: (() => void) | undefined
  let exit: Animation | undefined
  function dismiss() {
    exit?.cancel()
    exit = undefined
    cleanup?.()
    cleanup = undefined
    if (dialog.open) dialog.close()
    dialog.replaceChildren()
    dialog.remove()
  }
  function hide() {
    if (exit) return
    if (!motionEnabled()) return dismiss()
    exit = dialog.animate([{ opacity: 1 }, { opacity: 0, transform: 'scale(.985)' }],
      { duration: 110, easing: 'ease-in', fill: 'forwards' })
    exit.onfinish = dismiss
  }
  dialog.oncancel = e => { e.preventDefault(); hide() }
  dialog.onclick = e => {
    if (e.target !== dialog) return
    const r = dialog.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) hide()
  }
  function show(content: HTMLElement, options: Options, dispose: () => void) {
    dismiss()
    const bar = document.createElement('div')
    bar.className = 'zoom-tools'
    const title = document.createElement('span')
    title.textContent = options.title
    dialog.setAttribute('aria-label', options.title)
    bar.append(title)
    const pane = document.createElement('div')
    pane.className = 'zoom-body'
    const table = content.querySelector('table')
    const copyText = options.latex ? () => options.latex! : table ? () =>
      Array.from(table.rows, row => Array.from(row.cells, cell => cell.innerText.replace(/\s+/g,' ')).join('\t')).join('\n') : null
    function button(icon: Parameters<typeof controlIcon>[0] | null, label: string, action: () => void) {
      const b = document.createElement('button')
      b.type = 'button'
      b.title = label
      b.setAttribute('aria-label', label)
      if (icon) b.append(controlIcon(icon))
      b.onclick = action
      bar.append(b)
      return b
    }
    const preferred = table ? 1.35 : options.latex ? 1.7 : 1
    let scale = 1, fitting = true, timer = 0
    const minus = button('minus', '缩小', () => resize(scale / 1.25))
    const percent = button(null, '恢复 100%', () => resize(1))
    percent.className = 'zoom-percent'
    const plus = button('plus', '放大', () => resize(scale * 1.25))
    const fit = button('fit', '适应窗口', () => resize(1, true))
    const copy = copyText && button('copy', options.latex ? '复制 LaTeX 源码' : '复制表格', async () => {
      if (!copy) return
      try {
        await navigator.clipboard.writeText(copyText())
        copy.replaceChildren(controlIcon('check'))
        copy.title = '已复制'
      } catch {
        copy.textContent = '失败'
        copy.title = '复制失败'
      }
      if (!copy.isConnected) return
      clearTimeout(timer)
      timer = window.setTimeout(() => {
        copy.replaceChildren(controlIcon('copy'))
        copy.title = copy.getAttribute('aria-label')!
      }, 1300)
    })
    button('close', '关闭 (Esc)', hide)
    pane.append(content)
    dialog.replaceChildren(bar, pane)
    document.body.append(dialog)
    pane.tabIndex = -1
    pane.autofocus = true
    dialog.showModal()

    function resize(next: number, auto = false, pointer?: WheelEvent) {
      const old = content.getBoundingClientRect()
      const box = pane.getBoundingClientRect()
      const x = pointer?.clientX ?? box.left + box.width / 2
      const y = pointer?.clientY ?? box.top + box.height / 2
      const u = (x - old.left) / (old.width || 1), v = (y - old.top) / (old.height || 1)
      fitting = auto
      const size = (factor: number) => {
        pane.style.width = Math.max(336, Math.ceil(content.offsetWidth * factor) + 22) + 'px'
        pane.style.height = Math.max(116, Math.ceil(content.offsetHeight * factor) + 22) + 'px'
      }
      if (auto) size(preferred)
      const ratio = Math.min(preferred, (pane.clientWidth - 8) / Math.max(1, content.offsetWidth),
        (pane.clientHeight - 8) / Math.max(1, content.offsetHeight))
      scale = auto ? ratio : Math.max(Math.min(.4, ratio), Math.min(6, next))
      if (!auto) size(scale)
      content.style.zoom = String(scale)
      const now = content.getBoundingClientRect()
      if (auto) pane.scrollTo(0, 0)
      else pane.scrollBy(now.left + u * now.width - x, now.top + v * now.height - y)
      percent.textContent = Math.max(1, Math.round(scale * 100)) + '%'
      minus.disabled = scale <= Math.min(.4, ratio) + .001
      plus.disabled = scale >= 6
      fit.setAttribute('aria-pressed', String(auto))
    }
    function layout() {
      resize(scale, fitting)
    }
    layout()
    const observer = new ResizeObserver(() => { if (fitting) layout() })
    observer.observe(content)
    window.addEventListener('resize', layout)
    cleanup = () => {
      clearTimeout(timer)
      observer.disconnect()
      window.removeEventListener('resize', layout)
      dialog.onkeydown = null
      dispose()
    }
    dialog.onkeydown = e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && copy && !window.getSelection()?.toString()) {
        e.preventDefault()
        copy.click()
      }
    }
    pane.onwheel = e => {
      if (table && !e.ctrlKey || !e.deltaY) return
      e.preventDefault()
      resize(scale * (e.deltaY < 0 ? 1.12 : 1 / 1.12), false, e)
    }
    pane.ondblclick = () => resize(1, !fitting)
    pane.onpointerdown = e => {
      if (e.button || (table && !e.altKey)) return
      if (e.target === pane && (e.offsetX >= pane.clientWidth || e.offsetY >= pane.clientHeight)) return
      if (pane.scrollWidth <= pane.clientWidth && pane.scrollHeight <= pane.clientHeight) return
      pane.setPointerCapture(e.pointerId)
      pane.classList.add('panning')
      const x = pane.scrollLeft + e.clientX, y = pane.scrollTop + e.clientY
      pane.onpointermove = move => pane.scrollTo(x - move.clientX, y - move.clientY)
      pane.onlostpointercapture = () => { pane.onpointermove = null; pane.classList.remove('panning') }
      e.preventDefault()
    }
    if (motionEnabled()) dialog.animate([{ opacity: 0, transform: 'scale(.975)' }, { opacity: 1, transform: 'none' }],
      { duration: 165, easing: 'cubic-bezier(.2,.8,.2,1)' })
  }
  return { dialog, show, dismiss }
}
