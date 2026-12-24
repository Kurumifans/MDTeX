import createDOMPurify from 'dompurify'
import { imageDestination, localImagePath } from './markdownImages.ts'

export const markdownPurifier = createDOMPurify(window)
// DOMPurify normally discards drive letters and file: URLs. Give *only* local
// img sources a scheme-free path so they can pass the normal attribute checks.
markdownPurifier.addHook('uponSanitizeAttribute', (element, data) => {
  if (
    element.nodeName !== 'IMG' ||
    data.attrName !== 'src' ||
    !/^(?:file:|[a-z]:)/i.test(data.attrValue)
  )
    return
  const path = localImagePath(data.attrValue)
  if (path) data.attrValue = encodeURIComponent(path).replaceAll('%2F', '/')
})

function resolveImage(src: string, documentPath: string | null) {
  const path = localImagePath(src)
  if (!path || !window.mdtex) return src
  return window.mdtex.resolveAssetUrl(documentPath ?? '', path)
}

export function resolveFigureSource(src: string, documentPath: string | null) {
  return resolveImage(imageDestination(src).path, documentPath)
}

export function resolveImages(content: ParentNode, documentPath: string | null) {
  for (const image of content.querySelectorAll('img[src]')) {
    const src = image.getAttribute('src')!
    // Numbered figures already have a final file URL.
    if (!/^file:/i.test(src)) image.setAttribute('src', resolveImage(src, documentPath))
  }
}

export function setMarkdownHtml(shell: HTMLElement, sanitized: string, documentPath: string | null) {
  if (!sanitized.includes('<img')) {
    shell.innerHTML = sanitized
    return
  }
  const template = document.createElement('template')
  template.innerHTML = sanitized
  resolveImages(template.content, documentPath)
  shell.replaceChildren(template.content)
}
