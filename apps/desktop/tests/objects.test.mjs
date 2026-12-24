import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Parser, Language } from 'web-tree-sitter'
import { analyzeProject } from '../src/tex/semantics/analyze.ts'
import { paperModel, joinPaper } from '../src/tex/semantics/paper.ts'
import { graphicOptions } from '../src/tex/semantics/layout.ts'
import { crossLabels } from '../electron/crossLabels.cjs'
await Parser.init()
const p = new Parser()
p.setLanguage(
  await Language.load(
    readFileSync(new URL(import.meta.resolve('@lumis-sh/wasm-latex/tree-sitter-latex.wasm'))),
  ),
)
function run(main, refs = {}, more = {}) {
  const files = { main, ...more }
  const frames = new Map(Object.entries(files).map(([k, source]) => [k, { source, tree: p.parse(source) }]))
  try {
    const doc = analyzeProject('main', frames, () => Object.keys(more)[0])
    for (const child of doc.occurrences.slice(1)) {
      doc.occurrences
        .find((x) => x.id === child.parent)
        .items.push({ kind: 'child', value: child.id, from: child.from, to: child.to })
    }
    let index
    const rows = paperModel(doc.occurrences, files, doc.labels, refs, (_, model) => (index = model))
    for (const r of rows)
      assert.ok(
        r.items.every((it, i) => it.from >= (r.items[i - 1]?.to ?? 0) && it.to <= files[r.file].length),
      )
    return { rows, items: rows[0].items, labels: doc.labels, index, joined: joinPaper(rows, files) }
  } finally {
    for (const f of frames.values()) f.tree.delete()
  }
}
const sample = String.raw`\documentclass{article}
\usepackage{amsmath,graphicx,booktabs,subcaption,hyperref,cleveref}
\numberwithin{equation}{section}
\begin{document}
\section{Method}\label{sec:m}
See \eqref{eq:a_b} \eqref{eq:second} \cref{eq:first,eq:second} and \ref{tab:A}, \ref{fig:pair} and \subref{fig:left}.
\begin{equation}\label{eq:a_b}x^2=1\end{equation}
\begin{subequations}\label{eq:both}
\begin{align}
a&=1\label{eq:first}\\
b&=2\notag\\
c&=3\label{eq:second}
\end{align}
\end{subequations}
\begin{equation}\tag*{Z}\label{eq:z}y=2\end{equation}
\begin{table}
\caption{Values}\label{tab:A}
\begin{tabular}{lrr}
\toprule Name & A & B\\
\midrule Foo & 5 & 8\\
\cmidrule{2-3} Bar & 4 & 2\\
\bottomrule
\end{tabular}
\end{table}
\begin{figure}
\begin{subfigure}{.48\linewidth}
\includegraphics[width=\linewidth]{example-image-a}
\caption{Left}\label{fig:left}
\end{subfigure}
\hfill
\begin{subfigure}{.48\linewidth}
\includegraphics[width=\linewidth]{example-image-b}
\caption{Right}\label{fig:right}
\end{subfigure}
\caption{Pair}\label{fig:pair}
\end{figure}
\setcounter{equation}{8}
\begin{equation}\label{eq:last}y=1\end{equation}
\end{document}`

test('article, AMS rows and subcaptions with no prior compile', () => {
  const { items, labels, index } = run(sample)
  assert.deepEqual(
    { ...labels },
    {
      'sec:m': '1',
      'eq:a_b': '1.1',
      'eq:both': '1.2',
      'eq:first': '1.2a',
      'eq:second': '1.2b',
      'eq:z': 'Z',
      'tab:A': '1',
      'fig:left': '1a',
      'fig:right': '1b',
      'fig:pair': '1',
      'eq:last': '1.9',
    },
  )
  assert.equal(index.destinations.size, 11)
  assert.equal(items.filter((i) => i.box?.tag === 'subfig').length, 2)
  assert.match(items.find((i) => i.value.includes('tag*')).value, /tag\*\{Z\}/)
  assert.ok(items.some((i) => i.box?.keys?.length === 2))
  assert.ok(items.some((i) => i.box?.text === 'a'))
})
test('columns, partial rules and real boundaries', () => {
  const table = run(sample).items.find((i) => i.box?.tag === 'table').box
  assert.equal(table.parts.length, 3)
  assert.deepEqual(
    table.parts[0].parts.map((c) => c.align),
    ['left', 'right', 'right'],
  )
  assert.ok(!table.parts[2].parts[0].rule && table.parts[2].parts[1].rule)
  assert.ok(table.parts.at(-1).bottom)
})
test('APS appendix, Roman numbers and recovery of underscore references', () => {
  const doc = run(String.raw`\documentclass{revtex4-2}\begin{document}
\section{Results}\label{sec:my_results}
\begin{table}\caption{One}\label{tab:a_b}\end{table}
\appendix\section{More}
\begin{equation}a=b\label{eq:a_b}\end{equation}
\ref{tab:a_b} \eqref{eq:a_b}
\end{document}`)
  assert.equal(doc.index.destinations.get('tab:a_b').number, 'I')
  assert.equal(doc.index.destinations.get('eq:a_b').number, 'A1')
  assert.equal(doc.index.destinations.get('sec:my_results').number, 'I')
  assert.equal(doc.items.filter((it) => it.target || it.box?.keys?.length).length, 2)
})
test('incremental renumber, no invented pages, custom counts', () => {
  const changed = sample.replace('\\section{Method}', '\\section{Method}\\begin{equation}u=v\\end{equation}')
  assert.equal(run(changed).labels['eq:a_b'], '1.2')
  const a = run(
    '\\renewcommand{\\thetable}{S\\Roman{table}}\\addtocounter{table}{2}\\begin{table}\\caption{Data}\\label{x}\\end{table}\\pageref{x}',
  )
  assert.equal(a.labels.x, 'SIII')
  assert.equal(a.items.at(-1).box.text, '??')
})
test('children, forward links and duplicate rejection', () => {
  const a = run('\\ref{eq:c}\\input{part}', {}, { part: '\\begin{equation}\\label{eq:c}c=1\\end{equation}' })
  assert.equal(a.index.destinations.get('eq:c').id, a.rows[1].id)
  assert.ok(a.joined.items.find((i) => i.anchors?.includes('eq:c')))
  assert.ok(!run('\\section{A}\\label{a}\\section{B}\\label{a}\\ref{a}').index.destinations.has('a'))
})
test('graphic arguments and a path with comma', () => {
  assert.equal(run('\\includegraphics[angle=90]{a,b=2.eps}').items[0].value, 'a,b=2.eps')
  const v = graphicOptions('trim=1pt 2pt 3pt 4pt,clip,page=2,angle=90')
  assert.equal(v.page, 2)
  assert.equal(v.angle, 90)
  assert.equal(v.trim.length, 4)
})
test('aux is inert, accepts only current source, invalidated on edit', async () => {
  const fs = await import('node:fs/promises'),
    os = await import('node:os'),
    path = await import('node:path')
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mdtex-label-'))
  try {
    const main = '\\section{Example}\\label{here}\\pageref{here}'
    await fs.writeFile(path.join(dir, 'main'), main)
    await fs.writeFile(path.join(dir, 'main.aux'), '\\newlabel{here}{{IX}{22}{A {title}}{a}{}}')
    const data = await crossLabels('main.tex', { main }, async (n) => path.join(dir, n))
    const refs = { '\0cross': data }
    assert.equal(run(main, refs).items.at(-1).box.text, '22')
    assert.equal(run(main, refs).index.destinations.get('here').number, 'IX')
    assert.equal(run(' ' + main, refs).items.at(-1).box.text, '??')
  } finally {
    await fs.unlink(path.join(dir, 'main'))
    await fs.unlink(path.join(dir, 'main.aux'))
    await fs.rmdir(dir)
  }
})
test('starred headings retain section counters and ordinary labels can contain commas', () => {
  const x = run(String.raw`\documentclass{article}\usepackage{jheppub}
\begin{document}\section{Method}\subsection*{Note}
\begin{equation}\label{eq:A(x,y)}x=y\end{equation}
\eqref{eq:A(x,y)}\end{document}`)
  assert.equal(x.labels['eq:A(x,y)'], '1.1')
  assert.equal(x.index.reference('eqref', 'eq:A(x,y)').text, '(1.1)')
})
test('custom appendix subheading feeds table and equation counters', () => {
  const x = run(String.raw`\appendix\renewcommand{\thesubsection}{\Alph{subsection}}
\renewcommand{\thetable}{\thesubsection.\arabic{table}}
\subsection{Results}\begin{table}\caption{Data}\label{mine}\end{table}`)
  assert.equal(x.labels.mine, 'A.1')
})
test('journal appendix float resets and scoped caption naming', () => {
  const fig = '\\begin{figure}\\caption{Data}\\end{figure}'
  const body = fig + '\\appendix{}\\section{A}' + fig + '\\section{B}' + fig
  for (const [cls, last] of [
    ['mnras', 'B1'],
    ['aastex631', 'B2'],
  ]) {
    const x = run('\\documentclass{' + cls + '}\\begin{document}' + body + '\\end{document}')
    assert.deepEqual(
      x.items.filter((t) => t.kind === 'caption').map((t) => t.value.trim()),
      ['Figure 1.', 'Figure A1.', 'Figure ' + last + '.'],
    )
  }
  const y = run('\\captionsetup[figure]{name={Fig.},labelsep=quad}' + fig)
  assert.equal(y.items.find((t) => t.kind === 'caption').value.trim(), 'Fig. 1')
})
test('a nonumber alias suppresses exactly its own row', () => {
  const x = run(String.raw`\newcommand{\nn}{\nonumber}\begin{align}a&=1\nn\\b&=2\label{b}\end{align}`)
  assert.equal(x.labels.b, '1')
})
test('continued float, empty label and a display in coloured prose', () => {
  const a = run(String.raw`\begin{table}\caption{Data}\label{first}\end{table}
\begin{table}\ContinuedFloat\caption{More}\label{next}\end{table}
\begin{align}\label{}a&=b\end{align}
\textcolor{black}{Text \begin{equation}\label{kept}y=2\end{equation} after}`)
  assert.equal(a.labels.first, '1')
  assert.equal(a.labels.next, '1')
  assert.equal(a.labels.kept, '2')
  assert.equal(a.items.filter((x) => x.kind === 'block').length, 2)
})
test('declaring an internal macro does not step live counters', () => {
  const a = run(String.raw`\def\@@eqncr{\if@eqnsw\stepcounter{equation}\fi}
\begin{equation}x=y\label{first}\end{equation}`)
  assert.equal(a.labels.first, '1')
})

test('standalone float alignment is scoped, independent of width and caption position',()=>{
  const {items}=run(String.raw`\documentclass{article}
\begin{document}
\begin{figure}
\centering
\includegraphics[width=.46\textwidth]{a}
\caption{Small}\label{fig:a}
\end{figure}
\begin{figure*}
\caption{Large}\label{fig:b}
\raggedleft
\includegraphics[width=.92\textwidth]{b}
\end{figure*}
\includegraphics{inline}
\end{document}`)
  assert.deepEqual(items.filter(t=>t.kind==='image'||t.box?.token?.kind==='image').map(t=>t.floatAlign),['center','right',undefined])
  assert.equal(items.filter(t=>t.kind==='caption').length,2)
})
