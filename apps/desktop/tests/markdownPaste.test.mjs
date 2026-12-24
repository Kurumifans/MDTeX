import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs/promises'
import { imageName, saveImage, copyImages } from '../electron/markdownPaste.cjs'

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
  'base64',
)
async function temp(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mdtex-paste-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }))
  return dir
}
test('Markdown paste uses relative names, concurrent deduplication and original PNG bytes', async (t) => {
  const dir = await temp(t)
  const [a, b] = await Promise.all(
    ['稿#1.md', '另一个 文稿.markdown'].map((name) => saveImage(path.join(dir, name), png)),
  )
  assert.equal(a, b)
  assert.match(a, /^\.\/assets\/mdtex-[a-f0-9]{32}\.png$/)
  assert.deepEqual(await fs.readFile(path.join(dir, a)), png)
  assert.equal((await fs.readdir(path.join(dir, 'assets'))).length, 1)
})
test('Save As copies managed images only and refuses to overwrite a different file', async (t) => {
  const dir = await temp(t)
  const file = path.join(dir, 'original.md'),
    next = path.join(dir, '另存', 'draft.md')
  const ref = await saveImage(file, png)
  await fs.writeFile(path.join(dir, 'assets', 'unrelated.png'), png)
  const body = '![](<' + ref + '>)\n![](assets/unrelated.png)'
  await copyImages(file, next, body)
  const image = path.join(path.dirname(next), ref)
  assert.deepEqual(await fs.readFile(image), png)
  assert.deepEqual(await fs.readdir(path.dirname(image)), [path.basename(image)])
  await fs.writeFile(image, 'keep')
  await assert.rejects(copyImages(file, next, body), /未覆盖/)
  assert.equal(await fs.readFile(image, 'utf8'), 'keep')
})
test('reject empty data, executable markup and oversized images', () => {
  assert.throws(() => imageName(new Uint8Array()))
  assert.throws(() => imageName(Buffer.from('<svg onload="test"></svg>')))
  assert.throws(() => imageName(new Uint8Array(32 * 1024 * 1024 + 1)))
})
test('Markdown paste will not follow an assets directory junction', async (t) => {
  const dir = await temp(t)
  const other = await temp(t)
  await fs.symlink(other, path.join(dir, 'assets'), process.platform === 'win32' ? 'junction' : 'dir')
  await assert.rejects(saveImage(path.join(dir, 'note.md'), png))
  assert.deepEqual(await fs.readdir(other), [])
})
