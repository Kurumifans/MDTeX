import test from 'node:test'
import assert from 'node:assert/strict'
import { group, paperModel, joinPaper } from '../src/tex/semantics/paper.ts'
import { numeric } from '../src/tex/semantics/plot.ts'
const one = (main) => paperModel([{ id: 'root', file: 'main', items: [] }], { main }, {}, {})[0].items
const tags = (s) =>
  one(s)
    .map((it) => it.box?.tag)
    .filter(Boolean)
test('nested groups, escaped braces and incomplete input', () => {
  assert.equal(group(' {a{b}\\}c}', 0).value, 'a{b}\\}c')
  assert.equal(group('{x', 0), undefined)
})
test('metadata and nested text macros leave the source intact', () => {
  const main = String.raw`\newcommand{\term}[1]{\textbf{#1}}\title{A \term{test}}\author{A}\begin{document}\maketitle 中文 \textit{a $x$}\end{document}`
  const items = one(main)
  assert.ok(items.some((it) => it.box?.tag === 'front'))
  assert.match(JSON.stringify(items), /"tag":"b"/)
  assert.ok(items.some((it) => main.slice(it.from, it.to) === '\\textit{a $x$}'))
  assert.ok(items.every((it, i) => it.from >= (items[i - 1]?.to ?? 0) && it.to <= main.length))
})
test('nested spans and math inside a table', () => {
  const table = one(
    '\\begin{tabular}{ccc}\\multirow{2}{*}{A}&\\multicolumn{2}{c}{$x$}\\\\ &b&c\\end{tabular}',
  )[0].box
  assert.equal(table.parts[0].parts[0].rows, 2)
  assert.equal(table.parts[0].parts[1].span, 2)
  assert.equal(table.parts[1].parts.length, 2)
  assert.match(JSON.stringify(table), /"kind":"inline"/)
})
test('unresolved references and recursive definitions stay inspectable', () => {
  assert.deepEqual(tags('\\ref{missing}'), ['unresolved'])
  assert.ok(JSON.stringify(one('\\newcommand{\\xx}{\\yy}\\newcommand{\\yy}{\\xx}\\xx')).includes('xx'))
})
test('theorem, algorithm and drawing content', () => {
  const parts = tags(
    '\\begin{theorem}X\\end{theorem}\\State{a}\\begin{tikzpicture}\\draw (0,0)--(1,1);\\end{tikzpicture}',
  )
  assert.deepEqual(parts, ['subhead', 'step', 'tikz'])
})
test('read-only projection remaps repeated chapters without changing source offsets', () => {
  const child = { id: 'c', file: 'chapter', items: [{ kind: 'heading', from: 0, to: 2 }] }
  const root = {
    id: 'r',
    file: 'main',
    items: [
      { kind: 'child', from: 1, to: 2, value: 'c' },
      { kind: 'child', from: 2, to: 3, value: 'c' },
      { kind: 'inline', from: 3, to: 4 },
    ],
  }
  const { doc, items, anchors } = joinPaper([root, child], { main: 'r12x', chapter: '中文' })
  assert.equal(doc, 'r\n中文\n\n中文\nx')
  assert.deepEqual(
    items.map((it) => doc.slice(it.from, it.to)),
    ['中文', '中文', 'x'],
  )
  assert.equal(anchors.at(-1).delta + 3, doc.indexOf('x'))
  assert.equal(child.items[0].from, 0)
})
test('plot arithmetic is bounded and rejects scripting', () => {
  assert.equal(numeric('2^3^2')(0), 512)
  assert.equal(numeric('\\curve{3}', { '\\curve': '#1*x^2' })(2), 12)
  assert.throws(() => numeric('window.alert(1)'))
  assert.throws(() => numeric('('.repeat(60) + '1' + ')'.repeat(60)))
})

test('REVTeX bibliography ignores definition scaffolding but preserves journal and author', () => {
  const text =
    '\\begin{thebibliography}{1}\\makeatletter\\providecommand\\bibinfo[0]{\\@secondoftwo}\\bibitem{ref}\\bibinfo{author}{A. Name}\\bibinfo{journal}{Letters}\\BibitemShut{Stop}\\end{thebibliography}'
  const result = JSON.stringify(one(text))
  assert.match(result, /A\. Name/)
  assert.match(result, /Letters/)
  assert.doesNotMatch(result, /secondoftwo/)
})
test('pgfimage is an image and the reference list uses selectable lines', () => {
  assert.equal(one('\\pgfimage[width=2cm]{diagram.pdf}')[0].kind, 'image')
  const entries = Array.from({ length: 12 }, (_, n) => ({ tag: 'entry', text: 'Entry ' + n }))
  const joined = joinPaper(
    [
      {
        id: 0,
        file: 'f',
        items: [{ from: 0, to: 1, kind: 'rich', box: { tag: 'bibliography', parts: entries } }],
      },
    ],
    { f: 'x' },
  )
  assert.ok(joined.doc.endsWith('Entry 11\n'))
  assert.equal(joined.items.length, 1)
})
test('a table strut adds no visible text and preserves its argument and inline math', () => {
  const table = one(String.raw`\begin{tabular}{c}\parbox[t]{0.16\textwidth}{\raggedright Result $x$\strut}\end{tabular}`)[0].box
  const cells = JSON.stringify(table)
  assert.match(cells, /Result/)
  assert.match(cells, /"kind":"inline"/)
  assert.doesNotMatch(cells, /\\strut/)
})
