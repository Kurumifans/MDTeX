import test from 'node:test'
import assert from 'node:assert/strict'
import { parseSourceByFormat } from '../src/lib/documentParser.ts'

test('Markdown navigation retains YAML offsets and complete block ranges without changing source', () => {
 const source = ['---','title: Test','---','# Heading','','paragraph','continued','','- first','  - nested','- second','','```tex','\\begin{comment}','```','','$$','x = y','$$','','| a | b |','|---|---|','| 1 | 2 |'].join('\n')
 const parsed = parseSourceByFormat(source, 'markdown')
 assert.equal(parsed.body, source.split('\n').slice(3).join('\n'))
 assert.deepEqual(parsed.previewAnchors.map(a => [a.sourceLineStart,a.sourceLineEnd]), [[4,4],[6,7],[9,11],[13,15],[17,19],[21,23]])
 assert.equal(parsed.previewAnchors[2].kind, 'list')
 assert.equal(parsed.previewAnchors[4].kind, 'equation')
})

test('Markdown reference definitions do not become preview targets and CRLF ranges remain correct', () => {
 const parsed = parseSourceByFormat('[link][id]\r\n\r\n[id]: https://example.org\r\n\r\n## Last', 'markdown')
 assert.deepEqual(parsed.previewAnchors.map(a => [a.sourceLineStart,a.sourceLineEnd]), [[1,1],[5,5]])
 assert.deepEqual(parseSourceByFormat('', 'markdown').previewAnchors, [])
})
