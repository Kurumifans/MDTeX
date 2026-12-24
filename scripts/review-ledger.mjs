// Independent review queue. Never consult the editor, its project graph or its results.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { inventory } from './benchmark/inventory.mjs'
const [root, dest] = process.argv.slice(2)
const hash = (s) => createHash('sha256').update(s).digest('hex')
const json = (p) => JSON.parse(fs.readFileSync(p, 'utf8'))
const entries = json('benchmarks/arxiv/entries.json')
const ids =
  '2211.11538 2203.01275 2407.09256 2207.12826 2311.18412 2207.03512 2211.09653 2211.15679 2211.05908 2211.12518 2211.07130 2103.11489'.split(
    ' ',
  )
fs.mkdirSync(dest, { recursive: true })
const report = []
function letters(s) {
  return s.toLowerCase().replace(/[^a-z]/g, '')
}
for (const id of ids) {
  const paper = json('benchmarks/arxiv/manifest.json').papers.find((p) => p.id === id)
  const entry = entries[id]?.entryFile || paper.entryFile
  const base = path.join(root, 'corpus/papers', id)
  const pages = json(path.join(root, 'pdf-evidence', paper.split, id, 'text.json')).map(letters)
  const files = Object.create(null),
    sources = {}
  function walk(folder) {
    for (const item of fs.readdirSync(folder, { withFileTypes: true })) {
      const p = path.join(folder, item.name)
      if (item.isDirectory()) walk(p)
      else if (item.isFile() && /\.tex$/i.test(item.name)) {
        const file = path.relative(path.join(base, 'source'), p).replaceAll('\\', '/')
        const bytes = fs.readFileSync(p)
        sources[file] = hash(bytes)
        files[file] = bytes.toString().replace(/\r\n?/g, '\n')
      }
    }
  }
  walk(path.join(base, 'source'))
  if (!files[entry]) throw Error(entry)
  const rows = []
  for (const [file, text] of Object.entries(files)) {
    // Every source is indexed, including dormant appendices. Reachability belongs to review.
    const candidates = inventory({ [file]: text }, file).units
    for (const m of text
      .replace(/(?<!\\)%[^\n]*/g, (v) => ' '.repeat(v.length))
      .matchAll(
        /\\(?:label\s*\{[^{}]+\}|(?:re)?newcommand\b|def\b|DeclareMathOperator\b|if(?:true|false)\b|fi\b)/g,
      )) {
      const line = text.slice(0, m.index).split('\n').length
      candidates.push({
        file,
        line,
        endLine: line,
        source: m[0],
        dimension: 'context',
        construct: m[0].split('{')[0],
        id: file + ':' + m.index + ':context',
      })
    }
    for (const c of candidates) {
      const from = Number(c.id.slice(file.length + 1).split(':')[0])
      const matches = [...c.source.matchAll(/[A-Za-z]{3,}(?:[ \t\n,.;:-]+[A-Za-z]{2,}){4,}/g)]
      const anchor = matches
        .map((m) => letters(m[0]))
        .sort((a, b) => b.length - a.length)[0]
        ?.slice(0, 50)
      const hints =
        anchor?.length >= 24 ? pages.flatMap((page, i) => (page.includes(anchor) ? [i + 1] : [])) : []
      rows.push({
        file,
        line: c.line,
        endLine: c.endLine,
        from,
        to: from + c.source.length,
        dimension: c.dimension,
        construct: c.construct,
        sourceHash: hash(text.slice(from, from + c.source.length)),
        pageHints: hints,
        status: 'unverified',
      })
    }
  }
  const record = {
    id,
    entry,
    sources,
    pdf: hash(fs.readFileSync(path.join(base, 'reference.pdf'))),
    pages: pages.length,
    inventoryComplete: false,
    rows,
  }
  const content = JSON.stringify(record)
  fs.writeFileSync(path.join(dest, id + '.json'), content, { flag: 'wx' })
  report.push({
    id,
    entry,
    files: Object.keys(files).length,
    pages: pages.length,
    candidates: rows.length,
    hints: rows.filter((x) => x.pageHints.length).length,
    sha256: hash(content),
  })
}
fs.writeFileSync(path.join(dest, 'index.json'), JSON.stringify(report, null, 2), { flag: 'wx' })
console.table(
  report.map(({ id, files, pages, candidates, hints }) => ({ id, files, pages, candidates, hints })),
)
