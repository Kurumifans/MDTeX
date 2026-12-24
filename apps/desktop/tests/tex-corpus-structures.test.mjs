import test from 'node:test'
import assert from 'node:assert/strict'
import { parseTexDocumentSource as parse } from '../src/lib/texDocumentAdapter.ts'
import { loadTexProject, parseTexProject } from '../src/lib/texProject.ts'

test('starred floats preserve content and reference kind', () => {
  const parsed = parse(String.raw`\begin{document}
\begin{figure*}
\includegraphics{figure.png}
\caption{A figure}\label{f}
\end{figure*}
See \ref{f}.
\end{document}`)
  assert.match(parsed.body, /figure\.png/)
  assert.match(parsed.body, /@fig:f/)
  assert.equal(parsed.compatibilityDebug.blocks.filter(b => b.unsupported).length, 0)
})
test('declared theorem, proof and multline retain prose and equations with honest numbering diagnostics', () => {
  const parsed = parse(String.raw`\newtheorem{claim}{Claim}
\begin{document}
\begin{claim}[Existence]
There is a solution $x$.
\begin{multline}
x=1+2\\+3
\end{multline}
\end{claim}
\begin{proof}
Proof text.
\end{proof}
\end{document}`)
  assert.match(parsed.body, /Claim \(Existence\)/)
  assert.match(parsed.body, /Proof text/)
  assert.match(parsed.body, /\\begin\{gathered\}/)
  assert.ok(parsed.diagnostics.some(d => d.code === 'TEX_NUMBERING_SIMPLIFIED'))
})
test('undelimited macros and operators retain source definition order', () => {
  const parsed = parse(String.raw`\def\name{old}
\renewcommand\name{new}
\providecommand{\pair}[2]{#1 and #2}
\DeclareMathOperator{\rank}{rank}
\begin{document}
\name: \pair{A}{B}. $\rank M$.
\end{document}`)
  assert.match(parsed.body, /new: A and B/)
  assert.equal(parsed.katexMacros['\\rank'], '\\operatorname{rank}')
})
test('inline bibliography keeps every entry and citation target', () => {
  const parsed = parse(String.raw`\begin{document}
See \cite{a,b}.
\begin{thebibliography}{99}
\bibitem{a} First author. \textit{First title}.
\bibitem{b} Second author. Second title.
\end{thebibliography}
\end{document}`)
  assert.match(parsed.body, /href="#tex-bib-1"/)
  assert.match(parsed.body, /id="tex-bib-2"/)
  assert.match(parsed.body, /Second title/)
})
test('booktabs table keeps empty cells and escaped ampersands; merged cells degrade', () => {
  const source = String.raw`\begin{document}
\begin{table}
\begin{tabular}{p{2cm}ll}
\toprule
A & B & C \\
\midrule
X & & Y \& Z \\
\bottomrule
\end{tabular}
\end{table}
\end{document}`
  assert.match(parse(source).body, /\| X \|  \| Y \\& Z \|/)
  const merged = parse(source.replace('X & &', '\\multicolumn{2}{c}{X} &'))
  assert.ok(merged.diagnostics.some(d => d.code === 'TEX_UNSUPPORTED_STRUCTURE'))
})
test('image extension and multiple graphicspath candidates use the same project resolver as the app', async () => {
  const project = await loadTexProject({ path: 'main.tex', content: String.raw`\graphicspath{{bad/}{fig/}}
\begin{document}
\begin{figure}
\includegraphics{plot}
\end{figure}
\end{document}` }, async () => { throw Error('not an input') }, async (_entry, target) => target === 'fig/plot.pdf')
  assert.match(parseTexProject(project).body, /fig\/plot\.pdf/)
})

test('TeX math boundary whitespace cannot swallow the following prose', () => {
  assert.match(parse('\\begin{document}\nLet $ x $ and $ y $ be values.\n\\end{document}').body, /Let \$x\$ and \$y\$ be values/)
})
test('executable font macros do not poison ordinary Greek math commands', () => {
  const parsed = parse(String.raw`\def\Greekmath#1{\ifnum 1=1 #1\fi}
\def\gamma{\Greekmath{a}}
\begin{document}
$\gamma+1$
\end{document}`)
  assert.equal(parsed.katexMacros['\\gamma'], undefined)
  assert.ok(parsed.diagnostics.some(d => d.code === 'TEX_EXECUTABLE_MACRO' && d.construct === 'gamma'))
})
