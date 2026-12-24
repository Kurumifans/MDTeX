import { referenceCompletion } from './referenceUI'
import { bindRenderedText, editingAfter, localEdit, localEditing } from '../../lib/localEditing'
import { drawBox } from './paperView'
import { EditorSelection, EditorState, StateEffect, StateField, RangeSetBuilder } from '@codemirror/state'
import { search, searchKeymap } from '@codemirror/search'
import { keymap } from '@codemirror/view'
import { Decoration, EditorView, WidgetType } from '@codemirror/view'
import { renderMathCached } from '../../lib/mathRenderCache'
import { graphic } from './media'
import type { Item } from '../../tex/semantics/analyze'
export const publish = StateEffect.define<Item[]>()
export const writing = StateEffect.define<boolean>()
export const reading = StateEffect.define<boolean>()
// Block replacements can shift line geometry between mousedown and focus.
// Pin the DOM text hit before CodeMirror unfolds the old selection.
export const controls = [
  referenceCompletion,
  localEditing,
  EditorView.mouseSelectionStyle.of((view, start) => {
    if (start.button !== 0 || start.detail > 1 || !view.state.field(projection).enabled) return null
    function hit(e: MouseEvent) {
      const r = view.dom.ownerDocument.caretRangeFromPoint(e.clientX, e.clientY)
      const parent = r?.startContainer.parentElement
      if (
        !r ||
        r.startContainer.nodeType !== 3 ||
        !parent?.classList.contains('cm-line') ||
        parent.closest('.cm-content') !== view.contentDOM
      )
        return null
      return view.posAtDOM(r.startContainer, r.startOffset)
    }
    const initial = hit(start)
    if (initial === null) return null
    let anchor = initial,
      original = view.state.selection
    return {
      get(event, extend, multiple) {
        const head =
          event.clientX === start.clientX && event.clientY === start.clientY
            ? anchor
            : (hit(event) ?? view.posAtCoords({ x: event.clientX, y: event.clientY }, false))
        const range = EditorSelection.range(extend ? original.main.anchor : anchor, head)
        return multiple ? original.addRange(range) : EditorSelection.create([range])
      },
      update(update) {
        if (update.docChanged) {
          anchor = update.changes.mapPos(anchor)
          original = original.map(update.changes)
        }
      },
    }
  }),
  search({ top: true }),
  keymap.of(searchKeymap),
  StateField.define<boolean>({
    create: () => false,
    update: (value, tr) => tr.effects.find((e) => e.is(reading))?.value ?? value,
    provide: (f) => [EditorState.readOnly.from(f), EditorView.editable.from(f, (v) => !v)],
  }),
  EditorState.transactionFilter.of((tr) => {
    if (!tr.docChanged) return tr
    if (tr.startState.readOnly) return []
    const display = tr.startState.field(projection)
    if (!display.enabled) return tr
    let blocked = false
    tr.changes.iterChangedRanges((a, b) => {
      if (display.items.some((i) => i.kind === 'child' && a < i.to && b > i.from)) blocked = true
    })
    if (blocked) window.dispatchEvent(new Event('cross-file-rejected'))
    return blocked ? [] : tr
  }),
]

export const embedded = new Map<
  string,
  { mount: (host: HTMLElement) => void; unmount: (host: HTMLElement) => void }
>()
// Macro tables are immutable and shared by a snapshot's many equations.
const compared = new WeakMap<object, WeakMap<object, boolean>>()
function sameMacros(a: Item['macros'], b: Item['macros']) {
  if (a === b) return true
  if (!a || !b) return false
  const row = compared.get(a) ?? new WeakMap<object, boolean>()
  compared.set(a, row)
  if (!row.has(b)) row.set(b, JSON.stringify(a) === JSON.stringify(b))
  return row.get(b)!
}
import { diagrams } from '../../tex/semantics/diagram'
import { diagramView } from './diagramView'
const dispose = new WeakMap<HTMLElement, () => void>()
export function disposeDiagram(node: HTMLElement) {
  dispose.get(node)?.()
  dispose.delete(node)
}
export const expandPreamble = StateEffect.define<boolean>()
export class Token extends WidgetType {
  item: Item
  constructor(item: Item) {
    super()
    this.item = item
  }
  eq(other: Token) {
    const x = this.item,
      y = other.item
    return (
      x.kind === y.kind &&
      x.floatAlign === y.floatAlign &&
      x.anchors?.join('\0') === y.anchors?.join('\0') &&
      (x.kind !== 'image' || JSON.stringify(x.graphic) === JSON.stringify(y.graphic)) &&
      (x.kind !== 'rich' || JSON.stringify(x.box) === JSON.stringify(y.box)) &&
      x.raw === y.raw &&
      x.key === y.key &&
      x.target?.id === y.target?.id &&
      x.target?.at === y.target?.at &&
      x.detail === y.detail &&
      x.value === y.value &&
      sameMacros(x.macros, y.macros)
    )
  }
  destroy(node: HTMLElement) {
    disposeDiagram(node)
    node.querySelectorAll<HTMLElement>('.rich-math').forEach(disposeDiagram)
    if (this.item.kind === 'child') embedded.get(this.item.value)?.unmount(node)
  }
  toDOM(view: EditorView, nested = false): HTMLElement {
    if (this.item.box) {
      const root = drawBox(this.item.box, (item) => new Token(item).toDOM(view, true))
      if (this.item.anchors) root.dataset.anchor = JSON.stringify(this.item.anchors)
      if (this.item.floatAlign) root.dataset.floatAlign = this.item.floatAlign
      this.bind(root, view)
      return root
    }
    if (this.item.kind === 'child') {
      const host = document.createElement('section')
      host.className = 'embedded'
      embedded.get(this.item.value)?.mount(host)
      return host
    }
    const { kind, macros, value } = this.item
    const node = document.createElement(kind === 'block' || kind === 'heading' ? 'div' : 'span')
    node.className = kind === 'block' ? 'math-block' : kind
    if (this.item.floatAlign) node.dataset.floatAlign = this.item.floatAlign
    if (this.item.detail) node.title = this.item.detail
    if (this.item.anchors) node.dataset.anchor = JSON.stringify(this.item.anchors)
    if (kind === 'ref' && this.item.key && this.item.target)
      node.dataset.xref = JSON.stringify([this.item.key])
    if (kind === 'image') graphic(node, value, this.item.graphic)
    else if (kind === 'table') {
      const table = document.createElement('table')
      for (const row of JSON.parse(value)) {
        const tr = table.insertRow()
        for (const text of row) tr.insertCell().textContent = text
      }
      node.append(table)
    } else if (macros) {
      try {
        const tag =
          kind === 'block' && !/\\begin\{(?:align|gather)/.test(value)
            ? /\\tag(\*?)\{([\dA-Za-z. :()-]+)\}$/.exec(value)
            : null
        const render = (tex: string, displayMode = false) =>
          renderMathCached(tex, {
            displayMode,
            throwOnError: true,
            trust: false,
            maxSize: 50,
            maxExpand: 500,
            macros: { ...macros },
          })
        const model = diagrams(value, render)
        if (model) {
          const cleanups = model.map((part) => diagramView(node, part))
          dispose.set(node, () => cleanups.forEach((fn) => fn()))
        } else node.innerHTML = render(tag ? value.slice(0, tag.index) : value, kind === 'block')
        if (tag && !model) {
          const number = document.createElement('span')
          number.className = 'eqnum'
          number.textContent = tag[1] ? tag[2] : '(' + tag[2] + ')'
          node.append(number)
        }
        if (this.item.detail?.includes('近似')) node.classList.add('approximate')
      } catch (error) {
        node.title = String(error)
        node.textContent = this.item.raw ?? value
        node.className = 'issue'
      }
    } else node.textContent = value
    if (kind === 'block' && this.item.rowNumbers && this.item.anchors) {
      for (const tag of node.querySelectorAll<HTMLElement>('.tag .mord.text')) {
        const value = tag.textContent?.trim().replace(/^\(|\)$/g, '')
        if (!value) continue
        const keys = this.item.anchors.filter((_, i) => this.item.rowNumbers?.[i] === value)
        if (keys.length) tag.dataset.anchor = JSON.stringify(keys)
      }
    }
    if (this.item.target) node.title = 'Ctrl + 点击定位引用来源'
    node.onmousedown = (e) => {
      if ((e.ctrlKey || e.metaKey) && this.item.target) {
        e.preventDefault()
        window.dispatchEvent(new CustomEvent('native-jump', { detail: this.item.target }))
        return
      }
    }
    if (!nested && kind !== 'hidden') this.bind(node, view)
    return node
  }
  private bind(node: HTMLElement, view: EditorView) {
    if (view.dom.classList.contains('tex-preview')) return
    const { from, to, kind, raw } = this.item
    bindRenderedText(node, view, to - from, raw?.startsWith('$') ? 1 : 0, ({ anchor }) => {
      view.dispatch({
        selection: { anchor },
        effects: [localEdit.of(true), expandPreamble.of(kind === 'meta')],
        scrollIntoView: true,
      })
      view.focus()
    })
  }
}

type Display = {
  items: Item[]
  enabled: boolean
  expanded: boolean
  focused: boolean
  decos: ReturnType<RangeSetBuilder<Decoration>['finish']>
}
export const projection = StateField.define<Display>({
  create: () => ({ items: [], enabled: true, focused: false, expanded: false, decos: Decoration.none }),
  update(prev, tr) {
    let { items, enabled, focused, expanded } = prev
    if (tr.docChanged) {
      items = items.flatMap((item) => {
        if (tr.changes.touchesRange(item.from, item.to)) return []
        const from = tr.changes.mapPos(item.from, 1),
          to = tr.changes.mapPos(item.to, -1)
        return to > from ? [{ ...item, from, to }] : []
      })
    }
    for (const effect of tr.effects) {
      if (effect.is(publish)) items = effect.value
      if (effect.is(expandPreamble)) expanded = effect.value
      if (effect.is(writing)) {
        enabled = effect.value
        expanded = false
      }
    }
    focused = enabled && !tr.effects.some((e) => e.is(writing)) && editingAfter(tr, focused)
    if (!focused && !tr.effects.some((e) => e.is(expandPreamble))) expanded = false
    if (
      !tr.docChanged &&
      !tr.selection &&
      items === prev.items &&
      enabled === prev.enabled &&
      expanded === prev.expanded &&
      focused === prev.focused
    )
      return prev
    const builder = new RangeSetBuilder<Decoration>()
    let last = 0
    if (enabled)
      for (let i = 0; i < items.length; i++) {
        const item = items[i]
        const { from, to, kind } = item
        if (from < last || to <= from || to > tr.newDoc.length || (kind === 'meta' && expanded)) continue
        if (
          focused &&
          !tr.state.readOnly &&
          kind !== 'child' &&
          tr.newSelection.ranges.some((s) =>
            s.empty
              ? s.from >= from &&
                (s.from < to || (s.from === to && kind !== 'hidden' && items[i + 1]?.from !== to))
              : s.from < to && s.to > from,
          )
        )
          continue
        const block =
          (!!item.block && tr.newDoc.lineAt(from).from === from) ||
          kind === 'child' ||
          (['block', 'heading', 'meta', 'image', 'table', 'title'].includes(kind) &&
            tr.newDoc.lineAt(from).from === from)
        builder.add(from, to, Decoration.replace({ block, widget: new Token(item) }))
        last = to
      }
    return { items, enabled, focused, expanded, decos: builder.finish() }
  },
  provide: (f) => [
    EditorView.decorations.from(f, (v) => v.decos),
    EditorView.editorAttributes.from(f, (v) => ({ class: v.enabled && !v.focused ? 'rendered-idle' : '' })),
  ],
})
