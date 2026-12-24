import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import session from '../electron/session.cjs'

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdtex-session-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'workspace-session.json')
  const tabs = ['A/main.tex', 'B/main.tex', '星空.epub', '草稿.md', 'note.txt', 'paper.docx']
    .map((name, key) => ({ key, file: path.join(dir, name) }))
  return { file, tabs, read: () => session.sessionStore(dir) }
}

test('restore ordered tabs and current file, excluding unsaved and closed tabs', t => {
  const { tabs, read } = fixture(t)
  const state = read()
  assert.equal(state.enabled, true)
  const anchor = { length: 1800, from: 332, offset: 0.4 }
  state.remember(tabs[0].file, { top: 112, range: 770, anchor })
  state.remember(tabs[1].file, { top: 320, range: 600, locked: true })
  state.remember(tabs[2].file, { top: 75, range: 120, chapter: 3 })
  const open = [tabs[4], tabs[0], tabs[2], tabs[5], tabs[3]]
  state.save([...open, { key: 6, file: null }], 2)
  const restored = read()
  assert.deepEqual(restored.files, open.map(row => row.file))
  assert.equal(restored.active, tabs[2].file)
  assert.deepEqual(restored.lookup(process.platform==='win32'?tabs[0].file.toUpperCase():tabs[0].file).anchor, anchor)
  assert.equal(restored.lookup(tabs[1].file).locked, true)
  assert.equal(restored.lookup(tabs[2].file).chapter, 3)
  restored.save([], null)
  assert.deepEqual(read().files, [])
})

test('turning auto-open off clears paths but retains bookmarks across restarts', t => {
  const { tabs, file, read } = fixture(t)
  const state = read()
  state.remember(tabs[3].file, { top: 75, range: 99 })
  state.save(tabs, 3, false)
  const disabled = read()
  assert.equal(disabled.enabled, false)
  disabled.save(tabs, 2)
  assert.equal(fs.readFileSync(file, 'utf8').includes('草稿.md'), false)
  assert.deepEqual(read().files, [])
  assert.equal(read().active, undefined)
  assert.equal(read().lookup(tabs[3].file).top, 75)
  disabled.save([tabs[0]], 0, true)
  assert.deepEqual(read().files, [tabs[0].file])
})

test('ignore corrupt state, unsupported paths, duplicates and invalid positions', t => {
  const { file, tabs, read } = fixture(t)
  fs.writeFileSync(file, '{')
  assert.deepEqual(read().files, [])
  const name = tabs[0].file
  fs.writeFileSync(file, JSON.stringify({
    files: ['relative.tex', null, name, name, name + '.exe'], active: tabs[2].file,
  }))
  const state = read()
  assert.deepEqual(state.files, [name])
  assert.equal(state.active, undefined)
  state.remember(name, { range: 20, top: Infinity })
  assert.equal(state.lookup(name), undefined)
  state.remember(name, { range: 20, top: 300, chapter: -1 })
  assert.equal(state.lookup(name).top, 20)
  assert.equal(state.lookup(name).chapter, undefined)
})

test('global layout and startup preferences survive a restart independently', t => {
  const { tabs, read } = fixture(t)
  const state = read()
  const file = tabs[0].file
  state.remember(file, { top: 90, range: 240 })
  state.save(tabs, 0, true, { format: 'txt', remember: false, zoom: 130, face: 1 })
  const restored = read()
  assert.equal(restored.settings.restore, true)
  assert.equal(restored.settings.remember, false)
  assert.equal(restored.settings.zoom, 130)
  assert.equal(restored.settings.format, 'txt')
  assert.equal(restored.lookup(file), undefined)
  restored.remember(file, { top: 8, range: 240 })
  restored.save(tabs, 0, false, { remember: true, zoom: 0, format: 'invalid' })
  const changed = read()
  assert.equal(changed.lookup(file).top, 90)
  assert.equal(changed.settings.face, 1)
  assert.equal(changed.settings.zoom, 60)
  assert.equal(changed.settings.format, 'current')
  assert.deepEqual(changed.files, [])
})

test('split width and focus anchors round trip with bounds and legacy defaults', t => {
  const { tabs, read } = fixture(t)
  const store = read()
  const anchor = {length: 1234, from: 555, offset: 0.75, focus: true}
  store.remember(tabs[0].file, {top: 120, range: 600, source: true, splitRatio: 62, anchor})
  store.remember(tabs[1].file, {top: 0, range: 20, splitRatio: 100})
  store.remember(tabs[3].file, {top: 0, range: 10})
  store.save(tabs, 0)
  const restored = read()
  assert.equal(restored.lookup(tabs[0].file).splitRatio, 62)
  assert.equal(restored.lookup(tabs[0].file).source, true)
  assert.deepEqual(restored.lookup(tabs[0].file).anchor, anchor)
  assert.equal(restored.lookup(tabs[1].file).splitRatio, 80)
  assert.equal(restored.lookup(tabs[3].file).splitRatio, undefined)
})
 
test('remember a shared dock width and independent file states without changing bookmarks', t => {
  const { tabs, read, file } = fixture(t)
  const state = read()
  const [a, b, c] = tabs.map(t => t.file)
  const position = { top: 150, range: 400, source: true, splitRatio: 42.5 }
  state.remember(a, position)
  state.setDock(a, true, 430)
  state.setDock(b, true, 475)
  state.setDock(b, false)
  state.setDock(c, true, 999999)
  state.save(tabs.slice(0, 2), 1)
  const restored = read()
  assert.deepEqual(restored.dock(process.platform==='win32'?a.toUpperCase():a), { agentOpen: true, agentWidth: 475 })
  assert.deepEqual(restored.dock(b), { agentOpen: false, agentWidth: 475 })
  assert.equal(restored.dock(c).agentOpen, true)
  assert.equal(restored.lookup(a).splitRatio, 42.5)
  assert.equal(restored.lookup(a).top, 150)
  assert.ok(!fs.readFileSync(file, 'utf8').includes('星空.epub'))
  restored.save([], null, false, { remember: false })
  assert.deepEqual(read().dock(a), { agentOpen: true, agentWidth: 475 })
  assert.deepEqual(read().files, [])
})

test('Latin Modern persists without widening the space and width enums', t => {
  const { tabs, read } = fixture(t)
  read().save(tabs, 0, true, { face: 3, width: 3, space: 3 })
  const { settings } = read()
  assert.equal(settings.face, 3)
  assert.equal(settings.width, 1)
  assert.equal(settings.space, 1)
})
