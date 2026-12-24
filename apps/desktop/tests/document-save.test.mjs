import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, readFile, readdir, rm, rmdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { createDocumentSaveQueue } from '../src/lib/documentSaveQueue.ts'

const { saveDocumentAtomically } = createRequire(import.meta.url)('../electron/documentStorage.cjs')

async function withDocument(run) {
  const directory = await mkdtemp(path.join(tmpdir(), 'mdtex-document-save-test-'))
  const file = path.join(directory, 'paper.tex')
  try {
    await writeFile(file, 'original', 'utf8')
    await run(file, directory)
  } finally {
    for (const entry of await readdir(directory)) await rm(path.join(directory, entry))
    await rmdir(directory)
  }
}

test('saving replaces the original completely and removes the temporary file', async () => {
  await withDocument(async (file, directory) => {
    const content = '\\section{新段落}\n' + 'x'.repeat(300_000)
    assert.deepEqual(await saveDocumentAtomically(file, content, 'original'), { path: file, content })
    assert.equal(await readFile(file, 'utf8'), content)
    assert.deepEqual(await readdir(directory), ['paper.tex'])
  })
})

test('a restored stale document cannot overwrite edits made outside MDTeX', async () => {
  await withDocument(async (file, directory) => {
    await writeFile(file, 'edited externally', 'utf8')
    await assert.rejects(saveDocumentAtomically(file, 'stale editor draft', 'original'), /changed outside/)
    assert.equal(await readFile(file, 'utf8'), 'edited externally')
    assert.deepEqual(await readdir(directory), ['paper.tex'])
    // Save As follows the user's explicit native overwrite choice.
    await saveDocumentAtomically(file, 'chosen replacement')
    assert.equal(await readFile(file, 'utf8'), 'chosen replacement')
  })
})

test('a document removed externally is not silently recreated by ordinary Save', async () => {
  await withDocument(async (file, directory) => {
    await rm(file)
    await assert.rejects(saveDocumentAtomically(file, 'draft', 'original'), /moved\/deleted/)
    assert.deepEqual(await readdir(directory), [])
  })
})

test('disk conflict checks remain exact even when an external edit only changes line endings', async () => {
  await withDocument(async (file) => {
    await writeFile(file, 'first\r\nsecond\r\n', 'utf8')
    await assert.rejects(saveDocumentAtomically(file, 'my draft\n', 'first\nsecond\n'), /changed outside/)
    assert.equal(await readFile(file, 'utf8'), 'first\r\nsecond\r\n')
    await saveDocumentAtomically(file, 'my draft\n', 'first\r\nsecond\r\n')
    assert.equal(await readFile(file, 'utf8'), 'my draft\n')
  })
})

test('overlapping writes to one path detect stale expectations instead of overwriting', async () => {
  await withDocument(async (file, directory) => {
    const first = saveDocumentAtomically(file, 'first editor', 'original')
    const second = saveDocumentAtomically(file, 'second editor', 'original')
    const results = await Promise.allSettled([first, second])
    assert.equal(results[0].status, 'fulfilled')
    assert.equal(results[1].status, 'rejected')
    assert.equal(await readFile(file, 'utf8'), 'first editor')
    assert.deepEqual(await readdir(directory), ['paper.tex'])
  })
})

test('rapid saves retain invocation order and use the first save dialog path and disk version', async () => {
  const save = createDocumentSaveQueue()
  const calls = []
  let finishFirst
  const bridge = {
    saveDocument: async (payload) => {
      calls.push(payload)
      if (calls.length === 1) await new Promise(resolve => { finishFirst = resolve })
      return { path: payload.path ?? 'C:\\papers\\paper.tex', content: payload.content }
    },
  }
  const first = save('tab', { path: null, content: 'first', expectedContent: '' }, false, bridge)
  const second = save('tab', { path: null, content: 'second', expectedContent: '' }, false, bridge)
  await Promise.resolve()
  assert.equal(calls.length, 1)
  finishFirst()
  await Promise.all([first, second])
  assert.equal(calls[1].path, 'C:\\papers\\paper.tex')
  assert.equal(calls[1].expectedContent, 'first')
  assert.equal(calls[1].content, 'second')
})

test('Save As followed by Save targets the new path, and failures do not block later attempts', async () => {
  const save = createDocumentSaveQueue()
  const calls = []
  const bridge = {
    saveDocumentAs: async () => ({ path: 'new.tex', content: 'first' }),
    saveDocument: async (payload) => { calls.push(payload); return { path: payload.path, content: payload.content } },
  }
  const request = { path: 'old.tex', content: 'first', expectedContent: 'original' }
  await Promise.all([
    save('tab', request, true, bridge),
    save('tab', { ...request, content: 'second' }, false, bridge),
  ])
  assert.equal(calls[0].path, 'new.tex')
  assert.equal(calls[0].expectedContent, 'first')
  await assert.rejects(save('tab', request, false, { saveDocument: async () => { throw new Error('disk full') } }), /disk full/)
  assert.equal((await save('tab', request, false, bridge)).content, 'first')
})
