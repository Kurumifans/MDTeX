import {wordFormula} from './wordFormula'
import { all, relative, type Entry, type Archive } from './archive'

const child = (e: Element | undefined, name: string) =>
  e && Array.from(e.children).find((c) => c.localName === name)
const attr = (e: Element | undefined, name: string) => e?.getAttribute('w:' + name) ?? ''
const val = (e: Element | undefined, name: string) => attr(child(e, name), 'val')
const enabled = (e?: Element) => !!e && !['0', 'off', 'false', 'none'].includes(attr(e, 'val'))
const textRun = (e: Element) =>
  e.localName === 'r' &&
  Array.from(e.children).every(
    (c) =>
      ['rPr', 't', 'tab', 'br', 'cr'].includes(c.localName) && !(c.localName === 'br' && attr(c, 'type')),
  )
const rawText = (run: Element) =>
  Array.from(run.children)
    .map((n) =>
      n.localName === 't'
        ? n.textContent
        : n.localName === 'tab'
          ? '\t'
          : ['br', 'cr'].includes(n.localName)
            ? '\n'
            : '',
    )
    .join('')

export async function openWord(file: Archive, page: HTMLElement, changed: () => void, sample?:()=>void) {
  const path = 'word/document.xml'
  const doc = file.xml(path)
  const body = all(doc, 'body')[0]
  if (!body) throw Error('未能读取 Word 正文。')
  const ns = body.namespaceURI!
  const word = (name: string) => doc.createElementNS(ns, 'w:' + name)
  const rels = new Map<string, string>()
  if (file.has('word/_rels/document.xml.rels'))
    for (const r of all(file.xml('word/_rels/document.xml.rels'), 'Relationship')) {
      if (r.getAttribute('TargetMode') !== 'External')
        rels.set(r.getAttribute('Id')!, relative(path, r.getAttribute('Target')!))
    }
  const styles = new Map<string, Element>()
  if (file.has('word/styles.xml'))
    for (const style of all(file.xml('word/styles.xml'), 'style')) styles.set(attr(style, 'styleId'), style)
  const protectedDoc =
    file.has('word/settings.xml') &&
    all(file.xml('word/settings.xml'), 'documentProtection').some((n) =>
      ['1', 'true', 'on'].includes(attr(n, 'enforcement')),
    )
  const canEdit = !protectedDoc && !file.has('_xmlsignatures/origin.sigs')
  const entries: Entry[] = []
  const fields: HTMLElement[] = []
  const commits = new WeakMap<HTMLElement, () => void>()
  const writes = new Set<() => void>()
  function editable(parent: Element, runs: Element[], p: HTMLElement) {
    const field = document.createElement('span')
    field.className = 'word-text'
    fields.push(field)
    const originalProperties = runs.map((r) => child(r, 'rPr'))
    for (const [i, r] of runs.entries()) {
      const span = document.createElement('span'),
        props = originalProperties[i]
      span.dataset.run = String(i)
      span.textContent = rawText(r)
      if (enabled(child(props, 'b'))) span.style.fontWeight = 'bold'
      if (enabled(child(props, 'i'))) span.style.fontStyle = 'italic'
      if (enabled(child(props, 'u'))) span.style.textDecoration = 'underline'
      if (enabled(child(props, 'strike'))) span.style.textDecoration = 'line-through'
      const pt = Number(val(props, 'sz')) / 2
      if (pt >= 6 && pt <= 96) span.style.fontSize = pt + 'pt'
      const vertical = val(props, 'vertAlign')
      if (vertical === 'superscript' || vertical === 'subscript')
        span.style.verticalAlign = vertical === 'superscript' ? 'super' : 'sub'
      field.append(span)
    }
    // A stable slot for each group keeps bookmarks, drawings, fields, hyperlinks,
    // revision markup and paragraph properties in their original XML order.
    const simpleParagraph =
      parent.localName === 'p' &&
      !child(child(parent, 'pPr'), 'sectPr') &&
      Array.from(parent.children).every((node) => node.localName === 'pPr' || runs.includes(node))
    // Chromium's pre-wrap editor inserts a literal newline for Enter. Existing
    // w:br runs and mixed-object paragraphs retain their inline break semantics.
    const splitLines = simpleParagraph && !runs.some((run) => rawText(run).includes('\n'))
    const added: Element[] = []
    let current = runs
    function commit() {
      const lines: Element[][] = [[]]
      let result = lines[0]
      function add(text: string, source: HTMLElement) {
        if (!text) return
        if (splitLines && text.includes('\n')) {
          for (const [i, line] of text.split('\n').entries()) {
            if (i) {
              result = []
              lines.push(result)
            }
            add(line, source)
          }
          return
        }
        const n = Number(source.closest<HTMLElement>('[data-run]')?.dataset.run ?? 0)
        const run = word('r')
        const base = originalProperties[n]
        const props = (base?.cloneNode(true) as Element | undefined) ?? word('rPr')
        for (const [tag, selector] of [
          ['b', 'b,strong'],
          ['i', 'i,em'],
          ['u', 'u'],
        ]) {
          const origin = source.closest<HTMLElement>('[data-run]')
          const inlineStyle =
            tag === 'b'
              ? origin?.style.fontWeight === 'bold'
              : tag === 'i'
                ? origin?.style.fontStyle === 'italic'
                : origin?.style.textDecoration.includes('underline')
          const propertyNode = child(props, tag)
          const applied = !!source.closest(selector) || inlineStyle
          if (!applied && enabled(propertyNode)) propertyNode?.remove()
          if (applied && !enabled(propertyNode)) {
            propertyNode?.remove()
            const property = word(tag)
            if (tag === 'u') property.setAttributeNS(ns, 'w:val', 'single')
            props.append(property)
          }
        }
        if (props.childElementCount) run.append(props)
        for (const part of text.split(/([\n\t])/)) {
          if (!part) continue
          if (part === '\n' || part === '\t') {
            run.append(word(part === '\n' ? 'br' : 'tab'))
            continue
          }
          const t = word('t')
          t.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve')
          t.textContent = part
          run.append(t)
        }
        result.push(run)
      }
      function visit(node: Node) {
        if (node.nodeType === Node.TEXT_NODE) add(node.textContent ?? '', node.parentElement!)
        else if (node instanceof HTMLElement) {
          if (node.tagName === 'BR') {
            if (node.parentElement?.childNodes.length !== 1) add('\n', node)
            return
          }
          if ((node.tagName === 'DIV' || node.tagName === 'P') && node.previousSibling) {
            if (simpleParagraph) {
              result = []
              lines.push(result)
            } else add('\n', node)
          }
          node.childNodes.forEach(visit)
        }
      }
      field.childNodes.forEach(visit)
      for (const line of lines) if (!line.length) line.push(word('r'))
      for (const r of lines[0]) parent.insertBefore(r, current[0] ?? null)
      for (const r of current) r.remove()
      current = lines[0]
      for (const paragraph of added) paragraph.remove()
      added.length = 0
      for (const line of lines.slice(1)) {
        const paragraph = word('p')
        const properties = child(parent, 'pPr')
        if (properties) paragraph.append(properties.cloneNode(true))
        paragraph.append(...line)
        ;(added.at(-1) ?? parent).after(paragraph)
        added.push(paragraph)
      }
    }
    field.contentEditable = String(canEdit)
    // Chromium can still route historyUndo to the last focused editing host
    // after contenteditable is switched off. Cancel it before DOM mutation.
    field.onbeforeinput = (e) => {
      if (!field.isContentEditable) e.preventDefault()
    }
    field.onpaste = (e) => {
      e.preventDefault()
      if (field.isContentEditable)
        document.execCommand('insertText', false, e.clipboardData?.getData('text/plain') ?? '')
    }
    field.ondrop = (e) => e.preventDefault()
    commits.set(field, commit)
    field.oninput = () => {
      if (!field.isContentEditable) return
      writes.add(commit)
      changed()
    }
    p.append(field)
  }
  const bookmarks=new Map<string, HTMLElement>()
  function bookmark(n: Element,p: HTMLElement){
    const mark=document.createElement('span')
    bookmarks.set(attr(n,'name'),mark)
    p.append(mark)
  }
  function content(parent: Element, p: HTMLElement) {
    const nodes = Array.from(parent.children)
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i]
      if(n.localName==='bookmarkStart') bookmark(n,p)
      else if (textRun(n)) {
        const group = [n]
        while (i + 1 < nodes.length && textRun(nodes[i + 1])) group.push(nodes[++i])
        editable(parent, group, p)
      } else if (n.localName === 'r') {
        for (const item of n.children) {
          if (['drawing', 'pict', 'object'].includes(item.localName)) {
            const blip = all(item, 'blip')[0] ?? all(item, 'imagedata')[0]
            const rid = blip?.getAttribute('r:embed') ?? blip?.getAttribute('r:id')
            const src = rid && file.image(rels.get(rid) ?? '')
            const title = all(item, 'docPr')[0]?.getAttribute('descr') || '图片'
            if (!src) {
              p.append('〔' + title + '〕')
              continue
            }
            const img = new Image()
            img.src = src
            img.alt = title
            const width = Number(all(item, 'extent')[0]?.getAttribute('cx')) / 9525
            if (width > 0) img.style.width = width + 'px'
            p.append(img)
          } else if (item.localName === 't') p.append(item.textContent ?? '')
          else if (item.localName === 'br') p.append(document.createElement('br'))
        }
      } else if (['hyperlink', 'ins', 'smartTag', 'sdtContent', 'sdt', 'fldSimple'].includes(n.localName)) {
        const wrap = document.createElement('span')
        if (n.localName === 'hyperlink') wrap.style.color = 'var(--ui-accent)'
        const anchor=attr(n,'anchor')
        if(anchor && n.localName==='hyperlink'){
          const go=()=>bookmarks.get(anchor)?.scrollIntoView({block:'center'})
          wrap.setAttribute('role','link')
          wrap.tabIndex=0
          wrap.style.cursor='pointer'
          wrap.onclick=go
          wrap.onkeydown=e=>{if(e.key==='Enter')go()}
        }
        p.append(wrap)
        content(n, wrap)
      } else if (['oMath', 'oMathPara'].includes(n.localName)) {
        p.append(wordFormula(n))
      }
    }
  }
  function blocks(parent: Element, target: HTMLElement, nodes: Iterable<Element> = parent.children) {
    for (const n of nodes) {
      if(n.localName==='bookmarkStart') bookmark(n,target)
      else if (n.localName === 'p') {
        const p = document.createElement('p')
        const props = child(n, 'pPr'),
          styleId = val(props, 'pStyle')
        const style = styles.get(styleId),
          name = val(style, 'name') || styleId
        const align = val(props, 'jc') || val(child(style, 'pPr'), 'jc')
        if (align) p.style.textAlign = align === 'both' ? 'justify' : align
        const heading = /^(?:heading|标题)\s*(\d)/i.exec(name)
        if (heading || /^(title|标题)$/i.test(name)) {
          p.style.fontSize = heading ? Math.max(1.05, 1.65 - Number(heading[1]) * 0.15) + 'em' : '1.9em'
          p.style.fontWeight = 'bold'
          p.style.marginTop = '.8em'
        }
        if (child(props, 'numPr') || /^List (Bullet|Number)/i.test(name)) p.classList.add('bullet')
        content(n, p)
        if (!p.childNodes.length) editable(n, [], p)
        if ((heading || /^(title|标题)$/i.test(name)) && p.textContent) {
          p.dataset.outline = String(entries.length)
          p.dataset.level = heading?.[1] ?? '0'
          entries.push({
            label: p.textContent,
            depth: heading ? Number(heading[1]) - 1 : 0,
            go: () => p.scrollIntoView({ block: 'start' }),
          })
        }
        target.append(p)
      } else if (n.localName === 'tbl') {
        const table = document.createElement('table')
        for (const row of n.children) {
          if (row.localName !== 'tr') continue
          const tr = table.insertRow()
          for (const cell of row.children) {
            if (cell.localName !== 'tc') continue
            const td = tr.insertCell()
            td.colSpan = Number(val(child(cell, 'tcPr'), 'gridSpan')) || 1
            blocks(cell, td)
          }
        }
        target.append(table)
      } else if (['sdt', 'sdtContent', 'customXml'].includes(n.localName)) blocks(n, target)
    }
  }
  if (body.children.length > 300) {
    const nodes = Array.from(body.children)
    page.inert = true
    try {
      for (let i = 0; i < nodes.length; i += 150) {
        blocks(body, page, nodes.slice(i, i + 150))
        if (!i) sample?.()
        await new Promise((resolve) => setTimeout(resolve, 0))
      }
    } finally {
      page.inert = false
    }
  } else blocks(body, page)
  return {
    entries,
    fields,
    mark(field: HTMLElement) {
      writes.add(commits.get(field)!)
      changed()
    },
    canEdit,
    lock(locked: boolean) {
      for (const field of fields) field.contentEditable = String(!locked && canEdit)
    },
    save() {
      if (!canEdit) throw Error('受保护的 Word 文件只能阅读。')
      for (const commit of writes) commit()
      writes.clear()
      return file.write(path, doc)
    },
  }
}
