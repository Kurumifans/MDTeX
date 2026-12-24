import { MOBI, type Item } from 'foliate-js/mobi.js'
import { unzlibSync } from 'fflate'
import { openSpine } from './epub'

// Check the Palm database before handing the book to the decoder.
export async function openMobi(data: Uint8Array, page: HTMLElement, id: string, initial = 0) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const u32 = (i: number) => view.getUint32(i)
  const bad = '文件不是可读取的 MOBI 或 AZW3 电子书。'
  const protectedBook = '这本 Kindle 电子书受 DRM 保护，无法在 MDTeX 中阅读。'
  if (data.length < 86) throw Error(bad)
  const count = view.getUint16(76)
  if (!count || count * 8 + 78 > data.length) throw Error(bad)
  const start = u32(78)
  if (start < 78 + count * 8 || start + 40 > data.length) throw Error(bad)
  if (view.getUint16(start + 12)) throw Error(protectedBook)
  if (u32(start + 16) !== 0x4d4f4249) throw Error(bad)
  if (u32(start + 4) > 384 * 1024 * 1024) throw Error('电子书正文过大。')
  let previous = start
  for (let i = 1; i < count; i++) {
    const offset = u32(78 + i * 8)
    if (offset < previous || offset > data.length) throw Error(bad)
    if (
      offset - previous === 8 &&
      u32(previous) === 0x424f554e &&
      u32(previous + 4) === 0x44415259 &&
      offset + 40 <= data.length &&
      u32(offset + 16) === 0x4d4f4249 &&
      view.getUint16(offset + 12)
    )
      throw Error(protectedBook)
    previous = offset
  }
  const parser = new MOBI({ unzlib: unzlibSync })
  const book = await parser.open(new Blob([new Uint8Array(data)]))
  if (parser.headers.palmdoc.encryption) throw Error(protectedBook)
  // KF8 files often contain HTML entities or void elements invalid in XML.
  // Keep the fallback inert and pass both through the same allowlist.
  book.parser = new (class extends DOMParser {
    parseFromString(markup: string, type: DOMParserSupportedType) {
      if (type !== 'text/html') {
        const xml = super.parseFromString(markup, type)
        if (
          type !== 'application/xhtml+xml' ||
          (!xml.querySelector('parsererror') && xml.documentElement.namespaceURI)
        )
          return xml
      }
      const html = document.implementation.createHTMLDocument('')
      html.documentElement.innerHTML = markup
      return html
    }
  })()
  const spine = book.sections.flatMap((s, i) => (s.createDocument ? [String(i)] : []))
  if (!spine.length) throw Error(bad)
  const links: { path: string; hash: string; label: string; depth: number }[] = []
  const targets = new Map<string, Map<string, unknown>>()
  function target(href: string) {
    if (!/^(filepos:\d+|kindle:pos:fid:\w+:off:\w+)$/.test(href)) return
    const [index, pos] = book.splitTOCHref(href)
    if (!book.sections[index]?.createDocument) return
    const path = String(index)
    if (!targets.has(path)) targets.set(path, new Map())
    targets.get(path)!.set(href, pos)
    return { path, hash: href }
  }
  function collect(items: Item[], depth = 0) {
    if (depth > 20) return
    for (const item of items) {
      const dest = target(item.href)
      if (dest && item.label?.trim()) links.push({ ...dest, label: item.label.trim(), depth })
      if (item.subitems) collect(item.subitems, depth + 1)
    }
  }
  collect(book.toc ?? [])
  const images = new WeakMap<Document, Map<string, Blob>>()
  const urls = new Map<string, string>()
  function clear() {
    for (const url of urls.values()) URL.revokeObjectURL(url)
    urls.clear()
  }
  async function chapterXml(path: string) {
    const doc = await book.sections[Number(path)].createDocument!()
    const pictures = new Map<string, Blob>()
    images.set(doc, pictures)
    for (const a of doc.querySelectorAll('a')) {
      const filepos = a.getAttribute('filepos')
      const href = filepos ? 'filepos:' + filepos : a.getAttribute('href') || ''
      const dest = target(href)
      if (dest) a.setAttribute('href', dest.path + '#' + dest.hash)
      else if (!href.startsWith('#')) a.removeAttribute('href')
    }
    for (const [hash, pos] of targets.get(path) ?? []) {
      let anchor: Element | null
      try {
        anchor = book.getTOCFragment(doc, pos)
      } catch {
        continue
      }
      if (anchor) anchor.setAttribute('data-book-target', hash)
    }
    for (const img of doc.querySelectorAll('img,image')) {
      const src = img.getAttribute('src') || img.getAttribute('xlink:href') || img.getAttribute('href') || ''
      const embed = /^kindle:embed:(\w+)/.exec(src)
      const index = (embed ? parseInt(embed[1], 32) : Number(img.getAttribute('recindex'))) - 1
      if (!(index >= 0 && index < count)) continue
      const key = 'pic-' + index
      try {
        if (!pictures.has(key)) {
          const bytes = await parser.loadResource(index)
          pictures.set(key, new Blob([bytes]))
        }
        img.setAttribute('src', key)
      } catch {
        img.removeAttribute('src')
      }
    }
    // Some KF8 spines begin with an empty cover wrapper. The cover is
    // stored as a separate Palm resource, outside the chapter markup.
    if (path === spine[0] && !pictures.size) {
      const body = doc.getElementsByTagNameNS('*', 'body')[0]
      if (body && !body.textContent?.trim()) {
        const cover = await parser.getCover().catch(() => undefined)
        if (cover?.size) {
          pictures.set('cover', cover)
          const img = doc.createElement('img')
          img.setAttribute('src', 'cover')
          img.setAttribute('alt', book.metadata.title || '封面')
          body.append(img)
        } else if (book.metadata.title) {
          const heading = doc.createElement('h1')
          heading.textContent = book.metadata.title
          body.append(heading)
        }
      }
    }
    return doc
  }
  // Foliate's KF8 decoder appends to shared buffers. Serialize quick jumps.
  let queue = Promise.resolve()
  const reader = openSpine(page, id, initial, {
    spine,
    links,
    chapterXml(path) {
      const result = queue.then(() => chapterXml(path))
      queue = result.then(
        () => {},
        () => {},
      )
      return result
    },
    transient: () => '',
    clear,
    image(key, doc) {
      const blob = images.get(doc)?.get(key)
      if (!blob) return ''
      if (!urls.has(key)) urls.set(key, URL.createObjectURL(blob))
      return urls.get(key)!
    },
    title: book.metadata.title ?? '',
    author: book.metadata.author?.join(' · ') ?? '',
  })
  const dispose = () => {
    clear()
    book.destroy()
  }
  try {
    await reader.ready
  } catch (e) {
    dispose()
    throw e
  }
  return { reader, dispose, format: parser.headers.mobi.version >= 8 ? 'KF8' : 'MOBI' }
}
