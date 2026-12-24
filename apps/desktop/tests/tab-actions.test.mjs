import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { TabList } from '../electron/tabs.cjs'
import { tabContext, closeTargets, locateTab } from '../electron/tabActions.cjs'

test('tab menu follows the clicked key and current visual order, even for dormant tabs', () => {
  const tabs = new TabList()
  const [a, b, c] = ['a.md', 'b.tex', 'c.epub'].map((f) => tabs.reserve(f))
  tabs.active = a.key
  assert.deepEqual(tabContext(tabs, b.key), { key: b.key, saved: true, active: false, hasRight: true })
  assert.equal(tabContext(tabs, c.key).hasRight, false)
  assert.deepEqual(closeTargets(tabs, b.key, 'others'), [a, c])
  assert.deepEqual(closeTargets(tabs, b.key, 'closeRight'), [c])
  tabs.move(c.key, b.key)
  assert.deepEqual(closeTargets(tabs, b.key, 'closeRight'), [])
  assert.equal(tabs.active, a.key)
  assert.equal(b.pane, undefined)
  tabs.forget(b)
  assert.equal(tabContext(tabs, b.key), undefined)
  assert.deepEqual(closeTargets(tabs, b.key, 'others'), [])
  assert.deepEqual(closeTargets(tabs, b.key, 'closeRight'), [])
})

test('draft file actions follow Save As, including when the file name stays unchanged', async () => {
  const tabs = new TabList()
  const pane = { id: 3 }
  const save = (file) => tabs.update(pane, { items: [{ name: 'draft.txt', id: 1, path: file }], active: 1 })
  save()
  const key = pane.active
  assert.equal(tabContext(tabs, key).saved, false)
  const messages = []
  await locateTab(tabs.get(key), {}, (s) => messages.push(s))
  assert.deepEqual(messages, ['请先保存文稿'])
  save('draft.txt')
  assert.equal(tabContext(tabs, key).saved, true)
})

test('reveal selects the exact document, falls back to a folder, and never opens a document', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'mdtex-tabs-'))
  const file = path.join(dir, '附录, [2026] #1.tex')
  const calls = []
  const shell = {
    showItemInFolder: (f) => calls.push(['select', f]),
    openPath: async (d) => {
      calls.push(['folder', d])
      return ''
    },
  }
  const notify = (msg) => calls.push(['message', msg])
  try {
    await writeFile(file, 'sample')
    await locateTab({ file }, shell, notify)
    await locateTab({ file: path.join(file, 'sub.md') }, shell, notify)
    await unlink(file)
    await locateTab({ file }, shell, notify)
    await locateTab({ file }, { ...shell, openPath: async () => 'failure' }, notify)
  } finally {
    await unlink(file).catch(() => {})
    await rmdir(dir)
  }
  await locateTab({ file }, shell, notify)
  await locateTab(undefined, shell, notify)
  const failure = ['message', '无法打开所在文件夹']
  assert.deepEqual(calls, [['select', file], failure, ['folder', dir], failure, failure])
})
