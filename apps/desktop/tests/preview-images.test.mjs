import assert from 'node:assert/strict'
import test from 'node:test'
import { validatePreviewImages } from '../src/lib/previewImages.ts'

function options(body, readPathInfo, controller = new AbortController()) {
  return {
    renderedDocument: { body, bodyLineOffset: 3 },
    resolutionBasePath: 'C:/papers/draft.md',
    readPathInfo,
    signal: controller.signal,
  }
}

test('repeated missing images share IO but retain each source diagnostic', async () => {
  let reads = 0
  const diagnostics = await validatePreviewImages(options('![](missing.png)\n![](missing.png)', async () => {
    reads++
    return { path: 'C:/papers/missing.png', exists: false, isFile: false }
  }))
  assert.equal(reads, 1)
  assert.deepEqual(diagnostics.map(d => d.line), [4, 5])
  assert.ok(diagnostics.every(d => d.message.includes('C:/papers/missing.png')))
})

test('obsolete refresh stops after its pending IO completes', async () => {
  const controller = new AbortController()
  let complete
  let reads = 0
  const pending = validatePreviewImages(options('![](one.svg)\n![](two.png)', () => {
    reads++
    return new Promise(resolve => { complete = resolve })
  }, controller))
  controller.abort()
  complete({ path: 'one.svg', exists: true, isFile: true })
  assert.deepEqual(await pending, [])
  assert.equal(reads, 1)
})

test('already cancelled refresh starts no filesystem work', async () => {
  const controller = new AbortController()
  controller.abort()
  assert.deepEqual(await validatePreviewImages(options('![](one.png)', () => {
    assert.fail('cancelled work must not read files')
  }, controller)), [])
})

test('SVG fallback and missing fallback diagnostics are preserved', async () => {
  const reads = []
  const result = await validatePreviewImages(options('![](plot.svg)', async ({ targetPath }) => {
    reads.push(targetPath)
    return { path: targetPath, exists: targetPath.endsWith('.svg') || targetPath.endsWith('.png'), isFile: true }
  }))
  assert.deepEqual(result, [])
  assert.deepEqual(reads, ['plot.svg', 'plot.pdf', 'plot.png'])
  const missing = await validatePreviewImages(options('![](plot.svg)', async ({ targetPath }) => ({
    path: targetPath, exists: targetPath.endsWith('.svg'), isFile: true,
  })))
  assert.equal(missing[0].severity, 'warning')
  assert.match(missing[0].message, /fallback/)
})

test('filesystem failures become diagnostics and a later refresh retries', async () => {
  let reads = 0
  const opts = options('![](plot.png)', async () => {
    reads++
    if (reads === 1) throw new Error('offline')
    return { path: 'plot.png', exists: true, isFile: true }
  })
  assert.match((await validatePreviewImages(opts))[0].message, /offline/)
  assert.deepEqual(await validatePreviewImages(opts), [])
  assert.equal(reads, 2)
})

test('external URLs skip filesystem validation; unsaved relative paths explain resolution', async () => {
  const opts = options('![](https://example.com/a.png)\n![](local.png)', () => {
    assert.fail('no resolvable local files')
  })
  opts.resolutionBasePath = null
  const diagnostics = await validatePreviewImages(opts)
  assert.equal(diagnostics.length, 1)
  assert.equal(diagnostics[0].line, 5)
  assert.match(diagnostics[0].message, /Save the document/)
})
