import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import tabs from '../electron/tabs.cjs'

const { TabList, paths, engine } = tabs
test('launcher accepts interleaved formats, relative paths and Windows spelling variants in order', () => {
  const cwd = path.resolve('project')
  const files = ['初稿.TEX', 'notes.md', '测 试.txt', 'read.EPUB', '稿件.docx', 'more.markdown']
  const actual = paths(['--mdtex-host', ...files, 'notes.md', './稿件.docx', 'other.pdf', null], cwd)
  assert.deepEqual(
    actual,
    files.map((name) => path.join(cwd, name)),
  )
  assert.deepEqual(actual.map(engine), ['tex', 'markdown', 'reader', 'reader', 'reader', 'markdown'])
})
test('global tab order and selection survive local state updates, rename and closing a different editor', () => {
  const list = new TabList()
  const tex = { id: 11, native: { pathFor: (token) => token + '.tex' } }
  const md = { id: 12 }
  const txt = { id: 13, reader: { file: 'notes.txt' } }
  const push = (pane, ...items) => list.update(pane, { active: '1', items })
  const a = { id: '1', token: 'first' }
  push(tex, a)
  push(md, { id: '1', path: 'intro.md' })
  push(txt, { id: '1' })
  push(tex, a, { id: '2', token: 'last' })
  list.active = md.active
  assert.equal(list.byFile('INTRO.MD').key, list.active)
  assert.equal(list.relative(-1).name, 'first.tex')
  assert.equal(list.relative(1).name, 'notes.txt')
  list.move(txt.active, tex.active)
  push(md, { id: '1', path: 'renamed.md', dirty: true })
  push(tex, a, { id: '2', token: 'last' })
  assert.deepEqual(
    list.model().map((t) => t.name),
    ['notes.txt', 'first.tex', 'renamed.md', 'last.tex'],
  )
  assert.equal(list.model().find((t) => t.active).dirty, true)
  assert.equal(list.byFile('intro.md'), undefined)
  push(tex)
  assert.equal(list.active, md.active)
  assert.equal(list.relative(1).key, txt.active)
  push(md)
  assert.equal(list.active, null)
  assert.equal(list.items.length, 1)
})
