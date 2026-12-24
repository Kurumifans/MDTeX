import test from 'node:test'
import assert from 'node:assert/strict'
import { disclosures, expanded, setExpanded, revealDisclosures } from '../src/lib/markdownFolds.ts'

test('disclosures preserve source offsets across CRLF, emoji, nesting and blank lines', () => {
  const text = ['😀标题', '<DETAILS open>', '<summary>外层</summary>', '', '<details>',
    '<summary>图表</summary>', '', 'Body', '', '</details>', 'After', '</DETAILS>', 'Next'].join('\r\n')
  const [outer, inner] = disclosures(text)
  assert.equal(outer.initial, true)
  assert.equal(inner.initial, false)
  assert.equal(text.slice(inner.body, inner.close).trim(), 'Body')
  assert.equal(text.slice(outer.to), 'Next')
  assert.equal(text.slice(inner.to, outer.close), 'After\r\n')
  assert.deepEqual([outer.first, inner.first, inner.last, outer.last], [1, 4, 9, 11])
})

test('literal examples, attribute values and incomplete blocks never silently fold the rest', () => {
  const example = '<details><summary>x</summary>\nbody\n</details>'
  const bad = new Set()
  const src = ['~~~html', example, '~~~', '<!--', example, '-->', '<pre>', example, '</pre>',
    '    <details>indented</details>', 'a <details>not a block</details>',
    '<details title="a > open"><summary>Title</summary>text</details>',
    '<details>', '<summary>WIP</summary>', 'tail'].join('\n')
  const folds = disclosures(src, bad)
  assert.equal(folds.length, 1)
  assert.equal(folds[0].inline, 'text')
  assert.equal(folds[0].initial, false)
  assert.deepEqual([...bad], [src.split('\n').length - 3])
})

test('same labels remain independent, stable after edits, and scoped by document', () => {
  const a = '<details><summary>Test</summary>\nold\n</details>'
  const src = a + '\n' + a
  const [first, second] = disclosures(src)
  const [updated] = disclosures('Intro\n' + src.replace('old', 'new text'))
  assert.notEqual(first.key, second.key)
  setExpanded('a.md', first, true)
  assert.equal(expanded('a.md', updated), true)
  assert.equal(expanded('a.md', second), false)
  assert.equal(expanded('b.md', first), false)
  setExpanded('a.md', updated, false)
  assert.equal(expanded('a.md', first), false)
})

test('a search result opens just its chain of ancestors', () => {
  const folds = disclosures('<details>\n<details>\ninside\n</details>\n</details>\n<details>other</details>')
  assert.equal(revealDisclosures('search.md', folds, 2), true)
  assert.deepEqual(folds.map(f => expanded('search.md', f)), [true,true,false])
  assert.equal(revealDisclosures('search.md', folds, 2), false)
})

