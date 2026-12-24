import { createObjectViewer } from './objectViewer'
import type { Token } from './projection'
import type { crossIndex } from '../../tex/semantics/cross'
import type { Item } from '../../tex/semantics/analyze'
import { autocompletion } from '@codemirror/autocomplete'
import type { referenceModel } from '../../tex/semantics/references'
import type { Occurrence } from '../../tex/semantics/analyze'
import type { Box } from '../../tex/semantics/paper'
import type { EditorView } from '@codemirror/view'
import { capture, restore } from '../../lib/readingSync'

type Model = ReturnType<typeof referenceModel>
type Target = { id: string; at: number }
let model: Model | undefined
const citations = new Map<string, Target[]>(),
  entries = new Map<string, Target>()
type Objects = ReturnType<typeof crossIndex>['destinations']
let objects: Objects | undefined
let projected: Occurrence[] = []
const mentions = new Map<string, Target[]>()
const release: (() => void)[] = []
let back: number[] = []
let card: HTMLElement | undefined
let timer = 0
function close() {
  clearTimeout(timer)
  for (const dispose of release.splice(0)) dispose()
  card?.remove()
  card = undefined
}
export function catalogueText() {
  return model ? [...model.info.values()].map((x) => '[' + x.label + '] ' + x.body).join('\n\n') : ''
}
export function resetReferences() {
  close()
  back = []
  projected = []
  objects = undefined
  mentions.clear()
  model = undefined
  citations.clear()
  entries.clear()
}
export function indexReferences(next: Model, rows: Occurrence[], index?: Objects) {
  projected = rows
  objects = index
  mentions.clear()
  function link(k: string, t: Target) {
    const a = mentions.get(k) ?? []
    a.push(t)
    mentions.set(k, a)
  }
  close()
  model = next
  citations.clear()
  entries.clear()
  function visit(b: Box | undefined, t: Target) {
    if (!b) return
    for (const k of b.keys ?? []) {
      if (b.tag === 'ref') link(k, t)
      if (b.tag === 'entry') entries.set(k, t)
      if (b.tag === 'citation') {
        const a = citations.get(k) ?? []
        a.push(t)
        citations.set(k, a)
      }
    }
    b.parts?.forEach((c) => visit(c, t))
  }
  for (const r of rows)
    for (const it of r.items) {
      if (it.box) visit(it.box, { id: r.id, at: it.from })
      if (it.kind === 'ref' && it.key) link(it.key, { id: r.id, at: it.from })
    }
}
export const referenceCompletion = autocompletion({
  override: [
    (ctx) => {
      if (!model || ctx.state.readOnly) return null
      const ref = ctx.matchBefore(
        /\\(?:eqref|ref|[cC]ref(?:range)?|autoref|pageref|nameref|subref)\*?\{[^{}]*$/,
      )
      if (ref && objects) {
        const term = ref.text.split(/[{,]/).at(-1)!.trimStart()
        const options = []
        for (const [key, d] of objects) {
          if (ref.text.startsWith('\\eqref') && d.type !== 'equation') continue
          if (!(key + ' ' + d.title + ' ' + d.number).toLowerCase().includes(term.toLowerCase())) continue
          options.push({
            label: key,
            detail: d.type + ' ' + d.number + '  ' + d.title.slice(0, 60),
            type: 'reference',
          })
          if (options.length >= 80) break
        }
        return { from: ctx.pos - term.length, options, filter: false }
      }
      const m = ctx.matchBefore(/\\(?:[a-zA-Z]*cite\w*)\*?(?:\[[^\]]*\]){0,2}\{[^{}]*$/)
      if (!m) return null
      const term = m.text.split(/[{,]/).at(-1)!.trimStart()
      const terms = term.toLowerCase().split(/\s+/)
      const options = []
      for (const [key, r] of model.records) {
        const detail = [r.author, r.year, r.title, r.journal, r.doi, r.eprint, r.body?.slice(0, 160)]
          .filter(Boolean)
          .join(' ')
        const text = (key + ' ' + detail).toLowerCase()
        if (terms.every((t) => text.includes(t)))
          options.push({ label: key, detail: detail.slice(0, 84), type: 'reference' })
        if (options.length >= 80) break
      }
      return { from: ctx.pos - term.length, options, filter: false }
    },
  ],
})
export function installReferenceUI(
  Widget: typeof Token,
  getView: () => EditorView,
  go: (target: Target, key: string, entry: boolean, cross?: boolean) => void,
) {
  const { dialog: expanded, show: present, dismiss } = createObjectViewer()
  function zoom(content: HTMLElement, title = '图片', latex?: string) {
    clearTimeout(timer)
    const disposers = release.splice(0)
    present(content, { title, latex }, () => disposers.forEach(fn => fn()))
    card?.remove()
    card = undefined
  }
  const target = (e: Event) =>
    e.target instanceof Element && !e.target.closest('.citation-card,.object-zoom')
      ? e.target.closest<HTMLElement>('[data-cites],[data-xref],[data-anchor]')
      : null
  const keys = (n: HTMLElement) =>
    JSON.parse(n.dataset.xref ?? n.dataset.anchor ?? n.dataset.cites!) as string[]
  function jump(t: Target | undefined, k: string, entry: boolean, cross = false) {
    if (!t) return
    close()
    back.push(capture(getView()))
    if (back.length > 32) back.shift()
    go(t, k, entry, cross)
  }
  function show(n: HTMLElement) {
    close()
    if (!n.isConnected || !model) return
    const el = document.createElement('aside')
    el.className = 'citation-card'
    card = el
    if (!n.dataset.cites) {
      el.classList.add('object-card')
      for (const k of keys(n)) {
        const d = objects?.get(k)
        if (!d) continue
        const title = document.createElement('strong')
        title.textContent =
          ({ equation: 'Equation', figure: 'Figure', table: 'Table', section: 'Section' }[d.type] ?? '') +
          ' ' +
          d.number
        el.append(title)
        const button = (label: string, fn: () => void) => {
          const b = document.createElement('button')
          b.textContent = label
          b.onclick = fn
          el.append(b)
        }
        const items = projected.find((o) => o.id === d.id)?.items ?? []
        const owner = items.find((it) => it.anchors?.includes(k))
        const body = document.createElement('section')
        function preview(it: Item) {
          const token = new Widget(it),
            node = token.toDOM(getView(), true)
          body.append(node)
          release.push(() => token.destroy(node))
        }
        if (owner && d.type === 'equation') preview(owner)
        else if (owner && d.type !== 'section') {
          const [a, b] = owner.range ?? [owner.from, owner.to]
          for (const it of items) {
            if (it.from < a || it.from >= b) continue
            if (
              it.kind === 'image' ||
              it.box?.token?.kind === 'image' ||
              it.box?.tag === 'table' ||
              it.box?.tag === 'resize' ||
              it.box?.tag === 'subfig'
            )
              preview(it)
            if (body.children.length >= 6) break
          }
        }
        if (body.children.length) {
          el.append(body)
          const label = { equation: '公式', table: '表格', figure: '图片', section: '章节' }[d.type]
          button('放大', () => zoom(body, (label + ' ' + d.number).trim(),
            d.type === 'equation' ? owner?.raw || owner?.value : undefined))
        }
        if (d.title) {
          const caption = document.createElement('p')
          for (const part of d.title.split(/(\$[^$\n]+\$)/g)) {
            if (part.startsWith('$') && part.endsWith('$') && part.length > 2) {
              const token = new Widget({
                kind: 'inline',
                from: 0,
                to: part.length,
                macros: {},
                value: part.slice(1, -1),
              })
              const node = token.toDOM(getView(), true)
              caption.append(node)
              release.push(() => token.destroy(node))
            } else
              caption.append(
                part.replace(/\\(?:[a-zA-Z]*cite\w*|ref|eqref)\{[^{}]*\}/g, '…').replace(/~/g, ' '),
              )
          }
          el.append(caption)
        }
        if (n.dataset.xref) button('定位', () => jump(d, k, true, true))
        for (const [i, t] of (mentions.get(k) ?? []).entries())
          button('正文 ' + (i + 1), () => jump(t, k, false, true))
      }
      if (!el.childNodes.length) {
        close()
        return
      }
    } else
      for (const k of keys(n)) {
        const x = model.info.get(k)
        const line = document.createElement('div')
        line.textContent = x ? '[' + x.label + '] ' + x.body : '未找到文献 · ' + k
        el.append(line)
        const button = (label: string, click: () => void) => {
          const b = document.createElement('button')
          b.textContent = label
          b.onclick = click
          el.append(b)
        }
        if (entries.has(k) && !n.classList.contains('paper-entry'))
          button('定位文献', () => jump(entries.get(k), k, true))
        for (const [i, t] of (citations.get(k) ?? []).entries())
          button('正文 ' + (i + 1), () => jump(t, k, false))
        if (x?.doi && /^10\.\d{4,9}\/[^\s]+$/.test(x.doi))
          button('DOI ↗', () => window.open('https://doi.org/' + x.doi, '_blank', 'noopener'))
        if (x?.arxiv && /^[\w./-]+$/.test(x.arxiv))
          button('arXiv ↗', () => window.open('https://arxiv.org/abs/' + x.arxiv, '_blank', 'noopener'))
      }
    document.body.append(el)
    const b = n.getBoundingClientRect()
    el.style.left = Math.max(6, Math.min(b.left, innerWidth - el.offsetWidth - 8)) + 'px'
    el.style.top =
      (b.bottom + el.offsetHeight + 10 < innerHeight
        ? b.bottom + 4
        : Math.max(4, b.top - el.offsetHeight - 4)) + 'px'
    if (el.classList.contains('object-card')) {
      const roomBelow = innerHeight - b.bottom - 12,
        roomAbove = b.top - 12
      const below = roomBelow >= roomAbove
      el.style.maxHeight = Math.max(100, Math.max(roomBelow, roomAbove)) + 'px'
      el.style.top = below ? b.bottom + 4 + 'px' : 'auto'
      if (!below) el.style.bottom = innerHeight - b.top + 4 + 'px'
    }
    el.onmouseenter = () => clearTimeout(timer)
    el.onmouseleave = close
  }
  document.addEventListener('mouseover', (e) => {
    const n = target(e)
    if (!n || n.contains(e.relatedTarget as Node | null)) return
    close()
    timer = window.setTimeout(() => show(n), 32)
  })
  document.addEventListener('mouseout', (e) => {
    const n = target(e)
    if (!n || n.contains(e.relatedTarget as Node | null)) return
    clearTimeout(timer)
    timer = window.setTimeout(close, 180)
  })
  document.addEventListener(
    'scroll',
    (e) => {
      if (!expanded.open && !card?.contains(e.target as Node)) close()
    },
    true,
  )
  document.addEventListener(
    'mousedown',
    (e) => {
      if (expanded.open || card?.contains(e.target as Node)) return
      const n = target(e)
      close()
      const editor = getView()
      if (
        !n &&
        objects &&
        e.button === 0 &&
        (e.ctrlKey || e.metaKey) &&
        e.target instanceof Element &&
        e.target.closest('.cm-editor.source') === editor.dom
      ) {
        const pos = editor.posAtCoords({ x: e.clientX, y: e.clientY })
        if (pos === null) return
        const line = editor.state.doc.lineAt(pos)
        for (const m of line.text.matchAll(
          /\\(eqref|ref|[Cc]ref|autoref|nameref|pageref|subref)\*?\s*\{([^{}]+)\}/g,
        )) {
          const start = line.from + m.index
          if (pos < start || pos > start + m[0].length) continue
          const part = pos - start - m[0].indexOf('{') - 1
          const k = /^[cC]ref$/.test(m[1])
            ? m[2].split(',')[m[2].slice(0, Math.max(0, part)).split(',').length - 1]?.trim()
            : m[2].trim()
          if (k && objects.has(k)) {
            e.preventDefault()
            e.stopPropagation()
            jump(objects.get(k), k, true, true)
          }
          return
        }
      }
      if (
        !n ||
        e.button !== 0 ||
        (!e.ctrlKey && !e.metaKey && !n.closest('.tex-preview') && !getView().state.readOnly)
      )
        return
      e.preventDefault()
      e.stopPropagation()
      const [k] = keys(n)
      if (n.dataset.anchor) show(n)
      else if (n.dataset.xref) jump(objects?.get(k), k, true, true)
      else if (n.classList.contains('paper-entry')) jump(citations.get(k)?.[0], k, false)
      else jump(entries.get(k), k, true)
    },
    true,
  )
  window.addEventListener(
    'keydown',
    (e) => {
      if (expanded.open) return
      if (e.key === 'Escape') close()
      if (e.altKey && e.key === 'ArrowLeft' && back.length) {
        e.preventDefault()
        e.stopPropagation()
        close()
        restore(getView(), back.pop()!)
      }
    },
    true,
  )
  document.addEventListener(
    'mousedown',
    (e) => {
      if (
        !(e.target instanceof Element) ||
        e.button !== 0 ||
        expanded.open ||
        e.target.closest('.citation-card')
      )
        return
      const image = e.target.closest<HTMLElement>('.image')
      if (image && image.querySelector('img,canvas') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault()
        e.stopPropagation()
        const content = document.createElement('section')
        const clone = image.cloneNode(true) as HTMLElement
        const canvas = clone.querySelector('canvas')
        if (canvas) canvas.getContext('2d')?.drawImage(image.querySelector('canvas')!, 0, 0)
        content.append(clone)
        zoom(content)
      }
    },
    true,
  )
  window.addEventListener('desk-deactivate', dismiss)
  window.addEventListener('blur', close)
}
