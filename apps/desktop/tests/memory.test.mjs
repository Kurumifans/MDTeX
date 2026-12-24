import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs/promises'
import chunks from '../electron/textChunks.cjs'
import missing from '../electron/missing.cjs'
import tabs from '../electron/tabs.cjs'

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mdtex-memory-'))
  t.after(() => fs.rm(dir, { force: true, recursive: true }))
  return path.join(dir, 'doc.txt')
}
test('clean missing entries only under an accessible local parent', async (t) => {
  const file = await fixture(t)
  const roots = new Set([path.parse(file).root.toLowerCase()])
  assert.equal(await missing.missing(file, roots), true)
  assert.equal(await missing.missing(path.join(file, 'missing.txt'), roots), false)
  await fs.writeFile(file, 'a')
  assert.equal(await missing.missing(file, roots), false)
  assert.equal(missing.local('\\\\server\\share\\doc.txt'), false)
  assert.equal(missing.local('C:\\Users\\a\\OneDrive - work\\doc.txt'), false)
  if (process.platform === 'win32') assert.equal(await missing.missing(file, new Set()), false)
})
test('shared reader keeps an independent dirty flag, path and key per token', () => {
  const files = ['a.txt', 'b.docx', 'c.epub']
  const set = new tabs.TabList()
  const pane = { id: 17, reader: { pathFor: (id) => files[Number(id)] } }
  const ids = files.map((file) => set.reserve(file).key)
  const items = files.map((_, i) => ({ id: String(i), dirty: i === 1 }))
  set.update(pane, { items, active: '1' })
  assert.equal(pane.active, ids[1])
  files[0] = 'new.txt'
  set.update(pane, { items: items.slice(0, 2), active: '0' })
  assert.equal(set.items.length, 2)
  assert.equal(set.byFile(files[0]).key, ids[0])
  assert.equal(set.byFile(files[1]).dirty, true)
  assert.equal(set.get(ids[2]), undefined)
})
test('bounded decoder retains BOM, CRLF crossing chunk, astral Unicode and mixed endings', async (t) => {
  const file = await fixture(t)
  const raw = '\ufeff' + 'a'.repeat(2097148) + '\r\n' + 'b'.repeat(2097149) + '😀\n中文\rend'
  await fs.writeFile(file, raw)
  const state = { file }
  let doc = '',
    parts = 0
  for await (const part of chunks.readChunks(state)) {
    doc += part.text
    parts++
  }
  assert.equal(parts, 3)
  assert.ok(doc === raw.slice(1).replace(/\r\n?/g, '\n'))
  assert.ok(state.codec.encode(doc).equals(await chunks.baseline(state)))
  await fs.writeFile(file, 'CHANGED')
  await assert.rejects(chunks.baseline(state), /外部修改/)
})
test('invalid UTF-8 falls back without publishing a partial document', async (t) => {
  const file = await fixture(t)
  await fs.writeFile(file, Buffer.from([0xff, 0xfe, 0x31, 0x00]))
  const state = { file }
  await assert.rejects(chunks.readChunks(state).next(), TypeError)
  assert.equal(state.codec, undefined)
})
test('chunk loading rejects file changes before final commit', async (t) => {
  const file = await fixture(t)
  await fs.writeFile(file, 'A'.repeat(3 * 1024 * 1024))
  const state = { file }
  const stream = chunks.readChunks(state)
  assert.equal((await stream.next()).value.last, false)
  await fs.appendFile(file, 'change')
  await assert.rejects(stream.next(), /文件已改变/)
  assert.equal(state.digest, undefined)
})

test('saving streamed UTF-8 resets its digest and EOL map without retaining file-sized buffers', async (t) => {
  const file = await fixture(t)
  const s = { file }
  for (const raw of ['\ufeff' + '中文\r\nx\ny\r'.repeat(25000), '短文\n', 'line']) {
    const bytes = Buffer.from(raw)
    await fs.writeFile(file, bytes)
    chunks.saved(s, bytes)
    assert.equal(s.bytes, undefined)
    assert.equal(s.codec.text, undefined)
    assert.ok(
      s.codec.encode(raw.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n')).equals(await chunks.baseline(s)),
    )
  }
})
