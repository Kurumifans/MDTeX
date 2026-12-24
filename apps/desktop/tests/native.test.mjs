import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Language, Parser } from 'web-tree-sitter'
import { EditorState } from '@codemirror/state'
import { history, undo, redo } from '@codemirror/commands'
import katex from 'katex'
import { decode, serialize, lineHistory, endings, FileSession } from '../src/document/fileSession.ts'
import { SyntaxBuffer } from '../src/tex/syntax/buffer.ts'
import { analyze, analyzeProject } from '../src/tex/semantics/analyze.ts'
await Parser.init()
const parser = new Parser()
parser.setLanguage(
  await Language.load(
    readFileSync(new URL(import.meta.resolve('@lumis-sh/wasm-latex/tree-sitter-latex.wasm'))),
  ),
)
const source = decode(
  readFileSync(new URL('fixtures/native/numbering.tex', import.meta.url), 'utf8'),
).text
test('original line endings, BOM and undo', () => {
  const original = '\ufeff甲😀\r\nbeta\ngamma\rend'
  const d = decode(original)
  let state = EditorState.create({ doc: d.text, extensions: [history(), lineHistory(d.endings)] })
  const target = {
    get state() {
      return state
    },
    dispatch(tr) {
      state = tr.state
    },
  }
  const raw = () => serialize(state.doc, state.field(endings), d.bom)
  assert.equal(raw(), original)
  state = state.update({ changes: { from: 3, to: 9, insert: 'X' } }).state
  assert.equal(raw(), '\ufeff甲😀Xgamma\rend')
  undo(target)
  assert.equal(raw(), original)
  redo(target)
  assert.equal(raw(), '\ufeff甲😀Xgamma\rend')
})
test('save acknowledgement keeps later edits dirty and failure preserves baseline', async () => {
  const file = new FileSession('old')
  file.revision++
  const save = file.save('new', async () => {})
  file.revision++
  await save
  assert.equal(file.saved, 1)
  await assert.rejects(
    file.save('later', async () => {
      throw Error()
    }),
  )
  assert.equal(file.baseline, 'new')
})
test('numbering, suppressed row, excluded branch and real KaTeX rendering', () => {
  const tree = parser.parse(source)
  const r = analyze(tree, source)
  assert.deepEqual({ ...r.labels }, { 'sec:r': '1', 'eq:c': '2', 'eq:x': '3', 'eq:y': '4' })
  assert.equal(r.items.find((x) => x.kind === 'ref').value, '(4)')
  assert.deepEqual(r.issues, [])
  for (const item of r.items.filter((x) => x.macros))
    katex.renderToString(item.value, {
      displayMode: item.kind === 'block',
      macros: item.macros,
      throwOnError: true,
    })
  tree.delete()
})
test('reject stale bases, apply edits in UTF-16 and compare full semantics', () => {
  const b = new SyntaxBuffer(parser)
  b.update({ epoch: 1, version: 0, full: source })
  assert.equal(b.update({ epoch: 1, base: 1, version: 2, changes: [] }), null)
  const i = source.indexOf('Before')
  const tree = b.update({
    epoch: 1,
    base: 0,
    version: 1,
    changes: [{ from: i, to: i, insert: '中😀\n\\begin{equation}a=b\\end{equation}\n' }],
  })
  const expected = parser.parse(b.source)
  assert.deepEqual(analyze(tree, b.source), analyze(expected, b.source))
  assert.equal(analyze(tree, b.source).labels['eq:y'], '5')
  expected.delete()
  b.close()
})
test('repeated files share their draft, not counters or source locations', () => {
  const files = new Map()
  function set(name, source) {
    files.get(name)?.tree.delete()
    files.set(name, { source, tree: parser.parse(source) })
  }
  for (const name of ['main', 'part', 'shared'])
    set(name, readFileSync(new URL('fixtures/native/' + name + '.tex', import.meta.url), 'utf8'))
  const run = () => analyzeProject('main', files, (_, command) => /\\input\{(\w+)\}/.exec(command)?.[1])
  const r = run()
  assert.deepEqual(r.issues, [])
  assert.equal(r.items.find((x) => x.kind === 'ref').value, '1')
  assert.deepEqual(
    r.occurrences.map((o) => o.file),
    ['main', 'part', 'shared', 'shared'],
  )
  assert.match(r.occurrences[2].items[0].value, /\\tag\{2\}/)
  assert.match(r.occurrences[3].items[0].value, /\\tag\{3\}/)
  assert.notEqual(r.occurrences[2].from, r.occurrences[3].from)
  set('part', '\\begin{equation}a=b\\end{equation}\n' + files.get('part').source)
  assert.equal(run().items.find((x) => x.kind === 'ref').value, '2')
  set('shared', '\\input{main}')
  assert.equal(run().issues.length, 2)
  for (const f of files.values()) f.tree.delete()
})
function inspect(source) {
  const tree = parser.parse(source)
  try {
    return analyze(tree, source)
  } finally {
    tree.delete()
  }
}
test('math operators, nested heading and eqnarray labels survive syntax recovery', () => {
  const r = inspect(String.raw`\newcommand\cA{\mathcal{A}}
\DeclareMathOperator{\Alg}{Alg}
\section{A}
\subsection{Proof \texorpdfstring{\eqref{eq:x}}{X}}\label{s:x}
\begin{eqnarray}\label{eq:x}
\Alg(\cA)&=&X\nonumber\\
&=&Y
\end{eqnarray}
\ref{s:x} \eqref{eq:x}`)
  assert.equal(r.labels['s:x'], '1.1')
  assert.equal(r.labels['eq:x'], '1')
  const block = r.items.find((i) => i.kind === 'block')
  katex.renderToString(block.value, { displayMode: true, macros: block.macros })
})
test('float with placement option keeps caption math and resolves label', () => {
  const r = inspect(String.raw`\begin{figure}[!h]
\includegraphics{x}
\caption{Value $x$}
\label{fig:x}
\end{figure}
\ref{fig:x}`)
  assert.equal(r.labels['fig:x'], '1')
  assert.ok(r.items.some((i) => i.kind === 'inline' && i.value === 'x'))
  assert.ok(r.items.every((x, i, a) => !i || a[i - 1].to <= x.from))
})
test('counter resets at section boundaries, simple tabular keeps cells', () => {
  const r = inspect(String.raw`\numberwithin{equation}{section}
\section{One}
\begin{equation}x\label{a}\end{equation}
\section{Two}
\begin{equation}y\label{b}\end{equation}
\begin{tabular}{lc}A & B\\C & D\end{tabular}`)
  assert.deepEqual({ ...r.labels }, { a: '1.1', b: '2.1' })
  assert.deepEqual(JSON.parse(r.items.find((x) => x.kind === 'table').value), [
    ['A', 'B'],
    ['C', 'D'],
  ])
})
test('consecutive mutations, delimiter recovery, rename, undo and incremental oracle', () => {
  const b = new SyntaxBuffer(parser)
  b.update({ epoch: 1, version: 0, full: source })
  let n = 0
  function patch(from, to, insert) {
    const expected = b.source.slice(0, from) + insert + b.source.slice(to)
    const tree = b.update({ epoch: 1, version: n + 1, base: n++, changes: [{ from, to, insert }] })
    const full = parser.parse(expected)
    try {
      assert.equal(b.source, expected)
      const r = analyze(tree, expected)
      assert.deepEqual(r, analyze(full, expected))
      return r
    } finally {
      full.delete()
    }
  }
  const p = source.indexOf('middle') + 2
  for (let j = 0; j < 12; j++) {
    patch(p, p, '中😀')
    patch(p, p + 3, '')
  }
  const label = source.indexOf('eq:x')
  assert.equal(patch(label, label + 4, 'eq:z').labels['eq:x'], undefined)
  patch(label, label + 4, 'eq:x')
  const end = source.indexOf('$ middle')
  patch(end, end + 1, '')
  patch(end, end, '$')
  assert.equal(b.source, source)
  b.close()
})
test('simple def and conditional math macros', () => {
  const r = inspect(
    '\\def\\rH{\\mathrm{H}}\n\\newcommand{\\tauX }{\\ifmmode x \\else $x$ \\fi}\n$\\tauX+\\rH$',
  )
  const item = r.items.find((x) => x.kind === 'inline')
  assert.ok(katex.renderToString(item.value, { macros: item.macros }).includes('katex'))
})
test('shared theorem counter follows section, proof is unnumbered, lists retain text', () => {
  const r = inspect(
    '\\newtheorem{thm}{Theorem}[section]\n\\newtheorem{lem}[thm]{Lemma}\n\\section{A}\n\\begin{thm}\\label{t}Hi\\end{thm}\n\\begin{proof}OK\\end{proof}\n\\begin{lem}[Key]\\label{l}Hi\\end{lem}\n\\section{B}\n\\begin{lem}\\label{b}Hi\\end{lem}\n\\begin{enumerate}\\item One\\item Two\\end{enumerate}\n\\href{https://example.org}{Link}',
  )
  assert.deepEqual({ ...r.labels }, { t: '1.1', l: '1.2', b: '2.1' })
  assert.equal(r.items.filter((x) => x.value === '1. ' || x.value === '2. ').length, 2)
  assert.ok(r.items.some((x) => x.value === 'Link'))
})
test('local macro override and optional default stay local', () => {
  const r = inspect(
    '\\newcommand{\\my}[2][x]{#1+#2}\n\\def\\foo{a}\n$\\my{y}$\n{\\def\\foo{b} $\\foo$}\n$\\foo+\\my[z]{w}$',
  )
  const m = r.items.filter((x) => x.kind === 'inline')
  assert.equal(m[1].macros['\\foo'], 'b')
  assert.equal(m[2].macros['\\foo'], 'a')
  assert.equal(m[0].value, '\\my{x}{y}')
  assert.equal(m[2].value, '\\foo+\\my{z}{w}')
})
test('single and paired citation notes keep wording and multiple keys', () => {
  const r = inspect(
    '\\cite[see][for further details, especially on the outcome]{a,b} and \\citep[page 7]{a}',
  )
  const cites = r.items.filter((i) => i.kind === 'citation').map((i) => i.value)
  assert.deepEqual(cites, ['[see a, b, for further details, especially on the outcome]', '[a, page 7]'])
})
test('a diagram input inside a numbered equation remains editable with a traceable label', () => {
  const main = '\\begin{equation}\\label{e}\n\\input{part}.\n\\end{equation}\n\\eqref{e}'
  const files = new Map(
    [
      ['main', main],
      ['part', 'diagram'],
    ].map(([file, source]) => [file, { source, tree: parser.parse(source) }]),
  )
  try {
    const r = analyzeProject('main', files, () => 'part')
    assert.deepEqual(
      r.occurrences.map((x) => x.file),
      ['main', 'part'],
    )
    assert.equal(r.labels.e, '1')
    assert.equal(
      r.items.some((i) => i.kind === 'block'),
      false,
    )
  } finally {
    for (const f of files.values()) f.tree.delete()
  }
})
test('length-controlled math formatting only folds literal arguments', () => {
  const r = inspect(
    '\\newcommand{\\style}[1]{\\StrLen{#1}[\\len]\\ifnum\\len=1 \\mathscr{#1}\\else \\mathrm{#1}\\fi}\n$\\style{Z}+\\style{Ab}+\\style{\\beta}$',
  )
  assert.equal(
    r.items.find((i) => i.kind === 'inline').value,
    '\\mathscr{Z}+\\mathrm{Ab}+\\style{\\beta}',
  )
})
test('recovery nodes do not suppress a valid nested include inside damaged math', () => {
  const main = '\\begin{equation}\\label{eq:diag_rep_s_matrix}\nx=\n\\input{part}.\n\\end{equation}'
  const files = new Map(
    [
      ['main', main],
      ['part', 'diagram'],
    ].map(([file, source]) => [file, { source, tree: parser.parse(source) }]),
  )
  try {
    assert.equal(analyzeProject('main', files, () => 'part').occurrences.length, 2)
  } finally {
    for (const f of files.values()) f.tree.delete()
  }
})
test('heading and caption labels, inherited figure context, chapter reset', () => {
  const r = inspect(String.raw`\documentclass{book}
\begin{document}
\chapter{First\label{c}}
\section{Topic \label{sec:ex}}
\begin{figure}
\caption{Picture\label{fig:a}}
\end{figure}
\begin{table}\caption{Headline}
\vspace{5pt}
\label{t:x}\end{table}
\begin{equation}x\label{e}\end{equation}
\chapter{Two}\label{d}
\begin{equation}y\label{f}\end{equation}
\end{document}`)
  assert.deepEqual(
    { ...r.labels },
    { c: '1', 'sec:ex': '1.1', 'fig:a': '1.1', 't:x': '1.1', e: '1.1', d: '2', f: '2.1' },
  )
})
test('roman enumerate labels, independent algorithms and equation aliases', () => {
  const r = inspect(String.raw`\renewcommand{\theenumi}{\roman{enumi}}
\def\be{\begin{equation}}\def\ee{\end{equation}}
\begin{enumerate}\item\label{x}Text\item \label{y}Data\end{enumerate}
\begin{algorithm}\caption{Steps}\label{alg}\end{algorithm}
\be
a=b\label{A}
\ee
\begin{equation}c=d\label{B}\end{equation}`)
  assert.deepEqual({ ...r.labels }, { x: 'i', y: 'ii', alg: '1', A: '1', B: '2' })
})
test('unsafe legacy formatting does not poison standard math, approximations are explicit', () => {
  const r = inspect(String.raw`\def\text{\RIfM@\expandafter\text@\else\expandafter\mbox\fi}
\usepackage{commath}
$\text{fine}\mbox{ now }\norm{a}$
$\mathds{1} + \sfrac{a}{b}$
$$x\eqno{(1.2)}$$`)
  const m = r.items.filter((x) => x.macros)
  assert.equal(m.length, 3)
  for (const i of m) katex.renderToString(i.value, { macros: i.macros, displayMode: i.kind === 'block' })
  assert.match(m[1].detail, /近似/)
})
test('grouped subequations and labels outside a nested caption respect counter ownership', () => {
  const r = inspect(String.raw`\begin{subequations}\label{s}
\begin{align}x&=y\label{x}\\ y&=z\label{y}\end{align}
\end{subequations}
\begin{equation}u=v\label{v}\end{equation}
\begin{table}\begin{center}\caption{First}\begin{tabular}{cc}a&b\end{tabular}\label{t}\end{center}\end{table}
\begin{figure}\caption{Second} % comment
\label{f}\end{figure}`)
  assert.deepEqual({ ...r.labels }, { s: '1', x: '1a', y: '1b', v: '2', t: '1', f: '1' })
  assert.ok(r.items.every((x, i, a) => !i || a[i - 1].to <= x.from))
})
import { diagram } from '../src/tex/semantics/diagram.ts'
test('diagram edges retain endpoints and unsupported instructions never become HTML', () => {
  const model = diagram(
    String.raw`\begin{tikzcd}A\arrow{r}{f}\arrow{d}&B\\C& D\arrow{l}\end{tikzcd}\tag{2}`,
    (s) => s,
  )
  assert.equal(model.cells.length, 2)
  assert.equal(model.edges.length, 3)
  assert.equal(model.edges[0].label, 'f')
  assert.deepEqual(model.edges[2].to, { row: 1, col: 0 })
  assert.equal(model.tail.trim(), '(2)')
  assert.throws(() => diagram(String.raw`\begin{tikzcd}X\arrow{rr}&Y\end{tikzcd}`, (s) => s))
  assert.throws(() => diagram(String.raw`\begin{tikzcd}X\arrow[unknown]{r}&Y\end{tikzcd}`, (s) => s))
})
test('align retains pending labels until the numbered row and nested tags do not consume numbers', () => {
  const r = inspect(String.raw`\begin{align}\label{a  b}a&=b\nonumber\\&=c\end{align}
\begin{equation}x\tag{$\mathbb{E}$}\end{equation}
\ref{a
b}\begin{equation}y\label{y}\end{equation}`)
  assert.equal(r.labels['a b'], '1')
  assert.equal(r.items.find((x) => x.kind === 'ref').value, '1')
  assert.equal(r.labels.y, '2')
  assert.equal(r.items.filter((x) => x.kind === 'block')[1].value.match(/\\tag/g).length, 1)
})
test('definitions are inert, footnotes own their labels, counter macros increment only once', () => {
  const r = inspect(String.raw`\def\ba#1\ea{\begin{align}#1\end{align}}
\newcommand\numberthis{\addtocounter{equation}{1}\tag{\theequation}}
\begin{equation}x\numberthis\label{first}\end{equation}
\begin{equation}y\label{second}\end{equation}
A\footnote{plain} B\footnote{$z$\label{foot}} \ref{foot}`)
  assert.deepEqual({ ...r.labels }, { first: '1', second: '2', foot: '2' })
  assert.equal(r.items.filter((i) => i.kind === 'block').length, 2)
  assert.ok(!r.items.some((i) => i.value.includes('numberthis')))
  assert.ok(r.items.every((x, i, a) => !i || a[i - 1].to <= x.from))
})
import { diagrams } from '../src/tex/semantics/diagram.ts'
test('adjacent diagrams preserve all content or fall back', () => {
  const d = String.raw`\begin{tikzcd}A\arrow{r}&B\end{tikzcd}`
  assert.equal(diagrams(d + '\\quad ' + d, (x) => x).length, 2)
  assert.throws(() => diagrams(d + ' meaningful ' + d, (x) => x))
})
test('subfigures share a section scoped parent; captionof and alphabetic references have distinct owners', () => {
  const r = inspect(String.raw`\documentclass{mnras}
\counterwithin{figure}{section}
\begin{document}
\section{One}
\begin{figure}\caption{First}\end{figure}
\section{Two}
\begin{figure}\begin{subfigure}{1in}\caption{Sub}\label{part}\end{subfigure}\caption{Parent}\label{whole}\end{figure}
\captionof{table}{\label{t} Study}
\begin{enumerate}[label={(\Alph*)}, itemsep=1pt, topsep=1pt]
\item \label{a} Content $m_\rmn{TR}$.
\end{enumerate}
\end{document}`)
  assert.deepEqual({ ...r.labels }, { part: '2.1a', whole: '2.1', t: '1', a: '(A)' })
  const i = r.items.find((x) => x.kind === 'inline')
  katex.renderToString(i.value, { macros: i.macros })
  assert.ok(r.items.every((x, i, a) => !i || a[i - 1].to <= x.from))
})
