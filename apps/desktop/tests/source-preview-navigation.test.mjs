import assert from 'node:assert/strict'
import test from 'node:test'
import { mapPreviewSourceRange, rankPreviewAnchors } from '../src/lib/sourcePreviewNavigation.ts'
import { parseTexDocumentSource } from '../src/lib/texDocumentAdapter.ts'

const anchor = (id, start, end, kind = 'paragraph') => ({
  id, sourceLineStart: start, sourceLineEnd: end, kind, summary: id,
})
test('a source line inside an equation selects its enclosing block', () => {
  const anchors = [anchor('intro', 2, 5), anchor('math', 9, 14, 'equation'), anchor('end', 20, 22)]
  assert.equal(rankPreviewAnchors(anchors, 12)[0].id, 'math')
})
test('blank lines choose the nearest content, preferring the previous block for ties', () => {
  assert.equal(rankPreviewAnchors([anchor('next', 12, 14), anchor('previous', 7, 8)], 10)[0].id, 'previous')
})
test('hidden raw blocks do not intercept navigation and input order stays unchanged', () => {
  const anchors = [anchor('raw', 1, 100, 'raw'), anchor('late', 50, 60), anchor('early', 10, 15)]
  assert.equal(rankPreviewAnchors(anchors, 11)[0].id, 'early')
  assert.equal(anchors[0].id, 'raw')
  assert.deepEqual(rankPreviewAnchors([], 1), [])
})
test('multiline title anchors refer to their original declaration in the preamble', () => {
  const source = '\\documentclass{article}\n% \\title{ignored}\n\\title{Real\n\\textbf{title}}\n\\begin{document}\nBody.\n\\end{document}'
  const parsed = parseTexDocumentSource(source)
  const title = parsed.previewAnchors.find(item => item.summary === 'Document title')
  assert.equal(title.sourceLineStart, 3)
  assert.equal(title.sourceLineEnd, 4)
  assert.equal(rankPreviewAnchors(parsed.previewAnchors, 4)[0].id, title.id)
})

test('reverse navigation selects the full original equation with CRLF input', () => {
  const before = 'Intro\r\n\\begin{equation}\r\nx=1\r\n\\end{equation}\r\nEnd'
  const after = before.replaceAll('\r\n', '\n')
  const range = mapPreviewSourceRange(before, after, 2, 4)
  assert.equal(after.slice(range.from, range.to), '\\begin{equation}\nx=1\n\\end{equation}')
})

test('pending insertion before a preview block keeps its source correspondence', () => {
  const before = 'Intro\n\nTarget paragraph\nEnd'
  const after = 'Longer intro\nExtra line\n\nTarget paragraph\nEnd'
  const range = mapPreviewSourceRange(before, after, 3, 3)
  assert.equal(after.slice(range.from, range.to), 'Target paragraph')
})

test('pending changes inside a block are included and deleted text maps to a valid cursor', () => {
  const before = 'Intro\nTarget paragraph\nEnd'
  const after = 'Intro\nTarget revised paragraph\nEnd'
  const range = mapPreviewSourceRange(before, after, 2, 2)
  assert.equal(after.slice(range.from, range.to), 'Target revised paragraph')
  const removed = 'Intro\n\nEnd'
  const deleted = mapPreviewSourceRange(before, removed, 2, 2)
  assert.equal(deleted.from, deleted.to)
  assert.ok(deleted.from <= removed.length)
})
