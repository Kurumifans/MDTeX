import assert from 'node:assert/strict'
import test from 'node:test'
import { highlightSource } from '../src/lib/sourceSyntax.ts'

function tokens(source, format) {
  return highlightSource(source, format).map(s => ({ text: source.slice(s.from, s.to), kind: s.className }))
}
const has = (result, text, kind) => result.some(t => t.text.includes(text) && t.kind.includes(kind))

test('TeX distinguishes commands, comments, numbers and escaped percent signs', () => {
  const result = tokens(String.raw`\section{Methods} 25\% valid % comment`, 'tex')
  assert.ok(has(result, '\\section', 'command'))
  assert.ok(!has(result, '25', 'number'))
  assert.ok(has(result, '\\%', 'command'))
  assert.ok(has(result, '% comment', 'comment'))
  assert.ok(!has(result, 'valid', 'comment'))
})

test('Markdown highlights structure and nested math without changing source ranges', () => {
  const source = '# Heading\n\n**bold** and [link](https://example.com)\n\n$\\alpha_1 + 2$\n\n$$\n\\frac{1}{2}\n$$'
  const result = tokens(source)
  assert.ok(has(result, 'Heading', 'heading'))
  assert.ok(has(result, 'bold', 'strong'))
  assert.ok(has(result, 'https://example.com', 'link'))
  assert.ok(has(result, '\\alpha', 'command'))
  assert.ok(has(result, '\\frac', 'command'))
  const spans = highlightSource(source)
  assert.ok(spans.every((s, i) => s.from < s.to && (!i || s.from >= spans[i - 1].to)))
})

test('Markdown code literals and escaped dollars stay outside math parsing', () => {
  const result = tokens('`$\\alpha$` and \\$plain\n\n```text\n$\\beta$\n```')
  assert.ok(!result.some(t => t.kind.includes('command')))
})

test('TeX fences and backslash math delimiters receive TeX highlighting', () => {
  const result = tokens('```latex\n\\section{A}\n```\n\n\\(\\alpha + 1\\) and \\[\\beta\\]')
  assert.ok(has(result, '\\section', 'command'))
  assert.ok(has(result, '\\alpha', 'command'))
  assert.ok(has(result, '\\beta', 'command'))
})

test('prose identifiers, years and citation keys are not split into numeric highlights', () => {
  const source = String.raw`The KM3NeT Collaboration reported KM3-230213A in 2025. RA = $94.3\circ$ and Dec = $-7.8\circ$~\cite{KM3NeT:2025npi}.`
  const result = tokens(source, 'tex')
  const numeric = result.filter(t => t.kind.includes('number')).map(t => t.text)
  assert.deepEqual(numeric, ['94.3', '7.8'])
  assert.ok(has(result, '\\cite', 'command'))
  assert.ok(has(result, '\\circ', 'command'))
})

test('leaving math restores neutral prose in TeX and Markdown compatibility output', () => {
  for (const format of ['tex', 'markdown']) {
    const source = String.raw`KM3NeT $220^{+570}_{-110}$ KM3-230213A 2025 and \(7.8\) end94.`
    const numeric = tokens(source, format).filter(t => t.kind.includes('number')).map(t => t.text)
    assert.deepEqual(numeric, ['220', '570', '110', '7.8'])
  }
})

test('comments and escaped math delimiters do not activate formula highlighting', () => {
  const source = String.raw`Cost \$25; KM3NeT % $94.3$ in a comment
Plain 2025. $2$ plain 123.`
  const numeric = tokens(source, 'tex').filter(t => t.kind.includes('number')).map(t => t.text)
  assert.deepEqual(numeric, ['2'])
})
