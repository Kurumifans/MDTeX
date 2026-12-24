import assert from 'node:assert/strict'
import test from 'node:test'
import { LatestParseQueue } from '../src/lib/parseProtocol.ts'
const input = source => ({ source, format: 'tex', project: null })
test('coalesces pending edits and never publishes stale parsing', () => {
  const sent = [], published = []
  const queue = new LatestParseQueue(x => sent.push(x), (x, reply) => published.push([x, reply]))
  queue.enqueue(input('a')); queue.enqueue(input('b')); queue.enqueue(input('c'))
  assert.equal(sent.length, 1)
  queue.receive({ id: sent[0].id, error: 'obsolete' })
  assert.equal(published.length, 0)
  assert.equal(sent[1].input.source, 'c')
  queue.receive({ id: sent[1].id, document: {} })
  assert.equal(published[0][0].source, 'c')
})
test('project/tab invalidation suppresses an in-flight result, then resumes', () => {
  const sent = [], published = []
  const queue = new LatestParseQueue(x => sent.push(x), x => published.push(x))
  queue.enqueue(input('old')); queue.invalidate()
  queue.receive({ id: sent[0].id, document: {} })
  assert.equal(published.length, 0)
  queue.enqueue(input('new'))
  queue.receive({ id: sent[0].id, document: {} })
  assert.equal(published.length, 0)
  queue.receive({ id: sent[1].id, error: 'latest failure' })
  assert.equal(published[0].source, 'new')
})
