import { all, relative, type Archive, type Entry } from './archive'
import {bookTools} from './bookTools'
const tags = new Set(
  'div section article p span h1 h2 h3 h4 h5 h6 a b strong i em u s small sub sup blockquote pre code hr br ol ul li dl dt dd table thead tbody tfoot tr td th caption ruby rt rp figure figcaption mark cite aside'.split(
    ' ',
  ),
)
const skip = new Set(
  'script style link meta head iframe form button input embed object audio video source'.split(' '),
)
const href = (e: Element) => e.getAttribute('href') ?? ''
const attr = (e: Element, name: string) => e.getAttribute(name) ?? ''
const decode = (s: string) => {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

// Use Chromium's native MathML without copying arbitrary markup or attributes.
const mathTags = new Set('math semantics mrow mi mn mo mtext ms mspace mfrac msqrt mroot msub msup msubsup munder mover munderover mtable mtr mtd mstyle mpadded mphantom menclose mmultiscripts mprescripts none'.split(' '))
function formula(source: Element): MathMLElement {
  const tag = source.localName
  const node = document.createElementNS('http://www.w3.org/1998/Math/MathML',mathTags.has(tag)?tag:'mrow')
  for(const name of ['display','mathvariant','stretchy','accent','fence','separator','displaystyle','columnalign','linethickness','width']){
    const value=source.getAttribute(name)
    if(value && /^[\w. -]{1,48}$/.test(value))node.setAttribute(name,value)
  }
  for (const child of source.childNodes){
    if(child instanceof Text)node.append(child.data)
    else if(child instanceof Element && mathTags.has(child.localName))node.append(formula(child))
  }
  return node
}

export function openEpub(book: Archive, page: HTMLElement, id: string, initial = 0) {
  const container = book.xml('META-INF/container.xml')
  const opf = attr(all(container, 'rootfile')[0], 'full-path')
  const pkg = book.xml(opf)
  const manifest = new Map(all(pkg, 'item').map((e) => [e.id, relative(opf, href(e))]))
  const spine = all(pkg, 'itemref')
    .map((e) => manifest.get(attr(e, 'idref')))
    .filter((p): p is string => !!p && book.has(p))
  if (!spine.length) throw Error('电子书缺少可读章节，或内容受保护。')
  const links: { path: string; hash: string; label: string }[] = []
  function link(base: string, target: string, label: string) {
    const path = relative(base, target)
    if (label.trim() && spine.includes(path))
      links.push({ path, hash: decode(target.split('#')[1] ?? ''), label: label.trim() })
  }
  // Older EPUBs often contain HTML named entities and unclosed void tags.
  // Parse those in an inert document, then rebuild the same allowlisted tree.
  const nearby = new Map<string, Document>()
  function chapterXml(path: string) {
    const cached = nearby.get(path)
    if (cached) return cached
    try {
      return book.xml(path)
    } catch {
      const html = document.implementation.createHTMLDocument('')
      html.documentElement.innerHTML = book.text(path)
      return html
    }
  }
  const nav = all(pkg, 'item').find((e) => attr(e, 'properties').split(/\s+/).includes('nav'))
  const ncx = all(pkg, 'item').find((e) => attr(e, 'media-type') === 'application/x-dtbncx+xml')
  if (nav) {
    const path = manifest.get(nav.id)!
    if (book.has(path)) {
      const doc = chapterXml(path)
      const nodes = all(doc, 'nav')
      const toc = nodes.find((e) => attr(e, 'epub:type').includes('toc')) ?? nodes[0]
      if (toc) for (const a of all(toc, 'a')) link(path, href(a), a.textContent ?? '')
    }
  }
  if (!links.length && ncx) {
    const path = manifest.get(ncx.id)!
    if (book.has(path))
      for (const point of all(book.xml(path), 'navPoint')) {
        const content = all(point, 'content')[0]
        if (content) link(path, attr(content, 'src'), all(point, 'text')[0]?.textContent ?? '')
      }
  }
  return openSpine(page, id, initial, {
    spine,
    links,
    chapterXml,
    nearby,
    image: book.image,
    transient: book.transient,
    author: all(pkg, 'creator')
      .map((el) => el.textContent)
      .filter(Boolean)
      .join(' · '),
    title: all(pkg, 'title')[0]?.textContent ?? '',
  })
}

export function openSpine(
  page: HTMLElement,
  id: string,
  initial: number,
  source: {
    spine: string[]
    links: { path: string; hash: string; label: string; depth?: number }[]
    chapterXml: (file: string) => Document | Promise<Document>
    nearby?: Map<string, Document>
    clear?: () => void
    image: (path: string, doc: Document) => string
    transient: (path: string) => string
    author: string
    title: string
  },
) {
  const { spine, links, chapterXml, nearby, image, transient, author, title } = source
  const locations = new Map(spine.map((path, i) => [path, i]))
  let generation = 0
  let main = page.parentElement!
  let attached = false
  const key = 'reader-position-' + id
  const prev = document.querySelector<HTMLButtonElement>('#prev')!,
    next = document.querySelector<HTMLButtonElement>('#next')!
  let current = -1
  const anchors = new Map<string, HTMLElement>()
  const entries: Entry[] = []
  const indices: number[] = []
  let turning:ReturnType<typeof bookTools> | undefined
  function jump(index: number, hash = '', progress = 0) {
    const token = ++generation
    if(attached && spine[index]) turning?.record()
    if (index === current) return show(index, hash, progress)
    if (!spine[index]) return
    const chapter = chapterXml(spine[index])
    if (!(chapter instanceof Promise)) return show(index, hash, progress, chapter)
    return chapter
      .then((doc) => {
        if (generation === token) show(index, hash, progress, doc)
      })
      .catch((err) => {
        if (generation !== token) return
        if (!attached) throw err
        const warning = document.getElementById('warning')!
        warning.textContent = '无法读取此章节。'
        warning.hidden = false
      })
  }
  function show(index: number, hash: string, progress: number, chapter?: Document) {
    if (index < 0 || index >= spine.length) return
    const file = spine[index]
    if (index !== current) {
      const body = all(chapter!, 'body')[0]
      if (!body) throw Error('无法读取此章节的正文。')
      source.clear?.()
      anchors.clear()
      const fragment = document.createDocumentFragment()
      // Build a fresh static tree. No book-provided URLs, CSS or event handlers
      // are inserted into the application. Only package images get blob URLs.
      function append(node: Node, parent: HTMLElement | DocumentFragment) {
        if (node.nodeType === 3 || node.nodeType === 4) {
          parent.append(node.textContent ?? '')
          return
        }
        if (!(node instanceof Element)) return
        const tag = node.localName.toLowerCase()
        if (skip.has(tag)) return
        if(tag==='math'){parent.append(formula(node));return}
        if (tag === 'img' || tag === 'image') {
          const img = new Image()
          const src = relative(file, attr(node, 'src') || attr(node, 'xlink:href') || href(node))
          img.alt = attr(node, 'alt') || '插图'
          const url = image(src, chapter!)
          if (!url) {
            if (attr(node, 'alt')) parent.append(img.alt)
            return
          }
          img.src = url
          img.loading = 'lazy'
          parent.append(img)
          return
        }
        const el = document.createElement(tags.has(tag) ? tag : 'span')
        if (node.id) anchors.set(node.id, el)
        const targetId = attr(node, 'data-book-target')
        if (targetId) anchors.set(targetId, el)
        if (tag === 'a') {
          const target = href(node),
            index = locations.get(relative(file, target)) ?? -1
          if (index >= 0) {
            el.tabIndex = 0
            el.onclick = () => jump(index, decode(target.split('#')[1] ?? ''))
            el.onkeydown = (e) => {
              if (e.key === 'Enter') el.click()
            }
          }
        }
        for (const attrName of ['colspan', 'rowspan', 'start'])
          if (/^\d{1,3}$/.test(attr(node, attrName))) el.setAttribute(attrName, attr(node, attrName))
        for (const child of node.childNodes) append(child, el)
        parent.append(el)
      }
      for (const child of body.childNodes) append(child, fragment)
      page.replaceChildren(fragment)
      current = index

      nearby?.clear()
      // Parse neighbors lazily, leaving image URLs and DOM creation to jump().
      if (nearby && window.desk)
        requestIdleCallback(() => {
          if (current !== index) return
          for (const neighbor of [spine[index + 1], spine[index - 1]]) {
            if (neighbor) {
              try {
                nearby.set(neighbor, chapterXml(neighbor) as Document)
              } catch {
                /* Report a broken chapter only if selected. */
              }
            }
          }
        })
    }
    if (!attached) return
    main.dataset.chapter = String(index)
    main.dataset.chapters=String(spine.length)
    document.querySelector('#position')!.textContent = index + 1 + ' / ' + spine.length
    turning?.seek(progress)
    if (hash) anchors.get(hash)?.scrollIntoView({ block: 'start' })
    document
      .querySelectorAll('nav button')
      .forEach((btn, i) => btn.classList.toggle('current', indices[i] === index))
    if (!document.querySelector('aside')!.hidden)
      document.querySelector('nav .current')?.scrollIntoView({ block: 'nearest' })
    remember()
  }
  function remember() {
    if (!window.desk && current >= 0)
      localStorage.setItem(
        key,
        JSON.stringify([current, main.scrollTop / Math.max(1, main.scrollHeight - main.clientHeight)]),
      )
  }
  const grouped = new Map<string, typeof links>()
  for (const item of links) {
    if (!grouped.has(item.path)) grouped.set(item.path, [])
    grouped.get(item.path)!.push(item)
  }
  spine.forEach((path, i) => {
    const items = grouped.get(path) ?? []
    if (!items.length) {
      const title = transient(path)
        .match(/<(?:title|h1)\b[^>]*>([^<]+)<\/\w+>/i)?.[1]
        ?.trim()
      items.push({ path, hash: '', label: title || '第 ' + (i + 1) + ' 节' })
    }
    for (const item of items) {
      indices.push(i)
      entries.push({ label: item.label, depth: item.depth, go: () => jump(i, item.hash) })
    }
  })
  const [index, progress] = window.desk ? [initial, 0] : JSON.parse(localStorage.getItem(key) ?? '[0,0]')
  const ready = jump(spine[index] ? index : 0, '', progress)
  function attach(target: HTMLElement, signal: AbortSignal) {
    page = target
    main = page.parentElement!
    attached = true
    signal.addEventListener(
      'abort',
      () => {
        generation++
        delete main.dataset.chapters
        attached = false
        prev.onclick = null
        next.onclick = null
      },
      { once: true },
    )
    turning=bookTools(id,signal,()=>current,(n,f)=>jump(n,'',f),()=>entries[indices.indexOf(current)]?.label??'',page)
    turning.layout()
    show(current, '', progress)
    window.addEventListener(
      'mdtex-chapter',
      (e) => {
        const index = (e as CustomEvent<number>).detail
        if (Number.isSafeInteger(index) && index !== current && spine[index]) jump(index)
      },
      { signal },
    )
    prev.onclick = () => { if(!turning?.turn(-1)&&current>0)jump(current - 1,'',turning?.paged()?1:0) }
    next.onclick = () => { if(!turning?.turn(1)&&current<spine.length-1)jump(current + 1) }
    main.addEventListener('scroll', remember, { passive: true, signal })
    document.querySelector('#chapters')!.removeAttribute('hidden')
    document.addEventListener(
      'keydown',
      (e) => {
        if (e.target instanceof HTMLInputElement || document.querySelector('dialog[open]')) return
        if (e.key === 'ArrowLeft') prev.click()
        if (e.key === 'ArrowRight') next.click()
      },
      { signal },
    )
  }
  return {
    entries,
    attach,
    get active() {
      return indices.indexOf(current)
    },
    author,
    title,
    ready,
  }
}
