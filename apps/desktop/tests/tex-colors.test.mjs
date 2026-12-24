import assert from 'node:assert/strict'
import test from 'node:test'
import katex from 'katex'
import MarkdownIt from 'markdown-it'
import { TexColors } from '../src/lib/texColors.ts'
import { parseTexDocumentSource } from '../src/lib/texDocumentAdapter.ts'

const parse = (body, preamble = '') => parseTexDocumentSource(`${preamble}\n\\begin{document}\n${body}\n\\end{document}`)

test('TeX texttt is a font change rather than a Markdown code highlight', () => {
  const result = parse(String.raw`\revnew{Using \texttt{HDMSpectra} here.}`, String.raw`\newcommand{\revnew}[1]{{\color{blue}#1}}`)
  const html = new MarkdownIt({ html: true }).render(result.body)
  assert.ok(html.includes('<span style="color:#0000ff">Using <span class="mdtex-tex-monospace">HDMSpectra</span> here.</span>'))
  assert.ok(!html.includes('<code>'))
  assert.ok(new MarkdownIt().render('`HDMSpectra`').includes('<code>HDMSpectra</code>'))
})

test('xcolor models, aliases and mixes produce validated CSS colors', () => {
  const colors = new TexColors(String.raw`\definecolor{brand}{HTML}{123456}
\definecolor{accent}{RGB}{34,139,34}
\definecolor{half}{rgb}{0.5,0,1}
\colorlet{muted}{red!50!black}
\providecolor{brand}{HTML}{FFFFFF}`)
  assert.equal(colors.css('brand'), '#123456')
  assert.equal(colors.css('accent'), '#228b22')
  assert.equal(colors.css('half'), '#8000ff')
  assert.equal(colors.css('muted'), '#800000')
  assert.equal(colors.css('blue!50'), '#8080ff')
  assert.equal(colors.css('0.5', 'gray'), '#808080')
  for (const spec of ['red; background:url(x)', 'red!NaN', 'red!101', 'missing']) assert.equal(colors.css(spec), null)
  assert.equal(colors.css('999,0,0', 'RGB'), null)
})

test('nested color declarations restore outer scope and keep Markdown formatting', () => {
  const result = parse(String.raw`Before {\color{red}red {\color{blue}blue} red again} after. \textcolor[RGB]{34,139,34}{\textbf{Bold} and \emph{italic}}.`)
  const html = new MarkdownIt({ html: true }).render(result.body)
  assert.match(html, /<span style="color:#ff0000">red <span style="color:#0000ff">blue<\/span> red again<\/span> after/)
  assert.match(html, /<span style="color:#228b22"><strong>Bold<\/strong> and <em>italic<\/em><\/span>/)
})

test('revision colors follow definitions rather than macro names', () => {
  const result = parse(String.raw`\revold{Old $E=mc^2$} \revnew{New}.`, String.raw`\newcommand{\revold}[1]{{\color{blue}#1}}
\newcommand{\revnew}[1]{\textcolor{red!50!black}{#1}}`)
  assert.ok(result.body.includes('<span style="color:#0000ff">Old $E=mc^2$</span>'))
  assert.ok(result.body.includes('<span style="color:#800000">New</span>'))
  const hidden = parse(String.raw`\revold{hidden} Visible`, String.raw`\newcommand{\revold}[1]{}`)
  assert.equal(hidden.compatibilityDebug.blocks.find(block => block.kind === 'paragraph').markdown, 'Visible')
})

test('custom colors work inside math and macro bodies without altering math structure', () => {
  const result = parse(String.raw`$\textcolor{brand}{x}+\revold{y}$
\begin{equation}
\color[RGB]{34,139,34}E=mc^2
\end{equation}`, String.raw`\definecolor{brand}{HTML}{123456}
\newcommand{\revold}[1]{{\color{brand}#1}}`)
  assert.ok(result.body.includes(String.raw`\textcolor{#123456}{x}`))
  assert.ok(result.body.includes(String.raw`\color{#228b22}E=mc^2`))
  const html = katex.renderToString(String.raw`\textcolor{#123456}{x}+\revold{y}`, { macros: result.katexMacros, throwOnError: true })
  assert.ok(html.includes('#123456'))
})

test('unknown color specifications retain their text instead of injecting styles', () => {
  const result = parse(String.raw`\textcolor{not-a-color}{Keep this text}`)
  assert.ok(result.body.includes('Keep this text'))
  assert.ok(!result.body.includes('style='))
})
