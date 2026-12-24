import { controlIcon } from './controlIcon'
import { dismissMenus } from './menus'
import './imageViewer.css'

export function viewPicture(original: HTMLImageElement) {
  dismissMenus()
  const dialog = document.createElement('dialog')
  dialog.className = 'picture-viewer'
  dialog.setAttribute('aria-label', '查看原图')
  const image = new Image()
  image.alt = original.alt
  image.draggable = false
  const bar = document.createElement('div')
  const button = (label: string, fn: () => void, icon?: 'minus' | 'plus' | 'close') => {
    const b = document.createElement('button')
    b.type = 'button'
    b.title = label
    b.setAttribute('aria-label', label)
    if (icon) b.append(controlIcon(icon))
    b.onclick = fn
    bar.append(b)
    return b
  }
  let zoom = 1,
    x = 0,
    y = 0
  function draw() {
    const limitX = Math.max(0, (image.naturalWidth * zoom - innerWidth) / 2 + 18)
    const limitY = Math.max(0, (image.naturalHeight * zoom - innerHeight) / 2 + 70)
    x = Math.max(-limitX, Math.min(limitX, x))
    y = Math.max(-limitY, Math.min(limitY, y))
    image.style.transform = 'translate(-50%,-50%) translate(' + x + 'px,' + y + 'px) scale(' + zoom + ')'
    reset.textContent = Math.round(zoom * 100) + '%'
  }
  function scale(factor: number, dx = 0, dy = 0) {
    const next = Math.min(12, Math.max(Math.min(fit(), 0.1), zoom * factor))
    x = dx + ((x - dx) * next) / zoom
    y = dy + ((y - dy) * next) / zoom
    zoom = next
    draw()
  }
  function fit() {
    return Math.min(
      1,
      (innerWidth - 36) / (image.naturalWidth || 1),
      (innerHeight - 148) / (image.naturalHeight || 1),
    )
  }
  function center() {
    zoom = fit()
    x = y = 0
    draw()
  }
  button('缩小', () => scale(0.8), 'minus')
  const reset = button('原始尺寸 / 适应窗口', () => {
    if (zoom === 1) center()
    else scale(1 / zoom)
  })
  button('放大', () => scale(1.25), 'plus')
  button('关闭 (Esc)', () => dialog.close(), 'close')
  dialog.append(image, bar)
  document.body.append(dialog)
  dialog.onwheel = (e) => {
    e.preventDefault()
    scale(e.deltaY > 0 ? 0.85 : 1 / 0.85, e.clientX - innerWidth / 2, e.clientY - innerHeight / 2)
  }
  image.onpointerdown = (e) => {
    image.setPointerCapture(e.pointerId)
  }
  image.onpointermove = (e) => {
    if (image.hasPointerCapture(e.pointerId)) {
      x += e.movementX
      y += e.movementY
      draw()
    }
  }
  dialog.onclick = (e) => {
    if (e.target === dialog) dialog.close()
  }
  const exit = () => dialog.close()
  dialog.onclose = () => {
    window.removeEventListener('resize', center)
    window.removeEventListener('desk-deactivate', exit)
    dialog.remove()
  }
  window.addEventListener('resize', center)
  window.addEventListener('desk-deactivate', exit)
  dialog.onkeydown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      dialog.close()
    }
    e.stopPropagation()
  }
  image.onload = center
  image.src = original.currentSrc || original.src
  dialog.showModal()
  center()
}
