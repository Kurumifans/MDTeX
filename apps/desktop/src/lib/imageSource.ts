import type MarkdownIt from 'markdown-it'
import { readImageDestination } from './markdownImages.ts'

export type Picture = {
  from: number
  to: number
  src: string
  alt: string
  title: string
  width: string
  html?: HTMLImageElement
  figure?: string
  original: string
}
const attr = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

// Only walk Markdown blocks with visible content. Never rewrite examples in
// fenced/indented code, inline literals, or commented-out source.
export function pictures(md: MarkdownIt, source: string) {
  const result: Picture[] = []
  const env: { references?: Record<string, { href: string; title: string }> } = {}
  const tokens: ReturnType<MarkdownIt['parse']> = []
  md.block.parse(source, md, env, tokens)
  const lines = [0]
  for (const newline of source.matchAll(/\n/g)) lines.push(newline.index + 1)
  const scanner = /<!--[\s\S]*?(?:-->|$)|\\[\\!<]|(\x60+)(?!\x60)|<img\b(?:[^>"']|"[^"]*"|'[^']*')*>|!\[/gi
  let until = 0
  for (const token of tokens) {
    if (!token.map || !['inline', 'html_block', 'tr_open'].includes(token.type)) continue
    const base = Math.max(until, lines[token.map[0]])
    until = lines[token.map[1]] ?? source.length
    const text = source.slice(base, until)
    if (!text.includes('![') && !/<img/i.test(text)) continue
    scanner.lastIndex = 0
    let hit
    while ((hit = scanner.exec(text))) {
      const from = base + hit.index
      if (hit[1]) {
        const close = new RegExp('(?<!\\x60)' + hit[1] + '(?!\\x60)', 'g')
        close.lastIndex = scanner.lastIndex
        if (close.exec(text)) scanner.lastIndex = close.lastIndex
        continue
      }
      if (/^<img/i.test(hit[0])) {
        const inert = document.createElement('template')
        inert.innerHTML = hit[0]
        const html = inert.content.querySelector('img')
        const src = html?.getAttribute('src')
        if (!html || !src) continue
        const width = html.getAttribute('width') || html.style.width
        result.push({
          from,
          to: base + scanner.lastIndex,
          src,
          html,
          original: hit[0],
          alt: html.alt,
          title: html.title,
          width: /^\d+$/.test(width) ? width + 'px' : width,
        })
        continue
      }
      if (hit[0] !== '![' || token.type === 'html_block') continue
      let end = scanner.lastIndex,
        depth = 1
      for (; end < text.length && depth; end++) {
        if (text[end] === '\\') end++
        else if (text[end] === '[') depth++
        else if (text[end] === ']') depth--
      }
      if (depth) continue
      const alt = text.slice(scanner.lastIndex, end - 1)
      const dest = text[end] === '(' ? readImageDestination(text, end + 1) : null
      const label = dest ? null : /^\[([^\]]*)\]/.exec(text.slice(end))
      const ref = dest ? null : env.references?.[md.utils.normalizeReference(label?.[1] || alt)]
      if (!dest && !ref) continue
      end = dest?.end ?? end + (label?.[0].length ?? 0)
      const tail = /^([ \t]*\{#fig:[^}\n]*\}|\{width=\d+(?:%|px)\})/i.exec(text.slice(end))?.[0] ?? ''
      end += tail.length
      scanner.lastIndex = end
      result.push({
        from,
        to: base + end,
        alt,
        src: dest ? md.utils.unescapeAll(dest.path) : ref!.href,
        title: dest ? md.utils.unescapeAll(dest.title) : ref!.title,
        width: /\bwidth=([^\s}]+)/i.exec(tail)?.[1] ?? '',
        figure: tail.includes('#fig:') ? tail : undefined,
        original: text.slice(hit.index, end),
      })
    }
  }
  return result
}

export function rewrite(p: Picture, options: { src?: string; width?: string; html?: boolean }) {
  const { src = p.src, width = p.width, html = !!p.html } = options
  if (html) {
    if (!p.html)
      return (
        '<img src="' +
        attr(src) +
        '" alt="' +
        attr(p.alt) +
        '"' +
        (p.title ? ' title="' + attr(p.title) + '"' : '') +
        (width ? ' width="' + attr(width.replace(/px$/, '')) + '"' : '') +
        '>'
      )
    const node = p.html.cloneNode() as HTMLImageElement
    if (options.src !== undefined) node.setAttribute('src', src)
    if (options.width !== undefined) {
      node.style.removeProperty('width')
      node.style.removeProperty('height')
      if (!node.getAttribute('style')) node.removeAttribute('style')
      node.removeAttribute('height')
      if (width) node.setAttribute('width', width.replace(/px$/, ''))
      else node.removeAttribute('width')
    }
    return node.outerHTML
  }
  const tail = p.figure
    ? p.figure.replace(/\s+width=[^\s}]+/i, '').replace(/}$/, () => (width ? ' width=' + width : '') + '}')
    : width
      ? '{width=' + width + '}'
      : ''
  if (!p.html && options.src === undefined)
    return p.original.replace(/(?:[ \t]*\{#fig:[^}]*\}|\{width=\d+(?:%|px)\})$/i, '') + tail
  const alt = p.html ? p.alt.replace(/[\\[\]]/g, '\\$&') : p.alt
  const title = p.title ? ' "' + p.title.replace(/["\\]/g, '\\$&') + '"' : ''
  return '![' + alt + '](<' + src.replace(/[<> \n]/g, encodeURIComponent) + '>' + title + ')' + tail
}
