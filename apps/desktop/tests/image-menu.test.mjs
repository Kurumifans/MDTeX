import assert from 'node:assert/strict'
import test from 'node:test'
import MarkdownIt from 'markdown-it'
import { enableLocalImages } from '../src/lib/markdownImages.ts'
import { pictures, rewrite } from '../src/lib/imageSource.ts'

const md = new MarkdownIt({ html: true }).use(enableLocalImages)
test('image ranges ignore literals, comments and escaped markup and preserve duplicate order', () => {
  const same = '![图](<图 1.png> "标题")'
  const doc = [
    '# Test',
    '',
    same + ' ' + same,
    '',
    '`' + same + '`',
    '',
    '    ' + same,
    '',
    '~~~md',
    same,
    '~~~',
    '',
    '<!-- ' + same + ' -->',
    '',
    '\\' + same,
  ].join('\n')
  const hits = pictures(md, doc)
  assert.equal(hits.length, 2)
  assert.equal(hits[1].from, doc.indexOf(same) + same.length + 1)
  for (const hit of hits) assert.equal(doc.slice(hit.from, hit.to), same)
  assert.equal(rewrite(hits[0], { src: '新图 2.png' }), '![图](<新图%202.png> "标题")')
})
test('width attributes render at exactly one image and are reversible', () => {
  const src = '![alpha](pic.png)'
  const changed = rewrite(pictures(md, src)[0], { width: '50%' })
  const html = md.render(changed + src)
  assert.equal((html.match(/width="50%"/g) || []).length, 1)
  assert(!html.includes('{width'))
  assert.equal(rewrite(pictures(md, changed)[0], { width: '' }), src)
  assert.match(md.render(src + '{width=130px}'), /width="130"/)
  assert.match(md.render('`' + changed + '`'), /\{width=50%\}/)
})
test('reference images, table cells and figure numbering survive edits', () => {
  const src =
    '![one][example]\n\n[example]: <a b.png> "plot"\n\n| A | B |\n|---|---|\n| ![two](c.png) | text |\n\n![three](z.png){#fig:test align=left width=30%}'
  const hits = pictures(md, src)
  assert.deepEqual(
    hits.map((p) => p.alt),
    ['one', 'two', 'three'],
  )
  assert.equal(hits[0].title, 'plot')
  assert.equal(rewrite(hits[0], { width: '25%' }), '![one][example]{width=25%}')
  assert.equal(rewrite(hits[2], { width: '50%' }), '![three](z.png){#fig:test align=left width=50%}')
  assert.equal(rewrite(hits[2], { src: 'new.png' }), '![three](<new.png>){#fig:test align=left width=30%}')
})
test('HTML output quotes user-controlled alt text, titles and URLs', () => {
  const [pic] = pictures(md, '![x" onerror="1](https://example.org/a?x=1&z=2 "title"){width=30%}')
  assert.equal(
    rewrite(pic, { html: true }),
    '<img src="https://example.org/a?x=1&amp;z=2" alt="x&quot; onerror=&quot;1" title="title" width="30%">',
  )
})
