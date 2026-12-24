import type { Box } from '../../tex/semantics/paper'
import type { Item } from '../../tex/semantics/analyze'
import { drawTikz } from './tikzPreview'
import './paper.css'

const tags = new Set(['b', 'i', 'span', 's', 'u', 'sub', 'sup', 'code', 'pre', 'table', 'tr', 'td'])
const colors: Record<string, string> = {
  red: '#dc5050',
  blue: '#488ce2',
  green: '#299962',
  purple: '#af72cf',
  orange: '#db8124',
  gray: '#888',
  black: 'var(--ui-text)',
  white: 'var(--ui-surface)',
}
export function drawBox(box: Box, token: (item: Item) => HTMLElement): HTMLElement {
  const { tag, parts = [], text } = box
  if (box.token) {
    const el = token(box.token)
    if (box.token.macros) el.classList.add('rich-math')
    if (box.width) el.style.width = box.width * 100 + '%'
    return el
  }
  if (tag === 'tikz') return drawTikz(text ?? '', box.macros)
  const el = document.createElement(tags.has(tag) ? tag : 'span')
  el.className = 'paper-' + (tag.startsWith('color-') ? 'color' : tag)
  if (tag.startsWith('color-') && Object.hasOwn(colors, tag.slice(6))) el.style.color = colors[tag.slice(6)]
  if (box.keys) {
    if (tag === 'ref' || tag === 'unresolved') el.dataset.xref = JSON.stringify(box.keys)
    else el.dataset.cites = JSON.stringify(box.keys)
  }
  if (box.bottom) el.style.borderBottom = '1.5px solid'
  if (box.ruled) el.classList.add('ruled')
  if (box.raised) el.classList.add('raised')
  if (box.note) el.title = box.note
  if (box.width) el.style.width = box.width * 100 + '%'
  if (el instanceof HTMLTableCellElement) {
    if (box.align) el.style.textAlign = box.align
    if (box.vertical) el.style.verticalAlign = box.vertical
    if (box.size) el.style.width = box.size
    if (box.line) el.style.borderLeft = '1px solid'
    if (box.endLine) el.style.borderRight = '1px solid'
    if (box.rule) el.style.borderTop = box.rule
    if (box.numeric) el.classList.add('numeric')
    el.colSpan = box.span ?? 1
    el.rowSpan = box.rows ?? 1
  }
  if (tag === 'contents' || tag === 'bibliography') {
    const label = document.createElement('strong')
    label.textContent = tag === 'contents' ? 'Contents' : 'References'
    el.append(label)
  }
  if (tag === 'footnote') el.append('〔' + text + ' ')
  else if (text && tag === 'entry') {
    const label = text.match(/^(?:\[[^\]]+\]|\d+\.) /)?.[0] ?? ''
    const number = document.createElement('span')
    number.className = 'paper-bibkey'
    number.textContent = label
    el.append(number)
    let rest = text.slice(label.length)
    for (const [field, element] of [
      [box.journal, 'i'],
      [box.volume, 'b'],
    ] as const) {
      if (!field) continue
      const p =
        element === 'b' && /^\d+$/.test(field)
          ? rest.search(new RegExp('\\b' + field + '\\b'))
          : rest.lastIndexOf(field)
      if (p < 0) continue
      const span = document.createElement(element)
      span.textContent = field
      el.append(rest.slice(0, p), span)
      rest = rest.slice(p + field.length)
    }
    el.append(rest)
  } else if (text) el.append(text)
  for (const part of parts) {
    if (part.tag === 'text') el.append(part.text ?? '')
    else el.append(drawBox(part, token))
  }
  if (tag === 'footnote') el.append('〕')
  if (tag === 'table') {
    const wrapper = document.createElement('div')
    wrapper.className = 'paper-grid'
    const numeric = el.querySelectorAll<HTMLTableCellElement>('td.numeric')
    const digits = new Map<number, number>()
    for (const cell of numeric) {
      const col = cell.cellIndex
      digits.set(col, Math.max(digits.get(col) ?? 0, cell.textContent?.split('.')[1]?.length ?? 0))
    }
    for (const cell of numeric) {
      if (!/^-?\d+(?:\.\d+)?$/.test(cell.textContent ?? '')) continue
      const col = cell.cellIndex
      const frac = (cell.textContent ?? '').split('.')[1]?.length ?? 0
      const max = digits.get(col) ?? 0
      if (max > frac) cell.style.paddingRight = 'calc(.65em + ' + (max - frac + (frac ? 0 : 0.5)) + 'ch)'
    }
    wrapper.append(el)
    return wrapper
  }
  return el
}
