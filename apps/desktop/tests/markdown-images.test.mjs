import assert from 'node:assert/strict'
import test from 'node:test'
import MarkdownIt from 'markdown-it'
import {
  enableLocalImages,
  imageReferences,
  localImagePath,
  readImageDestination,
} from '../src/lib/markdownImages.ts'
import { validatePreviewImages } from '../src/lib/previewImages.ts'

const md = new MarkdownIt().use(enableLocalImages)
function image(source, env = {}) {
  return md.parseInline(source, env)[0].children.find((token) => token.type === 'image')
}

test('markdown image destinations decode exactly once, including native Windows paths', () => {
  for (const [input, expected] of [
    ['图像.png', '图像.png'],
    ['../图 1/plot (a).png', '../图 1/plot (a).png'],
    ['<../图 1/plot (a).png> "Caption"', '../图 1/plot (a).png'],
    ['a%20b.png', 'a b.png'],
    ['a%2520b.png', 'a%20b.png'],
    ['100%.png', '100%.png'],
    ['a#b.png', 'a#b.png'],
    [String.raw`C:\论文\fig 1.png`, 'C:/论文/fig 1.png'],
    [String.raw`.\图\pic.png`, './图/pic.png'],
    ['file:///C:/%E5%9B%BE/plot%201.png', 'C:/图/plot 1.png'],
  ]) {
    const token = image('![pic](' + input + ') and text')
    assert.equal(localImagePath(token?.attrGet('src') ?? ''), expected, input)
  }
  assert.equal(image('![x](a b.png "text")').attrGet('title'), 'text')
  assert.equal(readImageDestination('a(b).png) end', 0).path, 'a(b).png')
})

test('block rendering uses the correct document references and ignores fenced definitions', () => {
  const source = '![pic][label]\n\n~~~\n[label]: ignored.png\n~~~\n\n[label]: <图 1.png> "title"'
  const env = imageReferences(md, source)
  const pic = image('![pic][label]', env)
  assert.equal(localImagePath(pic.attrGet('src')), '图 1.png')
  assert.equal(pic.attrGet('title'), 'title')
  assert.equal(image('![pic][label]'), undefined)
})

test('local image support does not enable arbitrary links or change code and remote images', () => {
  assert.equal(md.renderInline('[local](file:///C:/test.txt)').includes('<a '), false)
  assert.equal(image('![bad](javascript:alert(1))'), undefined)
  assert.equal(image('`![x](a b.png)`'), undefined)
  for (const url of ['https://example.com/a.png', '//example.com/a.png', 'data:image/png;base64,AAAA']) {
    assert.equal(image('![x](' + url + ')').attrGet('src'), url)
    assert.equal(localImagePath(url), null)
  }
})

test('diagnostics check the same local files as the preview and skip code samples', async () => {
  const targets = []
  const diagnostics = await validatePreviewImages({
    renderedDocument: {
      body: [
        '~~~',
        '![example](ignore.png)',
        '~~~',
        '`![test](ignore.png)`',
        '![x](a%20b.png) ![y](<a b.png> "title")',
        '![z](../图 (2).png)',
        '![w](file:///D:/100%25.png)',
      ].join('\n'),
      bodyLineOffset: 0,
    },
    resolutionBasePath: 'D:/paper/a.md',
    signal: new AbortController().signal,
    readPathInfo: async ({ targetPath }) => {
      targets.push(targetPath)
      return { path: targetPath, isFile: true, exists: true }
    },
  })
  assert.deepEqual(diagnostics, [])
  assert.deepEqual(targets, ['a b.png', '../图 (2).png', 'D:/100%.png'])
})
