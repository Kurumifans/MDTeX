import { test } from 'node:test'
import assert from 'node:assert/strict'
import { markdownOffset } from '../src/lib/markdownCaret.ts'

test('Markdown hit testing preserves title and inline delimiters', () => {
  assert.equal(markdownOffset('# 星光与距离\n', [], '星光与距离', 1), 3)
  assert.equal(markdownOffset('这是 **正文**。', ['这是 '], '正文', 1), 6)
  assert.equal(markdownOffset('🌙 *月亮*', ['🌙 '], '月亮', 1), 5)
})
test('Markdown hit testing distinguishes duplicate formatted words', () => {
  const source = '光与**光**，还有光'
  assert.equal(markdownOffset(source, ['光与'], '光', 1), 5)
  assert.equal(markdownOffset(source, ['光与', '光'], '，还有光', 4), source.length)
  assert.equal(markdownOffset('a &amp; b', [], 'a & b', 3), null)
})
