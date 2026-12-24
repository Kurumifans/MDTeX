import { Parser, Language } from 'web-tree-sitter'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { SyntaxBuffer } from '../src/tex/syntax/buffer.ts'
import { analyze } from '../src/tex/semantics/analyze.ts'
await Parser.init()
const parser = new Parser()
parser.setLanguage(
  await Language.load(
    fs.readFileSync(new URL(import.meta.resolve('@lumis-sh/wasm-latex/tree-sitter-latex.wasm'))),
  ),
)
const read = (f) => JSON.parse(fs.readFileSync('../../benchmarks/arxiv/' + f + '.json'))
const results = []
const overrides = read('entries')
function signature(tree) {
  const c = tree.walk(),
    a = []
  do {
    a.push(c.nodeTypeId, c.startIndex, c.endIndex, c.nodeIsMissing)
    if (c.gotoFirstChild()) continue
    while (!c.gotoNextSibling()) {
      a.push(-1)
      if (!c.gotoParent()) {
        c.delete()
        return a.join(',')
      }
    }
  } while (true)
}
for (const { id, entryFile } of read('manifest').papers) {
  const s = fs.readFileSync(
    path.join(process.argv[2], id, 'source', overrides[id]?.entryFile ?? entryFile),
    'utf8',
  )
  const m = Math.floor(s.length / 2),
    word = s.slice(m).search(/[A-Za-z]{4,}/),
    brace = s.indexOf('}', m)
  for (let [type, i, d, insert] of [
    ['unicode', word < 0 ? m : m + word + 2, 0, '中😀'],
    ['brace', brace < 0 ? m : brace, 1, ''],
    ['dollar', m, 0, '$'],
  ]) {
    if (/[\uD800-\uDBFF]/.test(s[i - 1])) i--
    const b = new SyntaxBuffer(parser)
    b.update({ epoch: 1, version: 0, full: s })
    const start = performance.now()
    const t = b.update({ epoch: 1, version: 1, base: 0, changes: [{ from: i, to: i + d, insert }] })
    const ms = performance.now() - start
    const expected = s.slice(0, i) + insert + s.slice(i + d)
    const full = parser.parse(expected)
    assert.equal(b.source, expected)
    assert.equal(t.rootNode.endIndex, expected.length)
    assert.ok(signature(t) === signature(full), id + ' ' + type)
    const r = analyze(t, expected)
    assert.deepEqual(r, analyze(full, expected))
    results.push({ id, type, i, ms, items: r.items.length, issues: r.issues.length })
    full.delete()
    b.close()
  }
}
fs.writeFileSync(process.argv[3], JSON.stringify(results, null, 2), { flag: 'wx' })
