import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { parseTexDocumentSource } from '../src/lib/texDocumentAdapter.ts'
import { TEX_COMMAND_WRAPPERS } from '../src/lib/texCommands.ts'
import katex from 'katex'

test('revision wrappers preserve old and new text, nested formatting and math', () => {
  const source = String.raw`\newcommand{\revold}[1]{{\color{red}#1}}
\newcommand{\revnew}[1]{{\color{blue}#1}}
\begin{document}
\revold{Old text with \textbf{emphasis} and $E=mc^2$.}

\revnew{New text.}
\end{document}`
  const parsed = parseTexDocumentSource(source)
  assert.ok(parsed.body.includes('Old text with **emphasis** and $E=mc^2$.'))
  assert.ok(parsed.body.includes('New text.'))
  assert.ok(parsed.compatibilityDebug.blocks.some(block => block.markdown.includes('Old text')))
})

test('TeX paragraph and equation anchors address original lines, including comments and CRLF', () => {
  const lines = [
    '\\documentclass{article}', '% keep', '\\newcommand{\\mass}{m}', '\\begin{document}',
    '\\section{Test}', '', 'Text with $\\mass$ and \\textbf{bold}.', '',
    '\\begin{equation}', 'E=mc^2\\label{eq:energy}', '\\end{equation}', '',
    'See \\eqref{eq:energy}.', '\\end{document}',
  ]
  const parsed = parseTexDocumentSource(lines.join('\r\n'))
  const equation = parsed.previewAnchors.find(anchor => anchor.kind === 'equation')
  assert.equal(equation.sourceLineStart, 9)
  assert.equal(equation.sourceLineEnd, 11)
  assert.equal(parsed.katexMacros['\\mass'], 'm')
  assert.match(parsed.body, /\*\*bold\*\*/)
  assert.match(parsed.body, /@eq:/)
})

test('format templates for TeX generate TeX the adapter can preview', () => {
  const [before, after, fallback] = TEX_COMMAND_WRAPPERS['insert-formula-block']
  const parsed = parseTexDocumentSource(`\\begin{document}\n${before}${fallback}${after}\n\\end{document}`)
  assert.equal(parsed.previewAnchors.filter(anchor => anchor.kind === 'equation').length, 1)
  const [tableBefore, tableAfter, tableFallback] = TEX_COMMAND_WRAPPERS['insert-table']
  const table = parseTexDocumentSource(`\\begin{document}\n${tableBefore}${tableFallback}${tableAfter}\n\\end{document}`)
  assert.equal(table.previewAnchors.filter(anchor => anchor.kind === 'table').length, 1)
})

test('the bundled research manuscript produces bounded original-source anchors', () => {
  const source = readFileSync(new URL('../../../arXiv-2507.21534v2/draft.tex', import.meta.url), 'utf8')
  const parsed = parseTexDocumentSource(source)
  const lines = source.split(/\r?\n/).length
  assert.ok(parsed.previewAnchors.length > 20)
  for (const anchor of parsed.previewAnchors) {
    assert.ok(anchor.sourceLineStart >= 1 && anchor.sourceLineEnd <= lines)
    assert.ok(anchor.sourceLineEnd >= anchor.sourceLineStart)
  }
  assert.ok(parsed.previewAnchors.some(anchor => anchor.kind === 'figure'))
  assert.ok(parsed.previewAnchors.some(anchor => anchor.kind === 'equation'))
})

function convertedMath(content, environment = 'eqnarray') {
  const parsed = parseTexDocumentSource(`\\begin{document}\n\\begin{${environment}}\n${content}\n\\end{${environment}}\n\\end{document}`)
  return parsed.compatibilityDebug.blocks.find(block => block.kind === 'equation').markdown
}

test('the real multiline Lagrangian renders two aligned columns on both rows', () => {
  const source = readFileSync(new URL('../../../arXiv-2507.21534v2/draft.tex', import.meta.url), 'utf8')
  const content = source.match(/\\begin\{eqnarray\}\\label\{Lagrangian\}([\s\S]*?)\\end\{eqnarray\}/)[1]
  const markdown = convertedMath(content)
  const math = markdown.match(/\\begin\{aligned\}[\s\S]*?\\end\{aligned\}/)[0]
  const html = katex.renderToString(math, { displayMode: true, throwOnError: true })
  const rows = [...html.matchAll(/<mtr[^>]*>([\s\S]*?)<\/mtr>/g)]
  assert.equal(rows.length, 2)
  assert.deepEqual(rows.map(row => [...row[1].matchAll(/<mtd\b/g)].length), [2, 2])
})

test('all top-level eqnarray operators and spaced column separators normalize consistently', () => {
  const converted = convertedMath(String.raw`a & = & b \\ & + & c \\ & - & d \\ x &\simeq& y`, 'eqnarray*')
  assert.equal([...converted.matchAll(/&/g)].length, 4)
  assert.match(converted, /&\s*\+\s+c/)
  assert.match(converted, /&\\simeq\s+y/)
})

test('nested matrices, grouped expressions and escaped ampersands keep their own alignment', () => {
  const nested = String.raw`\begin{matrix}a&b\\c&d\end{matrix}`
  const converted = convertedMath(String.raw`A &=& ${nested} \\ &+& \text{A\&B}`)
  assert.ok(converted.includes(nested))
  assert.ok(converted.includes(String.raw`\text{A\&B}`))
  assert.match(converted, /&\+\s+\\text/)
})

test('align environments preserve intentional multiple alignment pairs', () => {
  const content = String.raw`a&=b & c&=d \\ x&=y & z&=w`
  assert.ok(convertedMath(content, 'align').includes(content))
})

test('inline formula commands and internal spacing survive text conversion unchanged', () => {
  const formulas = [String.raw`$E=1\,\mathrm{GeV}$`, String.raw`$\text{if  }x>0$`, String.raw`\(\mbox{a b}\)`, String.raw`\[\textbf{x}\]`]
  const parsed = parseTexDocumentSource(`\\begin{document}\n\\textbf{Energy ${formulas.join('; ')}}.\n\\end{document}`)
  for (const formula of formulas) assert.ok(parsed.body.includes(formula), formula)
  assert.ok(parsed.body.includes('**Energy '))
  const partial = parseTexDocumentSource(String.raw`Energy $\mathrm{GeV}`)
  assert.ok(partial.body.includes(String.raw`$\mathrm{GeV}`))
})

test('single-line environments close without swallowing following paragraphs or headings', () => {
  const source = String.raw`\begin{document}
Before.

\begin{equation}E=mc^2\label{eq:energy}\end{equation} Same-line continuation.

After paragraph.
\section{Still visible}
Last paragraph.
\end{document}`
  const parsed = parseTexDocumentSource(source)
  const blocks = parsed.compatibilityDebug.blocks
  const equation = blocks.find(block => block.kind === 'equation')
  assert.equal(equation.markdown, '$$\nE=mc^2\n$$ {#eq:eq:energy}')
  assert.equal(equation.sourceLineStart, 4)
  assert.equal(equation.sourceLineEnd, 4)
  assert.ok(blocks.some(block => block.markdown === 'Same-line continuation.'))
  assert.ok(blocks.some(block => block.markdown === 'After paragraph.'))
  assert.ok(blocks.some(block => block.markdown === '## Still visible'))
  assert.ok(blocks.some(block => block.markdown === 'Last paragraph.'))
})

test('same-name nested environments do not terminate their outer block early', () => {
  const source = String.raw`\begin{document}
\begin{unknown}
Outer
\begin{unknown}Inner\end{unknown}
Outer remainder
\end{unknown}

After.
\end{document}`
  const parsed = parseTexDocumentSource(source)
  const raw = parsed.compatibilityDebug.blocks.find(block => block.environment === 'unknown')
  assert.equal(raw.sourceLineStart, 2)
  assert.equal(raw.sourceLineEnd, 6)
  assert.ok(parsed.compatibilityDebug.blocks.some(block => block.markdown === 'After.'))
  assert.ok(!parsed.compatibilityDebug.blocks.some(block => block.markdown === 'Outer remainder'))
})

test('comment newlines join words while meaningful spaces and paragraph boundaries remain', () => {
  const parsed = parseTexDocumentSource(String.raw`\begin{document}
super% removed
% a comment-only line does not split the paragraph
conductivity and ordinary
words. A % a preceding space is meaningful
space. Escaped \% percent.

Second paragraph.
\begin{abstract}
super% removed
conductivity
\end{abstract}
\begin{itemize}
\item super% removed
conductivity
\end{itemize}
\end{document}`)
  const blocks = parsed.compatibilityDebug.blocks
  assert.equal(blocks[0].markdown, 'superconductivity and ordinary words. A space. Escaped \\% percent.')
  assert.equal(blocks[0].sourceLineStart, 2)
  assert.equal(blocks[1].markdown, 'Second paragraph.')
  assert.ok(blocks.some(block => block.markdown === '## Abstract\n\nsuperconductivity'))
  assert.ok(blocks.some(block => block.markdown === '- superconductivity'))
})

test('prose hard line breaks render as breaks without changing math row separators', () => {
  const formula = String.raw`$\begin{matrix}a\\b\end{matrix}$`
  const parsed = parseTexDocumentSource(`\\begin{document}\nFirst\\\\Second\\\\*[1ex]Third ${formula}.\n\\end{document}`)
  assert.ok(parsed.body.includes(`First<br />Second<br />Third ${formula}.`))
})

test('removing commented newlines preserves TeX control-word token boundaries', () => {
  const parsed = parseTexDocumentSource(String.raw`\begin{document}
$\alpha% ignored
x$ and super% ignored
conductivity.
\begin{equation}
\beta% ignored
y
\end{equation}
\end{document}`)
  assert.ok(parsed.body.includes(String.raw`$\alpha x$ and superconductivity.`))
  assert.ok(parsed.body.includes(String.raw`\beta y`))
  assert.ok(!parsed.body.includes(String.raw`\alphax`))
})

test('nested lists produce an explicit unsupported block and warning instead of a flat list', () => {
  const parsed = parseTexDocumentSource(String.raw`\begin{document}
\begin{itemize}
\item Parent
\begin{enumerate}
\item Child
\end{enumerate}
\item Other parent
\end{itemize}
After.
\end{document}`)
  const block = parsed.compatibilityDebug.blocks.find(block => block.environment === 'itemize')
  assert.equal(block.kind, 'raw')
  assert.equal(block.unsupported, true)
  assert.equal(block.sourceLineStart, 2)
  assert.equal(block.sourceLineEnd, 8)
  assert.ok(parsed.diagnostics.some(diagnostic => /Nested LaTeX lists/.test(diagnostic.message)))
  assert.ok(parsed.compatibilityDebug.blocks.some(block => block.markdown === 'After.'))
})

test('unsupported equation numbering and multi-row labels are diagnosed on their original source lines', () => {
  const cases = [
    {environment:'equation', content:'a=b', pattern:/unlabelled equations/},
    {environment:'equation*', content:'a=b', pattern:/starred, suppressed/},
    {environment:'align', content:String.raw`a&=b\nonumber\\c&=d\label{eq:last}`, pattern:/starred, suppressed/},
    {environment:'equation', content:String.raw`a=b\tag{A}\label{eq:a}`, pattern:/custom equation numbering/},
    {environment:'align', content:String.raw`a&=b\label{eq:first}\\c&=d\label{eq:last}`, pattern:/multiple labels/},
    {environment:'align', content:String.raw`a&=b\\c&=d\label{eq:last}`, pattern:/per-row numbering/},
  ]
  for (const {environment,content,pattern} of cases) {
    const parsed = parseTexDocumentSource(`\\begin{document}\n\\begin{${environment}}\n${content}\n\\end{${environment}}\n\\end{document}`)
    assert.ok(parsed.diagnostics.some(diagnostic => diagnostic.line === 2 && pattern.test(diagnostic.message)),environment+': '+content)
  }
})


test('TeX reference braces terminate the key before punctuation or adjacent text', () => {
  for (const [suffix, expected] of [[':', '&#58;'], ['-ray', '&#45;ray'], ['_suffix', '&#95;suffix'], ['next', '&#110;ext'], ['.', '.'], [',', ',']]) {
    const source = String.raw`\begin{document}
\begin{equation}\label{tau_gamma}
x=1
\end{equation}
Eq.~\eqref{tau_gamma}` + suffix + String.raw`
\end{document}`
    const parsed = parseTexDocumentSource(source)
    const paragraph = parsed.compatibilityDebug.blocks.find(block => block.kind === 'paragraph')
    assert.equal(paragraph.markdown, '@eq:tau_gamma' + expected)
    assert.ok(parsed.body.includes('{#eq:tau_gamma}'))
  }
})
