import { all, archive, parseXml } from './archive'
import { openSpine } from './epub'

export async function openAdditional(
  type: string,
  data: Uint8Array,
  page: HTMLElement,
  id: string,
  initial = 0,
) {
  if (type !== 'fb2') {
    const pkg = archive(data, true)
    try {
      const files = [...pkg.names].filter((f) => /\.fb2$/i.test(f) && !f.startsWith('__MACOSX/'))
      if (files.length !== 1) throw Error('压缩包中需要恰好一本 FB2 电子书。')
      data = pkg.get(files[0])
    } finally {
      pkg.dispose()
    }
  }
  if (data.length > 128 * 1024 * 1024) throw Error('电子书过大。')
  const encoding =
    data[0] === 255
      ? 'utf-16le'
      : data[0] === 254
        ? 'utf-16be'
        : new TextDecoder().decode(data.subarray(0, 200)).match(/<\?xml[^>]*encoding=['"]([\w.-]+)/i)?.[1] ||
          'utf-8'
  const xml = parseXml(new TextDecoder(encoding).decode(data))
  if (xml.documentElement.localName !== 'FictionBook') throw Error('未找到 FictionBook 正文。')
  const meta = all(xml, 'title-info')[0] ?? xml.documentElement
  const sections = all(xml, 'body').flatMap((body) => {
    const children = Array.from(body.children)
    return children.some((e) => e.localName === 'section') ? children : [body]
  })
  if (!sections.length) throw Error('此书没有正文。')
  const texts = (node: Element) => node.textContent?.trim().replace(/\s+/g, ' ') || ''
  const label = (node: Element) =>
    texts(Array.from(node.children).find((e) => e.localName === 'title') ?? node).slice(0, 56)
  const spine = sections.map((_, i) => String(i))
  const destinations = new Map<string, string>()
  const links: { path: string; hash: string; label: string; depth: number }[] = []
  sections.forEach((s, i) => {
    for (const el of [s, ...Array.from(s.querySelectorAll('[id]'))])
      if (el.id) destinations.set(el.id, String(i))
    links.push({ path: String(i), label: label(s) || '第 ' + (i + 1) + ' 节', hash: '', depth: 0 })
    for (const sub of all(s, 'section'))
      if (sub.id && all(sub, 'title').length)
        links.push({ path: String(i), label: label(sub), hash: sub.id, depth: 1 })
  })
  const pics = new Map(all(xml, 'binary').map((e) => [e.id, e]))
  const tags: Record<string, string> = {
    title: 'h2',
    subtitle: 'h3',
    emphasis: 'em',
    strikethrough: 's',
    image: 'img',
    poem: 'blockquote',
    cite: 'blockquote',
    epigraph: 'blockquote',
    v: 'p',
    'empty-line': 'br',
    stanza: 'section',
  }
  function chapterXml(path: string) {
    const doc = document.implementation.createHTMLDocument('')
    function append(n: Node, p: Element) {
      if (n.nodeType === 3) {
        p.append(n.textContent || '')
        return
      }
      if (!(n instanceof Element)) return
      const name = n.localName
      const tag = Object.hasOwn(tags, name)
        ? tags[name]
        : /^(a|p|section|strong|code|table|tr|td|th|sub|sup)$/.test(name)
          ? name
          : 'span'
      const el = doc.createElement(tag)
      if (n.id) el.id = n.id
      const ref = n.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || n.getAttribute('href') || ''
      if (ref.startsWith('#')) {
        const key = ref.slice(1)
        if (tag === 'a' && destinations.has(key)) el.setAttribute('href', destinations.get(key) + ref)
        if (tag === 'img') el.setAttribute('src', encodeURIComponent(key))
      }
      for (const child of n.childNodes) append(child, el)
      p.append(el)
    }
    append(sections[Number(path)], doc.body)
    return doc
  }
  const urls = new Map<string, string>()
  function clear() {
    for (const url of urls.values()) URL.revokeObjectURL(url)
    urls.clear()
  }
  function image(key: string) {
    const bin = pics.get(key)
    if (!bin) return ''
    if (!urls.has(key)) {
      try {
        const s = atob(bin.textContent || '')
        urls.set(key, URL.createObjectURL(new Blob([Uint8Array.from(s, (c) => c.charCodeAt(0))])))
      } catch {
        return ''
      }
    }
    return urls.get(key)!
  }
  const reader = openSpine(page, id, initial, {
    spine,
    links,
    chapterXml,
    clear,
    image,
    transient: () => '',
    title: all(meta, 'book-title')[0]?.textContent || '',
    author: all(meta, 'author')
      .map((a) => Array.from(a.children).map(texts).join(' '))
      .join(' · '),
  })
  return { reader, dispose: clear, format: 'FB2' }
}
