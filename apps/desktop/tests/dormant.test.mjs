import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TabList } from '../electron/tabs.cjs'
import { sessionStore } from '../electron/session.cjs'
test('reserve 100 cold paths without panes, hydrate in place and retain selection', () => {
  const tabs = new TabList()
  const rows = Array.from({ length: 100 }, (_, i) => tabs.reserve(join(tmpdir(), i + '.txt')))
  const item = rows[45],
    key = item.key
  assert.equal(tabs.reserve(item.file.toUpperCase()), item)
  assert.equal(tabs.coldCandidates().length, 0)
  tabs.move(key, rows[0].key)
  const pane = { reader: { file: item.file }, id: 4 }
  tabs.update(pane, { items: [{ id: 'reader', dirty: false }], active: 'reader' })
  assert.equal(pane.active, key)
  assert.equal(tabs.items[0], item)
  assert.equal(tabs.items.length, 100)
  tabs.active = key
  assert.equal(tabs.relative(1), rows[0])
  assert.equal(tabs.relative(-1), rows.at(-1))
})
test('sleep protects current, dirty and pathless documents under byte and count pressure', () => {
  const list = new TabList()
  const pane = { id: 3 }
  list.update(pane, {
    items: [0, 1, 2, 3, 4].map((id) => ({ id, path: id === 2 ? undefined : id + '.md', dirty: id === 3 })),
    active: 4,
  })
  list.active = pane.active
  list.items[0].bytes = 100000
  list.items[0].used = 2
  list.items[1].used = 5
  assert.deepEqual(
    list.coldCandidates(5, 99999).map((t) => t.id),
    [0],
  )
  assert.deepEqual(
    list.coldCandidates(1).map((t) => t.id),
    [0, 1],
  )
})
test('editor can reuse a local id while an older document is asleep', () => {
  const tabs = new TabList(),
    pane = { id: 7, native: { pathFor: (x) => x } }
  const push = (file) =>
    tabs.update(pane, { items: file ? [{ id: '1', token: file, dirty: false }] : [], active: '1' })
  push('a.tex')
  const row = { ...tabs.items[0] }
  push()
  tabs.release(row, 0)
  push('b.tex')
  assert.notEqual(pane.active, row.key)
  assert.equal(tabs.items.length, 2)
  assert.equal(tabs.byFile('a.tex').pane, undefined)
  push()
  push('a.tex')
  assert.equal(pane.active, row.key)
})
test('unloaded files and bookmarks survive quit, restore off keeps bookmarks independent', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mdtex-dormant-'))
  try {
    const session = sessionStore(dir)
    const tabs = new TabList(),
      a = tabs.reserve(join(dir, 'a.md')),
      b = tabs.reserve(join(dir, 'b.epub'))
    session.remember(b.file, { top: 421, range: 600, chapter: 7, locked: true })
    session.save(tabs.items, a.key)
    const next = sessionStore(dir)
    assert.equal(next.active, a.file)
    assert.deepEqual(next.files, [a.file, b.file])
    next.save(tabs.items, a.key, false)
    const off = sessionStore(dir)
    assert.deepEqual(off.files, [])
    assert.equal(off.lookup(b.file).chapter, 7)
    assert.equal(off.lookup(b.file).top, 421)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
