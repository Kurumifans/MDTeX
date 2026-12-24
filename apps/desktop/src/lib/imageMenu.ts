import type { CodeEditorHandle } from '../components/CodeEditor'
import { markdownEngine } from './markdownEngine'
import { resolveFigureSource } from './markdownImageDom'
import { pictures, rewrite, type Picture } from './imageSource'
import { viewPicture } from './imageViewer'
import { imageMenu, dismissMenus, type Item } from './menus'
import { requestTextInput } from './textInputDialog'
import { isolateHistory } from '@codemirror/commands'

function key(src: string) {
  try {
    const url = new URL(src, location.href)
    if (url.protocol === 'file:') return decodeURIComponent(url.pathname).toLowerCase()
    return url.href
  } catch {
    return src
  }
}

export function installPictures(
  id: string,
  path: string | null,
  base: string | null,
  locked: boolean,
  editor: CodeEditorHandle,
  report: (message: string) => void,
) {
  let timer = 0,
    alive = true
  function stop() {
    window.clearTimeout(timer)
    if (document.getElementById('image-menu')) dismissMenus()
    document.querySelector<HTMLDialogElement>('dialog.picture-viewer')?.close()
  }
  function onEvent(e: MouseEvent) {
    const image = e.target
    if (!(image instanceof HTMLImageElement) || !image.getAttribute('src')) return
    const scope = image.closest<HTMLElement>('.mdtex-editor-widget,.preview-document')
    if (!scope || !window.mdtex) return
    if (e.type !== 'contextmenu' && e.button !== 0) return
    e.preventDefault()
    e.stopImmediatePropagation()
    window.clearTimeout(timer)
    if (e.type === 'mousedown') return
    const loaded = !!image.naturalWidth
    if (e.type === 'dblclick') {
      if (loaded) viewPicture(image)
      return
    }
    const view = editor.imageView()
    if (!view) return
    const doc = view.state.doc
    const src = image.src
    const single = scope.classList.contains('mdtex-editor-widget')
    const online = /^https?:/i.test(src)
    const local = src.startsWith('file:')
    const valid = () =>
      alive && view.dom.isConnected && doc === view.state.doc && !view.state.readOnly && !locked
    function locate() {
      const start = single ? view!.posAtDOM(scope!) : 0
      const end = single ? start + Number(scope!.dataset.imageSpan) : doc.length
      const wanted = key(src)
      const all = pictures(markdownEngine(), doc.toString()).filter(
        (p) => key(resolveFigureSource(p.src, base)) === wanted,
      )
      const matches = all.filter((p) => p.from >= start && p.to <= end)
      const visible = Array.from(scope!.querySelectorAll('img')).filter((i) => key(i.src) === wanted)
      return {
        all,
        p:
          matches.length === visible.length ? matches[visible.indexOf(image as HTMLImageElement)] : undefined,
      }
    }
    if (e.type === 'click') {
      if (single && valid())
        timer = window.setTimeout(() => {
          if (!valid() || !image.isConnected) return
          const { p } = locate()
          if (p) editor.selectSourceRange(p.from, p.to)
        }, 380)
      return
    }
    const { all, p } = locate()
    const run = (fn: () => unknown) => () => {
      void Promise.resolve()
        .then(fn)
        .catch((err) => {
          if (alive)
            report(String(err.message || err).replace(/^Error invoking remote method .*?Error: /, ''))
        })
    }
    const rect = image.getBoundingClientRect()
    const x = Math.floor((Math.max(rect.left, 0) + Math.min(innerWidth, rect.right)) / 2)
    const y = Math.floor((Math.max(rect.top, 0) + Math.min(innerHeight, rect.bottom)) / 2)
    const api = (action: string) => window.mdtex!.imageAction(id, path, { action, src, x, y })
    const groups: Item[][] = [
      [
        ['viewImage', '查看原图', '双击', loaded ? () => viewPicture(image) : null],
        ...(online
          ? [['external', '在浏览器中打开', '', run(() => api('open'))] as Item]
          : local
            ? [['revealTab', '在文件资源管理器中显示', '', run(() => api('open'))] as Item]
            : []),
      ],
      [
        ['copyPath', '复制图片', '', loaded && (online || local) ? run(() => api('copy')) : null],
        ...(online || local
          ? [
              ['linkImage', online ? '复制图片网址' : '复制图片路径', '', run(() => api('path'))] as Item,
              ['saveAs', '图片另存为…', '', run(() => api('save'))] as Item,
            ]
          : []),
      ],
    ]
    const children: Record<string, Item[]> = {}
    if (p && valid()) {
      const apply = (entries: Picture[], make: (entry: Picture) => string) => {
        if (!valid()) throw Error('文稿已变化，请重新选择图片。')
        view.dispatch({
          changes: entries.map((entry) => ({ from: entry.from, to: entry.to, insert: make(entry) })),
          annotations: isolateHistory.of('full'),
          userEvent: 'input.image',
        })
      }
      const change = (action: string) =>
        run(async () => {
          const ref = action === 'replace' ? await window.mdtex!.chooseImage(path) : await api(action)
          if (ref) apply(action === 'move' ? all : [p], (entry) => rewrite(entry, { src: ref }))
        })
      const resize = (width: string) => apply([p], (entry) => rewrite(entry, { width }))
      const manage: Item[] = []
      if (online) manage.push(['download', '下载并转为本地图片', '', change('download')])
      manage.push(['convert', '替换图片…', '', change('replace')])
      if (local && path) manage.push(['move', '重命名 / 移动图片…', '', change('move')])
      groups.push(manage)

      children.resize = ['25%', '50%', '75%', '100%'].map((width) => [
        'resize',
        width,
        '',
        run(() => resize(width)),
        p.width === width,
      ])
      children.resize.push(
        [
          'tools',
          '自定义宽度…',
          '',
          run(async () => {
            const raw = await requestTextInput(
              '图片宽度（1–8192 px 或 1–100%）',
              p.width || String(image.naturalWidth || 640),
            )
            if (raw === null) return
            const width = raw.trim().toLowerCase().replace(/\s+/g, '')
            if (!/^[1-9]\d{0,3}(px|%)?$/.test(width) || parseInt(width) > (width.endsWith('%') ? 100 : 8192))
              throw Error('请输入有效的图片宽度。')
            resize(/^\d+$/.test(width) ? width + 'px' : width)
          }),
        ],
        ['back', '恢复默认', '', run(() => resize('')), !p.width],
      )
      children.syntax = [
        [
          'markdown',
          'Markdown',
          '',
          p.html ? run(() => apply([p], (a) => rewrite(a, { html: false }))) : null,
          !p.html,
        ],
        [
          'syntax',
          'HTML',
          '',
          p.html || p.figure ? null : run(() => apply([p], (a) => rewrite(a, { html: true }))),
          !!p.html,
        ],
      ]
      if (local && path)
        children.syntax.push(
          ['revealTab', '相对路径', '', change('relative')],
          ['external', '绝对路径', '', change('absolute')],
        )
      groups.push(
        [
          ['resize', '缩放图片', '', () => {}],
          ['syntax', '转换图片语法', '', () => {}],
        ],
        [['remove', '删除图片引用', '', run(() => apply([p], () => ''))]],
      )
    }
    imageMenu(e.clientX, e.clientY, groups, children)
  }
  const events = ['mousedown', 'click', 'dblclick', 'contextmenu'] as const
  for (const name of events) window.addEventListener(name, onEvent, true)
  window.addEventListener('desk-deactivate', stop)
  return () => {
    alive = false
    stop()
    for (const name of events) window.removeEventListener(name, onEvent, true)
    window.removeEventListener('desk-deactivate', stop)
  }
}
