import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { parseTexDocumentSource as parse } from '../src/lib/texDocumentAdapter.ts'

const fixture = readFileSync(new URL('./fixtures/framebox-figure.tex', import.meta.url), 'utf8')
const wrap = source => `\\begin{document}\n${source}\n\\end{document}`
function textFigure(parsed) {
  const block = parsed.compatibilityDebug.blocks.find(block => block.kind === 'figure')
  assert.ok(block && !block.unsupported)
  const match = /data-caption="([^"]*)" data-content="([^"]*)"/.exec(block.markdown)
  assert.ok(match)
  return { caption: decodeURIComponent(match[1]), content: decodeURIComponent(match[2]), block }
}

test('the supplied figure retains its full box, math, caption, label and reference', () => {
  const parsed = parse(wrap(`See \\ref{fig:forecast_rigidity}.\n${fixture}`))
  const figure = textFigure(parsed)
  assert.match(figure.content, /mdtex-tex-framebox/)
  assert.match(figure.content, /mdtex-tex-parbox/)
  assert.match(figure.content, /width:94%/)
  assert.match(figure.content, /text-align:center/)
  assert.match(figure.content, /\*\*Figure 1 Panel Layout/)
  for (const panel of ['(a) Protons', '(b) Helium', '(c) Electrons']) assert.ok(figure.content.includes(panel))
  assert.ok(figure.content.includes(String.raw`$0.523\%$`))
  assert.equal((figure.content.match(/<br \/>/g) ?? []).length, 3)
  assert.match(figure.caption, /One-day-ahead forecast MARE \(&#37;\)/)
  assert.match(figure.block.markdown, /data-label="fig:fig:forecast_rigidity"/)
  assert.match(parsed.body, /@fig:fig:forecast_rigidity/)
  assert.ok(!parsed.diagnostics.some(d => d.construct === 'figure'))
})

test('standalone box arguments and nested formatting preserve paragraphs and escaped text', () => {
  const parsed = parse(wrap(String.raw`\framebox[0.8\linewidth][l]{\parbox[t][2cm][b]{5cm}{\textbf{Top} & \texttt{file\_name.pdf}

Bottom \% \# \{x\}}}`))
  assert.match(parsed.body, /width:80%;text-align:left/)
  assert.match(parsed.body, /width:5cm;vertical-align:top;min-height:2cm;text-align:left/)
  assert.match(parsed.body, /justify-content:flex-end/)
  assert.match(parsed.body, /\*\*Top\*\*/)
  assert.match(parsed.body, /<br \/><br \/>/)
  assert.match(parsed.body, /&#95;/)
})

test('multiple text figures and image figures keep independent labelled blocks in source order', () => {
  const source = String.raw`\begin{figure}\framebox{First}\caption{A}\label{fig:a}\end{figure}
\begin{figure}\includegraphics{second.png}\caption{B}\label{fig:b}\end{figure}
\begin{figure*}\parbox{\linewidth}{Third}\caption{C}\label{fig:c}\end{figure*}`
  const parsed = parse(wrap(source))
  const blocks = parsed.compatibilityDebug.blocks.filter(block => block.kind === 'figure')
  assert.equal(blocks.length, 3)
  assert.match(blocks[0].markdown, /mdtex-text-figure/)
  assert.match(blocks[1].markdown, /second\.png/)
  assert.match(blocks[2].markdown, /data-label="fig:fig:c"/)
})

test('unsupported dimensions and incomplete boxes keep the entire original figure visible', () => {
  for (const body of [String.raw`\parbox{\dimexpr\linewidth-2pt\relax}{Text}`, String.raw`\framebox{\parbox{2cm}{Unclosed}`]) {
    const parsed = parse(wrap(`\\begin{figure}\n${body}\n\\caption{Caption}\n\\label{fig:bad}\n\\end{figure}`))
    const fallback = parsed.compatibilityDebug.blocks.find(block => block.environment === 'figure')
    assert.ok(fallback?.unsupported)
    assert.match(fallback.markdown, /Caption/)
    assert.match(fallback.markdown, /fig:bad/)
  }
})

test('boxes inside math and verbatim remain with their dedicated renderers', () => {
  const parsed = parse(wrap(String.raw`$\framebox{a}$

\begin{verbatim}
\parbox{2cm}{Example}
\end{verbatim}`))
  assert.doesNotMatch(parsed.body, /class="mdtex-tex-parbox"/)
  assert.match(parsed.body, /\$\\framebox\{a\}\$/)
})

test('text figures without labels still register distinct figure markers', () => {
  const parsed = parse(wrap(String.raw`\begin{figure}\framebox{A}\caption{First}\end{figure}
\begin{figure}\parbox{2cm}{B}\caption{Second}\end{figure}`))
  const blocks = parsed.compatibilityDebug.blocks.filter(block => block.kind === 'figure')
  assert.equal(blocks.length, 2)
  assert.notEqual(blocks[0].markdown.match(/data-label="([^"]+)/)[1], blocks[1].markdown.match(/data-label="([^"]+)/)[1])
})
