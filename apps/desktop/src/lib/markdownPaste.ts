import { EditorView } from '@codemirror/view'
import { localEdit } from './localEditing'

type Options = {
  documentId?: string
  pastePath: string | null
  onPasteFailure?: (message: string) => void
  documentFormat: string
}
type Target = { from: number; to: number; cancelled: boolean }

// A browser selection may contain text and images. Keep normal text paste
// intact; only treat the standalone image case as an attachment.
function standalone(data: DataTransfer) {
  const file = Array.from(data.files).find((f) => /^image\/(png|jpeg|gif|webp|bmp|avif)$/i.test(f.type))
  if (file) return file
  const html = data.getData('text/html')
  if (!html || html.length > 1024 * 1024 || !/<img\b/i.test(html)) return
  const template = document.createElement('template')
  template.innerHTML = html
  const pics = template.content.querySelectorAll('img')
  if (pics.length !== 1 || template.content.textContent?.trim()) return
  const src = pics[0].getAttribute('src')
  if (!src || !/^https?:\/\//i.test(src)) return
  try {
    const url = new URL(src)
    if (!url.username && !url.password) return url.href
  } catch {
    /* Leave unrecognised markup to normal paste handling. */
  }
}

export function markdownPaste(options: () => Options) {
  const pending = new Set<Target>()
  let plain = false
  let queue = Promise.resolve()
  return [
    EditorView.updateListener.of((update) => {
      if (!update.docChanged) return
      for (const t of pending) {
        if (t.from !== t.to && update.changes.touchesRange(t.from, t.to)) t.cancelled = true
        t.from = update.changes.mapPos(t.from, 1)
        t.to = update.changes.mapPos(t.to, 1)
      }
    }),
    EditorView.domEventHandlers({
      keydown(event) {
        plain = event.shiftKey && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'v'
      },
      keyup() {
        plain = false
      },
      blur() {
        plain = false
      },
      paste(event, view) {
        const { documentId, pastePath, documentFormat, onPasteFailure } = options()
        const api = window.mdtex
        if (
          !documentId ||
          documentFormat !== 'markdown' ||
          !api?.pasteImage ||
          plain ||
          view.state.readOnly ||
          !event.clipboardData ||
          view.composing
        )
          return false
        const image = standalone(event.clipboardData)
        if (!image) return false
        event.preventDefault()
        const { from, to } = view.state.selection.main
        const target = { from, to, cancelled: false }
        pending.add(target)
        const valid = () =>
          !target.cancelled &&
          view.dom.isConnected &&
          !view.state.readOnly &&
          options().pastePath === pastePath
        queue = queue
          .then(async () => {
            if (!valid()) return
            if (typeof image !== 'string' && image.size > 32 * 1024 * 1024)
              throw Error('单张图片请控制在 32 MiB 以内。')
            const path =
              typeof image === 'string'
                ? image
                : await api.pasteImage(documentId, pastePath, new Uint8Array(await image.arrayBuffer()))
            if (!valid()) return
            pending.delete(target)
            const insert = '![](<' + path + '>)'
            const selection = view.state.selection.main
            const here = selection.from === target.from && selection.to === target.to
            view.dispatch({
              changes: { from: target.from, to: target.to, insert },
              selection: here ? { anchor: target.from + insert.length } : undefined,
              userEvent: 'input.paste',
              scrollIntoView: here,
              effects: localEdit.of(false),
            })
          })
          .catch((error: unknown) => {
            if (valid())
              onPasteFailure?.(
                '粘贴图片失败。' + (error instanceof Error ? error.message : '请检查文稿目录的写入权限。'),
              )
          })
          .finally(() => pending.delete(target))
        return true
      },
    }),
  ]
}
