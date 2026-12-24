import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate'

export const all = (root: Document | Element, name: string) =>
  Array.from(root.getElementsByTagNameNS('*', name))
export function parseXml(text: string) {
  if (/<!ENTITY\s/i.test(text)) throw Error('不支持带有自定义实体的 XML。')
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  if (doc.querySelector('parsererror')) throw Error('文档内部 XML 已损坏。')
  return doc
}
export function relative(base: string, href: string) {
  if (!href || /^[a-z][\w+.-]*:|^\/\//i.test(href)) return ''
  try {
    const url = new URL(href, 'https://package.invalid/' + base.split('/').map(encodeURIComponent).join('/'))
    return url.origin === 'https://package.invalid' ? decodeURIComponent(url.pathname.slice(1)) : ''
  } catch {
    return ''
  }
}

// A new Word document stays in memory until the first successful Save.
export function blankWord() {
  const xml = (value: string) => strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + value)
  return archive(
    zipSync({
      '[Content_Types].xml': xml(
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
          '<Default Extension="xml" ContentType="application/xml"/>' +
          '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
          '</Types>',
      ),
      '_rels/.rels': xml(
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
          '</Relationships>',
      ),
      'word/document.xml': xml(
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
          '<w:body><w:p/><w:sectPr><w:pgSz w:w="11906" w:h="16838"/>' +
          '<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>' +
          '</w:sectPr></w:body></w:document>',
      ),
    }),
  )
}

export function archive(data: Uint8Array, lazy = false) {
  const names = new Set<string>()
  let size = 0,
    count = 0
  const files = unzipSync(data, {
    filter(entry) {
      size += entry.originalSize
      if (size > 384 * 1024 * 1024 || ++count > 30000) throw Error('解压后的内容过大，已停止打开。')
      if (entry.name === '__proto__' || entry.name.includes('../')) throw Error('文档内部路径无效。')
      names.add(entry.name)
      return !lazy
    },
  })
  function get(name: string) {
    if (!names.has(name)) throw Error('找不到文档资源 ' + name)
    if (!Object.hasOwn(files, name)) {
      // Indexing the central directory already checked the original size budget.
      const entry = unzipSync(data, { filter: (item) => item.name === name })
      if (!Object.hasOwn(entry, name)) throw Error('无法解压 ' + name)
      files[name] = entry[name]
    }
    return files[name]
  }
  const urls = new Map<string, string>()
  function text(name: string) {
    const input = get(name)
    if (input[0] === 255 && input[1] === 254) return new TextDecoder('utf-16le').decode(input)
    if (input[0] === 254 && input[1] === 255) return new TextDecoder('utf-16be').decode(input)
    return strFromU8(input)
  }
  return {
    dispose() {
      for (const url of urls.values()) URL.revokeObjectURL(url)
      urls.clear()
    },
    text,
    transient(name: string) {
      const held = Object.hasOwn(files, name)
      try {
        return text(name)
      } finally {
        if (lazy && !held) delete files[name]
      }
    },
    names, get,
    has: (name: string) => names.has(name),
    xml: (name: string) => parseXml(text(name)),
    image(name: string) {
      if (!names.has(name)) return ''
      const ext = name.split('.').pop()?.toLowerCase() ?? ''
      if (!/^(png|jpe?g|gif|webp|bmp|svg|avif|ico)$/.test(ext)) return ''
      if (!urls.has(name)) {
        const type = ext === 'svg' ? 'image/svg+xml' : ext === 'jpg' ? 'image/jpeg' : 'image/' + ext
        urls.set(name, URL.createObjectURL(new Blob([new Uint8Array(get(name))], { type })))
      }
      return urls.get(name)!
    },
    write(name: string, doc: Document) {
      if (lazy) throw Error('只读档案')
      const xml = new XMLSerializer().serializeToString(doc)
      parseXml(xml)
      return zipSync({ ...files, [name]: strToU8(xml) }, { level: 4 })
    },
  }
}
export type Archive = ReturnType<typeof archive>
export type Entry = { label: string; depth?: number; go: () => void }
