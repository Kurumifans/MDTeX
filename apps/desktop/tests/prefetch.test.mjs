import { test } from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import fs from 'node:fs/promises'
import path from 'node:path'
import scheduler from '../electron/prefetch.cjs'
import session from '../electron/session.cjs'
const { rank, quota, strategy, IdleQueue, version, fresh, MiB } = scheduler

test('preload limits and partial reads are independent of document count and size', () => {
  assert.deepEqual([1, 2, 5, 6, 15, 16, 50, 51, 101].map(quota), [0, 1, 4, 5, 5, 2, 2, 1, 1])
  assert.equal(strategy('note.txt', MiB), 'full')
  assert.equal(strategy('note.TXT', 100 * MiB), 'slice')
  assert.equal(strategy('note.txt', 129 * MiB), null)
  for (const ext of ['epub', 'docx', 'md']) assert.equal(strategy('source.' + ext, 8 * MiB), 'range')
  assert.equal(strategy('file.tex', 2 * MiB), 'range')
})
test('hover, learned transitions, neighbors and recency exclude current, dirty, remote and live tabs', () => {
  const tabs = Array.from({ length: 18 }, (_, i) => ({ key: String(i), file: i + '.txt', used: i }))
  tabs[17].file = '\\\\server\\share\\doc.txt'
  tabs[16].dirty = true
  tabs[15].pane = {}
  const edges = new Map([['4', '7']])
  const result = rank(tabs, '4', '8', edges).map((t) => t.key)
  assert.deepEqual(result.slice(0, 5), ['8', '7', '5', '3', '14'])
  assert.equal(result.length, 14)
  assert.equal(rank(tabs.slice(0, 12), '4', '', new Map())[0].key, '11')
  assert.deepEqual(rank(tabs, null, '', edges), [])
})
test('activity defers an idle job, concurrent ticks do not overlap and stop prevents restart', async () => {
  let clock = 0,
    calls = 0,
    release
  const queue = new IdleQueue(
    async () => {
      calls++
      await new Promise((r) => {
        release = r
      })
      return true
    },
    () => clock,
  )
  queue.defer()
  clock = 300
  queue.defer()
  clock = 500
  await queue.tick()
  assert.equal(calls, 0)
  clock = 900
  const first = queue.tick()
  await queue.tick()
  queue.stop()
  release()
  await first
  await queue.tick()
  assert.equal(calls, 1)
})
test('short hovers cancel without speculative work and sustained hover wins', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const queue = new IdleQueue(() => false)
  queue.hover('old')
  t.mock.timers.tick(80)
  queue.hover('')
  t.mock.timers.tick(110)
  assert.equal(queue.hint, '')
  queue.hover('new')
  t.mock.timers.tick(101)
  assert.equal(queue.hint, 'new')
  queue.stop()
})
test('stale or deleted sources are rejected and recency persists without changing tab order', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mdtex-prefetch-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const a = path.join(dir, 'a.txt'),
    b = path.join(dir, 'b.tex')
  await fs.writeFile(a, 'first')
  const stamp = version(await fs.stat(a))
  assert.ok(await fresh(a, stamp))
  await fs.writeFile(a, 'replacement')
  assert.equal(await fresh(a, stamp), false)
  await fs.unlink(a)
  assert.equal(await fresh(a, stamp), false)
  const rows = [
    { key: 'a', file: a, used: 4 },
    { key: 'b', file: b, used: 2 },
  ]
  session.sessionStore(dir).save(rows, 'a')
  assert.deepEqual(session.sessionStore(dir).files, [a, b])
  assert.deepEqual(session.sessionStore(dir).recent, [b, a])
  session.sessionStore(dir).save(rows, 'a', false)
  assert.deepEqual(session.sessionStore(dir).recent, [])
})
