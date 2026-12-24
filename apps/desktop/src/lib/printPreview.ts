import {primary} from './commands'
import { controlIcon } from './controlIcon'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { ensurePdfWorker } from './pdfFigurePreview'
import './printPreview.css'

// A single canvas keeps the cost of preview independent of the number of pages.
export async function openPrintPreview(
  bytes: Uint8Array,
  payload: MdtexPdfPrintPayload,
  run: NonNullable<Window['mdtex']>['printPdf'] = window.mdtex!.printPdf,
) {
  ensurePdfWorker()
  const loading = getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, useSystemFonts: true })
  const en = payload.en
  const dialog = document.createElement('dialog')
  dialog.id = 'md-print'
  dialog.setAttribute('aria-label', en ? 'Print and export' : '打印与导出')
  const bar = document.createElement('nav')
  const body = document.createElement('div')
  body.tabIndex = 0
  const pageNo = document.createElement('output')
  const canvas = document.createElement('canvas')
  const message = document.createElement('span')
  message.setAttribute('role', 'status')
  body.append(canvas)
  dialog.append(bar, body)
  let page = 1,
    zoom = 1,
    printing = false,
    revision = 0
  let stop: (() => void) | undefined
  const button = (text: string, title: string, action: () => void) => {
    const button = document.createElement('button')
    button.title = title
    button.setAttribute('aria-label', title)
    button.textContent = text
    button.onclick = action
    bar.append(button)
    return button
  }
  let clearMessage: ReturnType<typeof setTimeout> | undefined
  const close = () => dialog.close()
  button(en ? 'Back' : '返回', en ? 'Back (Esc)' : '返回 (Esc)', close)
  const iconButton = (icon: 'prev' | 'next' | 'minus' | 'plus', title: string, action: () => void) => {
    const el = button('', title, action)
    el.append(controlIcon(icon))
    return el
  }
  const prev = iconButton('prev', en ? 'Previous page' : '上一页', () => draw(page - 1))
  bar.append(pageNo)
  const next = iconButton('next', en ? 'Next page' : '下一页', () => draw(page + 1))
  const minus = iconButton('minus', en ? 'Zoom out' : '缩小', () => draw(page, zoom - 0.25))
  const reset = button('100%', en ? 'Fit page' : '适应页面', () => draw(page, 1))
  const plus = iconButton('plus', en ? 'Zoom in' : '放大', () => draw(page, zoom + 0.25))
  const save = button(
    en ? 'Export PDF' : '导出 PDF',
    en ? 'Export PDF (Ctrl+Shift+P)' : '导出 PDF (Ctrl+Shift+P)',
    () => void output(true),
  )
  const print = button(
    en ? 'Print…' : '打印…',
    en ? 'Print (Ctrl+P)' : '打印 (Ctrl+P)',
    () => void output(false),
  )
  minus.className = 'zoom-out'
  reset.className = 'zoom-reset'
  save.className = 'pdf-save'
  print.className = 'pdf-print'
  const actions = document.createElement('div')
  actions.append(save, print)
  bar.append(actions)
  async function output(exporting: boolean) {
    if (printing) return
    save.disabled = print.disabled = printing = true
    clearTimeout(clearMessage)
    message.textContent = ''
    try {
      // PDF.js owns a copy. Send the original snapshot, even after zoom or page changes.
      const result = await run(
        exporting ? { ...payload, mode: 'save', html: '', pdf: bytes } : { ...payload, mode: 'printer' },
      )
      if (!result.ok) message.textContent = result.message
      else if (exporting) {
        message.textContent = en ? 'PDF exported' : '已导出 PDF'
        clearMessage = setTimeout(() => {
          if (!printing) message.textContent = ''
        }, 2200)
      }
    } catch (error) {
      message.textContent = String(error)
    } finally {
      save.disabled = printing = print.disabled = false
    }
  }
  dialog.append(message)
  async function draw(number: number, scale = zoom) {
    const ticket = ++revision
    stop?.()
    try {
      const doc = await loading.promise
      if (ticket !== revision) return
      page = Math.min(doc.numPages, Math.max(1, number))
      zoom = Math.min(3, Math.max(0.5, scale))
      prev.disabled = page === 1
      next.disabled = page === doc.numPages
      minus.disabled = zoom === 0.5
      plus.disabled = zoom === 3
      reset.textContent = Math.round(zoom * 100) + '%'
      pageNo.textContent = page + ' / ' + doc.numPages
      const pdfPage = await doc.getPage(page)
      if (ticket !== revision) return
      const base = pdfPage.getViewport({ scale: 1 })
      const width =
        Math.max(
          160,
          Math.min(body.clientWidth - 48, ((body.clientHeight - 42) * base.width) / base.height),
        ) * zoom
      const viewport = pdfPage.getViewport({
        scale: Math.min(2560, width * Math.min(2, Math.max(1.5, devicePixelRatio))) / base.width,
      })
      canvas.width = Math.ceil(viewport.width)
      canvas.height = Math.ceil(viewport.height)
      canvas.style.width = width + 'px'
      const task = pdfPage.render({ canvas, viewport })
      stop = () => task.cancel()
      try {
        await task.promise
        if (ticket === revision) body.scrollTo(0, 0)
      } finally {
        pdfPage.cleanup()
      }
    } catch (error) {
      if (ticket === revision) message.textContent = String(error)
    }
  }

  body.onwheel = (e) => {
    if (e.ctrlKey || body.scrollHeight > body.clientHeight || !e.deltaY) return
    e.preventDefault()
    if (Math.abs(e.deltaY) < 2 || e.timeStamp - lastFlip < 260) return
    lastFlip = e.timeStamp
    if (e.deltaY > 0) next.click()
    else prev.click()
  }
  let lastFlip = -Infinity
  const resize = new ResizeObserver(() => void draw(page))
  dialog.onkeydown = (e) => {
    if (primary(e) && !e.altKey && e.key.toLowerCase() === 'p') {
      if (!e.repeat) (e.shiftKey ? save : print).click()
    } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') prev.click()
    else if (e.key === 'ArrowRight' || e.key === 'PageDown') next.click()
    else return
    e.preventDefault()
  }
  dialog.onclose = () => {
    clearTimeout(clearMessage)
    revision++
    stop?.()
    resize.disconnect()
    window.removeEventListener('desk-deactivate', close)
    dialog.remove()
    void loading.destroy()
  }
  window.addEventListener('desk-deactivate', close)
  document.body.append(dialog)
  dialog.showModal()
  body.focus()
  resize.observe(body)
}
