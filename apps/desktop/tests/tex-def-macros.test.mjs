import assert from 'node:assert/strict'
import test from 'node:test'
import katex from 'katex'
import { parseTexDocumentSource as parse } from '../src/lib/texDocumentAdapter.ts'

const document = (preamble, body) => `${preamble}\n\\begin{document}\n${body}\n\\end{document}`

test('def and global/long variants expand nested text and render formulas', () => {
  const parsed = parse(document(String.raw`\def\energy{E_{\gamma}}
\long\def\bold#1{\textbf{#1}}
\global\long\def\pair#1#2{#1 and #2}
\gdef\name{Example}`, String.raw`\name: \bold{A \pair{B}{C}}. $\energy^2$`))
  assert.match(parsed.body, /Example: \*\*A B and C\*\*/)
  assert.equal(parsed.katexMacros['\\energy'], String.raw`E_{\gamma}`)
  assert.doesNotThrow(() => katex.renderToString(String.raw`\energy^2`, { macros: parsed.katexMacros, throwOnError: true }))
})

test('undelimited text arguments consume one token, including control sequences', () => {
  const parsed = parse(document(String.raw`\def\wrap#1{[#1]}
\def\word{Word}
\def\pair#1#2{#1/#2}`, String.raw`\wrap xylophone; \wrap\word; \pair AB; \wrap{two words}.`))
  assert.match(parsed.body, /\[x\]ylophone; \[Word\]; A\/B; \[two words\]/)
})

test('definitions keep comments, multiline replacement text and command boundaries correct', () => {
  const parsed = parse(document(String.raw`% \def\ghost{hidden}
\def\name{% ignored newline
Visible}
\def\math#1{\frac{#1}{2}}
\def\name{Latest}`, String.raw`\name. $\math x$; \named.`))
  assert.equal(parsed.katexMacros['\\ghost'], undefined)
  assert.match(parsed.body, /Latest\./)
  assert.match(parsed.body, /\\named/)
  assert.doesNotThrow(() => katex.renderToString(String.raw`\math x`, { macros: parsed.katexMacros, throwOnError: true }))
})

test('delimiters, nonsequential parameters and expanding definitions are diagnosed', () => {
  const parsed = parse(document(String.raw`\def\csv#1,#2;{#1 and #2}
\def\space#1 #2{#1/#2}
\def\bad#2{#2}
\edef\early{\other}
\xdef\snapshot{\other}`, 'Visible text.'))
  for (const name of ['csv', 'space', 'bad', 'early', 'snapshot']) {
    assert.equal(parsed.katexMacros[`\\${name}`], undefined)
    assert.ok(parsed.diagnostics.some(d => d.code === 'TEX_UNSUPPORTED_MACRO_DEFINITION' && d.construct === name))
  }
  assert.match(parsed.body, /Visible text/)
})

test('replacement text does not install nested definitions and executable macros stay out of KaTeX', () => {
  const parsed = parse(document(String.raw`\def\outer{\def\inner{hidden}}
\def\dependent{\outer}`, 'Visible.'))
  for (const name of ['outer', 'inner', 'dependent']) assert.equal(parsed.katexMacros[`\\${name}`], undefined)
  assert.ok(parsed.diagnostics.some(d => d.code === 'TEX_EXECUTABLE_MACRO'))
})

test('body definitions retain original source without leaking backwards or into global math macros', () => {
  const parsed = parse(document('', String.raw`Before \local.

{\def\local#1{
\textbf{#1}}
\local{Inside}}

After \local.`))
  assert.equal(parsed.katexMacros['\\local'], undefined)
  const fallback = parsed.compatibilityDebug.blocks.find(b => b.environment === 'macro-definition')
  assert.ok(fallback?.unsupported)
  assert.match(fallback.markdown, /&#92;def/)
  assert.ok(parsed.diagnostics.some(d => d.construct === 'macro-definition' && d.fallback === 'source'))
  assert.match(parsed.body, /Before \\local/)
  assert.match(parsed.body, /After \\local/)
})

test('definitions inside formulas remain available to the native KaTeX parser', () => {
  const parsed = parse(document('', String.raw`Inline $\def\v#1{#1^2}\v x$ stays math.`))
  assert.equal(parsed.compatibilityDebug.blocks.some(b => b.environment === 'macro-definition'), false)
  assert.match(parsed.body, /\$\\def/)
  assert.doesNotThrow(() => katex.renderToString(String.raw`\def\v#1{#1^2}\v x`, { throwOnError: true }))
})
