import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import ts from 'typescript'

const { saveDocumentAtomically } = createRequire(import.meta.url)('../electron/documentStorage.cjs')
const source = ts.createSourceFile('main.cjs', readFileSync(new URL('../electron/main.cjs', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
function productionFunction(name, dependencies) {
  const node = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name)
  assert.ok(node)
  return new Function(...Object.keys(dependencies), `${node.getText(source)}; return ${name}`)(...Object.values(dependencies))
}

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(tmpdir(), 'mdtex-open-directory-'))
  const first = path.join(root, '论文目录')
  const second = path.join(root, 'another folder')
  await fs.mkdir(first)
  await fs.mkdir(second)
  const a = path.join(first, 'a.tex')
  const b = path.join(second, 'b.md')
  const settings = path.join(root, 'file-dialog-settings.json')
  await fs.writeFile(a, 'first')
  await fs.writeFile(b, 'second')
  t.after(async () => {
    for (const file of [a, b, settings]) await fs.rm(file, { force: true })
    for (const directory of [first, second, root]) await fs.rmdir(directory)
  })
  const app = { getPath: name => name === 'userData' ? root : tmpdir() }
  const dependencies = { app, fs, path, saveDocumentAtomically }
  const remember = productionFunction('rememberOpenedDirectory', dependencies)
  const getDefault = () => productionFunction('getDefaultOpenPath', dependencies)()
  const {readerExtension} = createRequire(import.meta.url)('../electron/readerLaunch.cjs')
  const read = productionFunction('readOpenableDocuments', {
    fs, path, readerExtension, rememberOpenedDirectory: remember,
    readerExtensions: createRequire(import.meta.url)('../electron/readerLaunch.cjs').readerExtensions,
    isOpenableDocumentPath: productionFunction('isOpenableDocumentPath', { path, readerExtension, OPENABLE_DOCUMENT_EXTENSIONS: new Set(['.md', '.markdown', '.tex', '.txt']) }),
  })
  return { a, b, first, second, settings, remember, getDefault, read, dependencies }
}

test('the last successfully opened directory persists across fresh settings readers', async t => {
  const f = await fixture(t)
  assert.equal(await f.getDefault(), tmpdir())
  assert.equal((await f.read([f.a, f.b])).length, 2)
  assert.equal(await f.getDefault(), f.second)
  assert.equal(JSON.parse(await fs.readFile(f.settings, 'utf8')).lastOpenDirectory, f.second)
  await f.read([f.a, path.join(f.second, 'missing.tex'), path.join(f.second, 'unsupported.pdf')])
  assert.equal(await f.getDefault(), f.first)
  await f.read([path.join(f.second, 'missing.tex')])
  assert.equal(await f.getDefault(), f.first)
})

test('invalid settings and missing or non-directory locations fall back safely', async t => {
  const f = await fixture(t)
  for (const content of ['broken JSON', JSON.stringify({ lastOpenDirectory: 'relative' }), JSON.stringify({ lastOpenDirectory: f.a }), JSON.stringify({ lastOpenDirectory: path.join(f.first, 'deleted') })]) {
    await fs.writeFile(f.settings, content)
    assert.equal(await f.getDefault(), tmpdir())
  }
})

test('a settings write failure does not prevent opening a document', async t => {
  const f = await fixture(t)
  const warnings = []
  const remember = productionFunction('rememberOpenedDirectory', {
    ...f.dependencies,
    saveDocumentAtomically: async () => { throw Error('write denied') },
    console: { warn: (...args) => warnings.push(args) },
  })
  await assert.doesNotReject(remember(f.a))
  assert.equal(warnings.length, 1)
  assert.equal(await fs.readFile(f.a, 'utf8'), 'first')
})

test('the Open dialog uses the remembered directory and cancellation leaves it unchanged', async t => {
  const f = await fixture(t)
  await f.read([f.a])
  let callback
  function visit(node) {
    if (ts.isCallExpression(node) && node.expression.getText(source) === 'ipcMain.handle' && node.arguments[0]?.text === 'document:open') callback = node.arguments[1]
    ts.forEachChild(node, visit)
  }
  visit(source)
  assert.ok(callback)
  let options
  const dependencies = {
    host: undefined,
    bookExtensions: createRequire(import.meta.url)('../electron/readerLaunch.cjs').bookExtensions,
    getDefaultOpenPath: f.getDefault,
    OPENABLE_DOCUMENT_EXTENSIONS: new Set(['.md', '.markdown', '.txt', '.tex']),
    dialog: { showOpenDialog: async value => { options = value; return { canceled: true, filePaths: [] } } },
    readOpenableDocuments: () => { throw Error('Cancellation must not read or remember files') },
  }
  const open = new Function(...Object.keys(dependencies), `return ${callback.getText(source)}`)(...Object.values(dependencies))
  assert.equal(await open(), null)
  assert.equal(options.defaultPath, f.first)
  assert.deepEqual(options.filters[0].extensions, ['md', 'markdown', 'txt', 'tex'])
  assert.equal(await f.getDefault(), f.first)
})
