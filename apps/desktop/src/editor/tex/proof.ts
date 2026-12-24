import { getDocument, PDFWorker } from 'pdfjs-dist/legacy/build/pdf.mjs'
import PdfJsWorker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?worker'
import { controlIcon } from '../../lib/controlIcon'
import { EditorView, lineNumbers } from '@codemirror/view'
import { StateEffect } from '@codemirror/state'
import { writing, reading } from './projection'
import type { Children } from './children'
import './proof.css'
export type Build = { version: string; engine: string; bytes: Uint8Array; unresolved: boolean; findings?: import('../../tex/semantics/analyze').Finding[] }
export type Hit = { file: string; line: number; page: number; x: number; y: number }
export function proofPanel(
  view: EditorView,
  children: Children,
  entry: string,
  proof: Build,
  request: (query: object) => Promise<Hit>,
  compile: () => void,
  notice: HTMLElement,
  stale: () => boolean,
  previous?: { page: number; zoom: number; top: number },
) {
  const main = view.dom.parentElement!,
    panel = document.createElement('section')
  panel.id = 'tex-proof'
  const bar = document.createElement('div'),
    area = document.createElement('div'),
    sheet = document.createElement('div'),
    marker = document.createElement('i')
  bar.className = 'proof-bar'
  area.className = 'proof-area'
  sheet.className = 'proof-sheet'
  main.classList.add('proof-open')
  main.append(panel)
  panel.append(bar, area)
  area.append(sheet)
  const port = new PdfJsWorker()
  const worker = PDFWorker.create({ port })
  const task = getDocument({
    worker,
    data: new Uint8Array(proof.bytes),
    isEvalSupported: false,
    useSystemFonts: true,
  })
  let page = previous?.page ?? 1,
    zoom = previous?.zoom ?? 1,
    epoch = 0,
    serial = 0,
    closed = false
  let child: EditorView | undefined,
    filename = entry
  const controller = new AbortController()
  const button = (name: keyof ParametersMap | undefined, label: string, run: () => void) => {
    const b = document.createElement('button')
    b.title = label
    b.setAttribute('aria-label', label)
    if (name) b.append(controlIcon(name))
    else b.textContent = label
    b.onclick = run
    bar.append(b)
    return b
  }
  type ParametersMap = Record<Parameters<typeof controlIcon>[0], true>
  const prev = button('prev', '上一页', () => void render(page - 1))
  const position = document.createElement('span')
  bar.append(position)
  const next = button('next', '下一页', () => void render(page + 1))
  button('minus', '缩小', () => {
    zoom = Math.max(0.5, zoom - 0.25)
    void render(page)
  })
  const fit = button(undefined, '适应宽度', () => {
    zoom = 1
    void render(page)
  })
  button('plus', '放大', () => {
    zoom = Math.min(3, zoom + 0.25)
    void render(page)
  })
  const again = button(undefined, '重新编译', compile)
  again.title = proof.engine + ' · Ctrl+Enter'
  button('close', '返回实时预览', () => dispose())
  const back = document.createElement('button')
  back.className = 'proof-back'
  back.onclick = () => setFile(entry)
  function setFile(file: string) {
    if (file === filename) return
    child?.destroy()
    child = undefined
    back.remove()
    main.classList.remove('proof-child')
    filename = entry
    if (file === entry) return
    const state = children.states.get(file)
    if (!state) throw Error('该子文件尚未载入。')
    child = new EditorView({
      parent: main,
      state: state.update({
        effects: [
          reading.of(children.read),
          writing.of(false),
          StateEffect.appendConfig.of([
            lineNumbers(),
            EditorView.editorAttributes.of({ class: 'source proof-source' }),
          ]),
        ],
      }).state,
    })
    filename = file
    back.textContent = '‹ ' + file
    back.title = '返回 ' + entry
    main.classList.add('proof-child')
    main.append(back)
  }
  function message(e: unknown) {
    if (!closed) notice.textContent = e instanceof Error ? e.message : String(e)
  }
  let point: { page: number; x: number; y: number } | undefined
  async function render(n: number, top = 0) {
    const stamp = ++epoch
    try {
      const doc = await task.promise
      if (closed || stamp !== epoch) return
      page = Math.max(1, Math.min(n, doc.numPages))
      const pdf = await doc.getPage(page)
      if (closed || stamp !== epoch) return
      const base = pdf.getViewport({ scale: 1 }),
        width = Math.max(120, area.clientWidth - 28) * zoom
      const viewport = pdf.getViewport({ scale: Math.min(3200, width * devicePixelRatio) / base.width })
      const canvas = document.createElement('canvas')
      canvas.width = Math.ceil(viewport.width)
      canvas.height = Math.ceil(viewport.height)
      canvas.style.width = width + 'px'
      try {
        await pdf.render({ canvas, viewport }).promise
      } finally {
        pdf.cleanup()
      }
      if (closed || stamp !== epoch) return
      position.textContent = page + ' / ' + doc.numPages
      fit.textContent = Math.round(zoom * 100) + '%'
      prev.disabled = page === 1
      next.disabled = page === doc.numPages
      const drawn = page
      canvas.ondblclick = async (e) => {
        const rect = canvas.getBoundingClientRect()
        const turn = ++serial
        try {
          if (stale()) throw Error('文稿已修改，请保存后重新编译。')
          const hit = await request({
            kind: 'edit',
            version: proof.version,
            page: drawn,
            x: ((e.clientX - rect.left) * base.width) / rect.width,
            y: ((e.clientY - rect.top) * base.height) / rect.height,
          })
          if (closed || turn !== serial || stale()) return
          setFile(hit.file)
          const target = child ?? view
          const line = target.state.doc.line(Math.min(hit.line, target.state.doc.lines))
          target.dispatch({
            selection: { anchor: line.from },
            effects: EditorView.scrollIntoView(line.from, { y: 'center' }),
          })
          target.focus()
          notice.textContent = hit.file + ' · ' + hit.line
        } catch (e) {
          message(e)
        }
      }
      canvas.title = '双击定位源码'
      sheet.replaceChildren(canvas)
      area.scrollTop = top
      if (point?.page === page) {
        marker.style.top = (point.y / base.height) * 100 + '%'
        marker.style.left = (point.x / base.width) * 100 + '%'
        sheet.append(marker)
        marker.scrollIntoView({ block: 'center', inline: 'nearest' })
      }
    } catch (e) {
      message(e)
    }
  }
  main.addEventListener(
    'click',
    async (e) => {
      const source = child ?? view
      if (!(e.target instanceof Element) || !source.contentDOM.contains(e.target) || stale()) return
      const line = source.state.doc.lineAt(source.state.selection.main.head).number
      const turn = ++serial
      try {
        const hit = await request({ kind: 'view', version: proof.version, file: filename, line })
        if (turn !== serial || closed || stale()) return
        point = hit
        await render(hit.page)
        if (!closed) notice.textContent = filename + ' · ' + line
      } catch (e) {
        message(e)
      }
    },
    { signal: controller.signal },
  )
  let timer = 0
  const observer = new ResizeObserver(() => {
    clearTimeout(timer)
    timer = window.setTimeout(() => void render(page, area.scrollTop || previous?.top || 0), 90)
  })
  observer.observe(area)
  const location = () => ({ page, zoom, top: area.scrollTop })
  function dispose() {
    if (closed) return
    closed = true
    epoch++
    controller.abort()
    observer.disconnect()
    clearTimeout(timer)
    setFile(entry)
    panel.remove()
    main.classList.remove('proof-open')
    void task
      .destroy()
      .catch(() => {})
      .finally(() => {
        worker.destroy()
        port.terminate()
      })
    view.requestMeasure()
  }
  return { dispose, location, active: () => !closed }
}
