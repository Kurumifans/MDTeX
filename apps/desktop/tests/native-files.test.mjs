import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { readPaper, exportPaper } from '../electron/nativeFiles.cjs'
async function scratch(t) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'mdtex-native-'))
  t.after(() => fs.rm(base, { recursive: true, force: true }))
  const dir = path.join(base, '论文')
  await fs.mkdir(dir)
  return dir
}
test('constant path, inactive input, cyclic input and traversal guard', async (t) => {
  const dir = await scratch(t)
  const file = path.join(dir, 'main.tex')
  await fs.writeFile(
    file,
    '\\newcommand{\\folder}{.}\n\\input{\\folder/child}\n\\iffalse\n\\input{hidden}\n\\fi\n\\input{../outside}',
  )
  await fs.writeFile(path.join(dir, 'child.tex'), '\\input{main}')
  await fs.writeFile(path.join(dir, 'hidden.tex'), 'skip')
  await fs.writeFile(path.join(dir, '../outside.tex'), 'private')
  const r = await readPaper(file)
  assert.deepEqual(Object.keys(r.files), ['main.tex', 'child.tex'])
  assert.equal(Object.keys(r.edges).length, 2)
})
test('UTF8 BOM, mixed line endings, disjoint copy and invalid byte rejection', async (t) => {
  const dir = await scratch(t)
  const file = path.join(dir, 'main.tex')
  const raw = '\uFEFF一😀\r\n二\n三'
  await fs.writeFile(file, raw)
  const r = await readPaper(file)
  const out = await exportPaper(dir, r.files)
  assert.equal(await fs.readFile(path.join(out, 'main.tex'), 'utf8'), raw)
  assert.equal(await fs.readFile(file, 'utf8'), raw)
  await fs.writeFile(file, Buffer.from([0xc0, 0xaf]))
  await assert.rejects(readPaper(file))
  await assert.rejects(exportPaper(dir, { '../bad.tex': 'x' }))
})
test('rows may include diagrams before a TeX line break', async (t) => {
  const dir = await scratch(t),
    file = path.join(dir, 'main.tex')
  await fs.writeFile(file, '\\input{fig} \\\\[-0.3cm]\n\\input{no} forbidden')
  await fs.writeFile(path.join(dir, 'fig.tex'), 'diagram')
  await fs.writeFile(path.join(dir, 'no.tex'), 'not a simple input')
  const paper = await readPaper(file)
  assert.deepEqual(Object.keys(paper.files), ['main.tex', 'fig.tex'])
})
