import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs/promises'
import { isReaderFile, readerExtension } from '../electron/readerLaunch.cjs'
import { strategy, MiB } from '../electron/prefetch.cjs'
import { compile, release, sync, engine } from '../electron/texProof.cjs'

test('compound format routing requires an exact extension, including for uppercase names', () => {
  for (const ext of ['AZW', 'prc', 'FB2', 'Fb2.Zip', 'fbz', 'FB2Z', 'cbZ', 'cbr', 'cb7', 'CBT', 'djv', 'DjVu']) {
    const file = path.resolve('a.b.' + ext)
    assert.equal(readerExtension(file), '.' + ext.toLowerCase())
    assert.equal(isReaderFile(file), true)
    assert.equal(strategy(file, 1000), 'range')
    assert.equal(strategy(file, 129 * MiB), null)
  }
  for (const ext of ['zip', 'rar', '7z', 'tar', 'fb2.zip.bak', 'notfb2.zip', 'pdf']) {
    assert.equal(isReaderFile(path.resolve('book.' + ext)), false)
  }
  assert.equal(strategy('a.epub', MiB), 'full')
})
test('engine selection allows only supported TeX engines and respects explicit hints', () => {
  assert.equal(engine('\\documentclass{article}'), 'pdflatex')
  assert.equal(engine('\\documentclass[UTF8]{ctexart}'), 'xelatex')
  assert.equal(engine('% !TEX program = LuaLaTeX\n中文'), 'lualatex')
  assert.equal(engine('% !TEX program = external-tool\n'), 'pdflatex')
})
test('proof positions require a live session', async () => {
  await assert.rejects(sync('closed', {}), /重新编译/)
})
test('round trip via a local TeX installation, reject stale locations', {
  skip: process.env.MDTEX_TEST_TEX !== '1',
}, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mdtex-synctex-'))
  const token = Symbol()
  try {
    const name = 'proof.tex'
    const file = path.join(dir, name)
    await fs.writeFile(file, '\\documentclass{article}\n\\begin{document}\nFirst.\n\\newpage\nSecond.\n\\end{document}')
    const { bytes, version } = await compile(file, token, () => true)
    assert.equal(bytes.subarray(0, 5).toString(), '%PDF-')
    const query = { version, kind: 'view', file: name, line: 5 }
    const pos = await sync(token, query)
    assert.equal(pos.page, 2)
    const back = await sync(token, { version, kind: 'edit', ...pos })
    assert.equal(back.file, name)
    assert.equal(back.line, 5)
    await assert.rejects(sync(token, { ...query, file: '../external.tex' }), /无效/)
    await assert.rejects(sync(token, { ...query, version: 'old' }), /重新编译/)
    assert.deepEqual(await fs.readdir(dir), [name])
  } finally {
    release(token)
    await fs.rm(dir, { recursive: true, force: true })
  }
})
