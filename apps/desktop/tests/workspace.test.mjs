import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs/promises'
import { NativeWorkspace } from '../electron/nativeWorkspace.cjs'
import { exportPaper } from '../electron/nativeFiles.cjs'
import { saveDocumentAtomically } from '../electron/documentStorage.cjs'
async function fixture(t, writer) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mdtex-new-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'doc.tex'),
    child = path.join(dir, 'child.tex')
  await fs.writeFile(file, '\\input{child}\r\n')
  await fs.writeFile(child, '\ufeff中文\r\n')
  const ws = new NativeWorkspace(writer)
  const paper = await ws.open(file)
  return { dir, file, child, ws, ...paper }
}
test('conflict on child aborts preflight before root write', async (t) => {
  const { file, child, ws, token, files } = await fixture(t)
  await fs.writeFile(child, 'external')
  await assert.rejects(ws.save(token, { 'doc.tex': 'new', 'child.tex': 'mine' }), /外部/)
  assert.equal(await fs.readFile(file, 'utf8'), files['doc.tex'])
  assert.equal(await fs.readFile(child, 'utf8'), 'external')
})
test('save serializes concurrent clicks, rejects stale sessions and unknown targets', async (t) => {
  const { ws, token, file, child, files } = await fixture(t)
  await Promise.all(['a', 'b'].map((v) => ws.save(token, { 'child.tex': v })))
  assert.equal(await fs.readFile(child, 'utf8'), 'b')
  assert.equal(await fs.readFile(file, 'utf8'), files['doc.tex'])
  await assert.rejects(ws.save(token, { '../x.tex': 'x' }))
  await ws.open(file)
  await assert.rejects(ws.save(token, files))
})
test('partial failure is reported and can be retried', async (t) => {
  let fail = true
  const { ws, token, child } = await fixture(t, (f, ...args) => {
    if (f.endsWith('child.tex') && fail) throw Error('busy')
    return saveDocumentAtomically(f, ...args)
  })
  const changes = { 'doc.tex': 'a', 'child.tex': 'b' }
  await assert.rejects(ws.save(token, changes), /已写入 doc.tex/)
  fail = false
  assert.deepEqual(await ws.save(token, changes), ['child.tex'])
  assert.equal(await fs.readFile(child, 'utf8'), 'b')
})
test('failed export leaves no staging folder', async (t) => {
  const { dir } = await fixture(t)
  await assert.rejects(exportPaper(dir, { 'main.tex': 'x', '../bad.tex': 'oops' }))
  assert.deepEqual((await fs.readdir(dir)).sort(), ['child.tex', 'doc.tex'])
})
test('two open workspaces cannot overwrite a newer version and mixed endings survive', async (t) => {
  const { ws, token, child, file } = await fixture(t)
  const peer = new NativeWorkspace()
  const other = await peer.open(file)
  const edited = '\ufeff中😀\r\nA\nB\rC'
  await ws.save(token, { 'child.tex': edited })
  await assert.rejects(peer.save(other.token, { 'child.tex': 'old' }), /外部/)
  assert.deepEqual(await fs.readFile(child), Buffer.from(edited))
  assert.equal((await peer.open(file)).files['child.tex'], edited)
})
test('moved and read-only targets fail without leaving a temp file', async (t) => {
  const { ws, token, child, dir } = await fixture(t)
  await fs.chmod(child, 0o444)
  try {
    await assert.rejects(ws.save(token, { 'child.tex': 'edit' }))
  } finally {
    await fs.chmod(child, 0o666)
  }
  await fs.rename(child, child + '.moved')
  await assert.rejects(ws.save(token, { 'child.tex': 'edit' }))
  assert.deepEqual((await fs.readdir(dir)).sort(), ['child.tex.moved', 'doc.tex'])
})
