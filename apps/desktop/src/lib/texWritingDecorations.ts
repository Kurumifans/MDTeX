import { RangeSetBuilder, type EditorState, type Text } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'
import { parseTexDocumentSource } from './texDocumentAdapter'
import { renderMarkdown } from './renderMarkdown'

type Resources = {
  bibliographyFiles: readonly MdtexResolvedTextFile[]
  cslFile: MdtexResolvedTextFile | null | undefined
  assetBasePath: string | null
}
type Block = { from: number; to: number; html: string }
type Snapshot = { resources: Resources; blocks: Block[] }
const snapshots = new WeakMap<Text, Snapshot>()

// Render the whole semantic document once, then associate its output with the
// ORIGINAL TeX ranges. Never convert rendered Markdown back into saved TeX.
function getBlocks(state: EditorState, resources: Resources): Block[] {
  const cached = snapshots.get(state.doc)
  if (cached && cached.resources.bibliographyFiles === resources.bibliographyFiles &&
      cached.resources.cslFile === resources.cslFile &&
      cached.resources.assetBasePath === resources.assetBasePath) return cached.blocks

  const source = state.doc.toString()
  const parsed = parseTexDocumentSource(source)
  const rendered = renderMarkdown({
    parsedDocument: parsed,
    documentPath: resources.assetBasePath,
    bibliographyFiles: [...resources.bibliographyFiles],
    cslFile: resources.cslFile,
  })
  const root = document.createElement('div')
  root.innerHTML = rendered.html
  const markers = [...root.querySelectorAll('mdtex-anchor')]
  const anchors = new Map(parsed.previewAnchors?.map(anchor => [anchor.id, anchor]))
  const blocks: Block[] = []
  for (let index = 0; index < markers.length; index++) {
    const marker = markers[index]
    const anchor = anchors.get(marker.getAttribute('data-source-anchor') ?? '')
    if (!anchor || anchor.sourceLineStart < 1 || anchor.sourceLineEnd > state.doc.lines) continue
    let from = state.doc.line(anchor.sourceLineStart).from
    let to = state.doc.line(anchor.sourceLineEnd).to
    if (from >= to) continue
    // The adapter's synthetic title anchor points to begin{document}. Map it
    // back to the actual title command (including multiline/nested braces).
    if (anchor.summary === 'Document title') {
      const title = /(?:^|\n)[ \t]*\\title\s*\{/.exec(source)
      if (title) {
        const opening = title.index + title[0].lastIndexOf('{')
        let depth = 1
        let end = opening + 1
        for (; end < source.length && depth; end++) {
          if (source[end] === '\\') { end++; continue }
          if (source[end] === '{') depth++
          if (source[end] === '}') depth--
        }
        if (!depth) {
          from = state.doc.lineAt(opening).from
          to = state.doc.lineAt(end - 1).to
        }
      }
    }

    const range = document.createRange()
    range.setStartAfter(marker)
    if (markers[index + 1]) range.setEndBefore(markers[index + 1])
    else range.setEnd(root, root.childNodes.length)
    const container = document.createElement('div')
    container.append(range.cloneContents())
    for (const paragraph of container.querySelectorAll('p')) {
      if (!paragraph.textContent?.trim() && paragraph.childElementCount === 0) paragraph.remove()
    }
    const html = container.innerHTML
    blocks.push({ from, to, html })
  }
  blocks.sort((a, b) => a.from - b.from || b.to - a.to)
  const merged: Block[] = []
  for (const block of blocks) {
    const previous = merged.at(-1)
    if (previous && block.from <= previous.to) {
      previous.to = Math.max(previous.to, block.to)
      previous.html += block.html
    } else merged.push({ ...block })
  }
  // Commands intentionally omitted by the adapter (authors, maketitle, comments,
  // end{document}) still need an editable representation in the writing surface.
  const complete: Block[] = []
  function addSourceGap(firstLine: number, lastLine: number) {
    while (firstLine <= lastLine && !state.doc.line(firstLine).text.trim()) firstLine++
    while (lastLine >= firstLine && !state.doc.line(lastLine).text.trim()) lastLine--
    if (firstLine > lastLine) return
    const summary = document.createElement('mdtex-raw-block')
    summary.textContent = `LaTeX · ${firstLine}–${lastLine}`
    complete.push({ from: state.doc.line(firstLine).from, to: state.doc.line(lastLine).to, html: summary.outerHTML })
  }
  let nextLine = 1
  for (const block of merged) {
    addSourceGap(nextLine, state.doc.lineAt(block.from).number - 1)
    complete.push(block)
    nextLine = state.doc.lineAt(block.to).number + 1
  }
  addSourceGap(nextLine, state.doc.lines)
  snapshots.set(state.doc, { resources, blocks: complete })
  return complete
}

class TexBlockWidget extends WidgetType {
  readonly block: Block
  readonly basePath: string | null
  constructor(block: Block, basePath: string | null) {
    super()
    this.block = block
    this.basePath = basePath
  }
  eq(other: TexBlockWidget) {
    return this.block.from === other.block.from && this.block.to === other.block.to &&
      this.block.html === other.block.html && this.basePath === other.basePath
  }
  toDOM(view: EditorView) {
    const node = document.createElement('div')
    node.className = 'mdtex-tex-writing-block markdown-body'
    node.innerHTML = this.block.html
    node.title = document.documentElement.lang.startsWith('zh') ? '点击编辑 LaTeX' : 'Click to edit LaTeX'
    node.addEventListener('mousedown', event => {
      if (event.button !== 0) return
      event.preventDefault()
      view.dispatch({ selection: { anchor: this.block.from }, scrollIntoView: true })
      view.focus()
    })
    if (node.querySelector('.mdtex-pdf-preview')) {
      void import('./pdfFigurePreview').then(({ hydratePdfFigurePreviews }) => {
        if (node.isConnected) hydratePdfFigurePreviews({ root: node, documentPath: this.basePath })
      })
    }
    return node
  }
  ignoreEvent() { return true }
}

export function buildTexWritingDecorations(
  state: EditorState,
  resources: Resources,
  focused: boolean,
): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>()
  for (const block of getBlocks(state, resources)) {
    const editing = focused && state.selection.ranges.some(selection =>
      selection.from <= block.to && selection.to >= block.from)
    if (!editing) builder.add(block.from, block.to, Decoration.replace({
      block: true,
      widget: new TexBlockWidget(block, resources.assetBasePath),
    }))
  }
  return builder.finish()
}
