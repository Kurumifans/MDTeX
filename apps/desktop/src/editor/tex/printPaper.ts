import type { EditorView } from '@codemirror/view'
import { group, type joinPaper } from '../../tex/semantics/paper'
import { Token, disposeDiagram } from './projection'
import { collectPrintAssets } from './media'

// Build the entire joined document, not the CodeMirror viewport. A connected
// off-screen node lets the existing diagram and image renderers finish layout.
export async function texPrintHtml(paper: ReturnType<typeof joinPaper>, view: EditorView) {
  const article = document.createElement('article')
  article.inert = true
  article.className = 'tex-preview tex-print'
  article.style.cssText =
    'position:fixed;top:0;left:-10000px;width:178mm;visibility:hidden;font:15px/1.65 "MDTeX Latin Modern",serif'
  document.body.append(article)
  try {
    await collectPrintAssets(() => {
      let pos = 0,
        captionEnd = -1
      let target = article
      // In TeX a single source newline is a space. Preserve paragraph breaks
      // but don't let hidden environment endings join a caption to the body.
      const text = (value: string) =>
        target.append(value.replace(/\n(?:[ \t]*\n)*/g, (lines) => (lines.length > 1 ? '\n\n' : ' ')))
      for (const item of paper.items) {
        if (item.from < pos) continue
        text(paper.doc.slice(pos, item.from))
        if (item.kind === 'caption') {
          const end = group(paper.doc, item.to - 1)?.end
          if (end) {
            captionEnd = end
            target = document.createElement('div')
            target.className = 'tex-caption'
            article.append(target)
          }
        }
        if (!['meta', 'hidden', 'child'].includes(item.kind)) target.append(new Token(item).toDOM(view, true))
        if (item.to >= captionEnd) target = article
        pos = item.to
      }
      text(paper.doc.slice(pos))
    })
    if (article.querySelector('.cd-grid')) {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    }
    for (const canvas of article.querySelectorAll('canvas')) {
      const image = document.createElement('img')
      image.src = canvas.toDataURL()
      canvas.replaceWith(image)
    }
    for (const node of article.querySelectorAll('[data-pdf-src]')) node.removeAttribute('data-pdf-src')
    return article.innerHTML
  } finally {
    article.querySelectorAll<HTMLElement>('.cd-grid').forEach((el) => disposeDiagram(el.parentElement!))
    article.remove()
  }
}
