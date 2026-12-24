import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import { options, start, publish, unused } from '../electron/conversion/index.cjs'
const require = createRequire(import.meta.url)
const folder = async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mdtex-case-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }))
  return dir
}
test('conversion targets are specific to the clicked tab', () => {
  for (const [ext, expected] of Object.entries({
    txt: 'md docx epub',
    markdown: 'txt docx epub pdf',
    docx: 'txt md epub',
    tex: 'epub pdf',
    azw3: 'epub txt md docx',
    mobi: 'epub azw3 txt md docx',
    epub: 'txt md docx azw3',
    'fb2.zip': 'epub azw3 txt md',
    cbz: '',
    djvu: '',
  })) {
    assert.equal(options({ name: '稿.' + ext.toUpperCase() }).join(' '), expected)
  }
})
test('cancel leaves inactive tab and document untouched', async (t) => {
  const dir = await folder(t)
  const file = path.join(dir, '稿.md')
  await fs.writeFile(file, 'source')
  const ctx = {
    dialog: {
      showMessageBox: async () => ({ response: 0 }),
      showSaveDialog: async () => ({ canceled: true }),
    },
    activate: assert.fail,
    command: assert.fail,
  }
  await start(ctx, { file }, 'docx')
  assert.deepEqual(await fs.readdir(dir), ['稿.md'])
})
test('no overwrite or partial asset directory on collision', async (t) => {
  const root = await folder(t)
  const dest = path.join(root, '稿.md'),
    assets = 'media-a1'
  await fs.mkdir(path.join(root, 'out', assets), { recursive: true })
  await fs.writeFile(path.join(root, 'out', 'converted.md'), 'copy')
  await fs.writeFile(path.join(root, 'out', assets, 'fig.png'), 'image')
  await fs.writeFile(dest, 'original')
  const alt = await unused(root, '稿', '.md')
  assert.equal(path.basename(alt), '稿 (2).md')
  await assert.rejects(publish(root, dest, 'md', assets))
  assert.equal(await fs.readFile(dest, 'utf8'), 'original')
  await publish(root, alt, 'md', assets)
  assert.equal(await fs.readFile(path.join(root, assets, 'fig.png'), 'utf8'), 'image')
  await assert.rejects(publish(root, path.join(root, '3.md'), 'md', assets))
  assert(!(await fs.readdir(root)).some((x) => x.startsWith('.mdtex-copy-') || x === '3.md'))
})
test(
  'conversion worker produces editable equations, text, tables, media and links',
  { skip: process.platform !== 'win32' },
  async (t) => {
    const { convert } = require('../electron/conversion/worker.cjs')
    const { unzipSync, strFromU8 } = require('../../../tools/convert/node_modules/fflate')
    const d = await folder(t)
    const image = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
      'base64',
    )
    await fs.writeFile(path.join(d, 'a.png'), image)
    await fs.writeFile(
      path.join(d, 'refs.bib'),
      '@article{key,author={Smith, James},title={PaperEnergy},journal={Journal},year={2026}}',
    )
    const source =
      '---\nbibliography: refs.bib\n---\n\n# Heading\n\n中文 $E=mc^2$ [@key].\n\n$$\\frac{1}{2}$$\n\n![Image](a.png)\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n[Go](#target)\n\n## Target {#target}\n'
    const run = async (from, format, input) => {
      const root = path.join(d, from + '-' + format)
      await fs.mkdir(path.join(root, 'out'), { recursive: true })
      await fs.writeFile(path.join(root, 'input'), input)
      const job = path.join(root, 'job.json')
      await fs.writeFile(
        job,
        JSON.stringify({ from, format, file: path.join(d, 'doc.' + from), assets: 'media', title: 'test' }),
      )
      const result = await convert(job)
      assert.deepEqual(result.warnings, [])
      return fs.readFile(path.join(root, 'out', 'converted.' + format))
    }
    const docx = await run('md', 'docx', source)
    const xml = strFromU8(unzipSync(docx)['word/document.xml'])
    assert.equal(xml.match(/<m:oMath>/g)?.length, 2)
    for (const key of [
      'PaperEnergy',
      '<w:tbl>',
      '<w:drawing>',
      'w:anchor="target"',
      'w:name="target"',
      '中文',
    ])
      assert(xml.includes(key), key)
    const md = String(await run('docx', 'md', docx))
    for (const key of ['$E', '| A', 'media/image-1.png', 'id="target"', 'PaperEnergy'])
      assert(md.includes(key), key)
    const epub = unzipSync(await run('docx', 'epub', docx))
    const html = Object.keys(epub)
      .filter((p) => p.endsWith('xhtml'))
      .map((p) => strFromU8(epub[p]))
      .join('')
    for (const key of ['<math', '<mfrac', '<table', 'id="target"', 'PaperEnergy'])
      assert(html.includes(key), key)
  },
)
