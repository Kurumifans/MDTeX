// Run from apps/desktop with node tests/reference-audit.mjs. MYTEX optionally adds a local paper with adjacent PDF. Output contains manuscript data and belongs outside the repo.
import { Language, Parser } from 'web-tree-sitter'
import fs from 'node:fs'
import path from 'node:path'

import { readPaper } from '../electron/nativeFiles.cjs'
import { resources } from '../electron/nativeResources.cjs'
import { analyzeProject } from '../src/tex/semantics/analyze.ts'

await Parser.init()
const p = new Parser()
p.setLanguage(
  await Language.load(
    fs.readFileSync(new URL(import.meta.resolve('@lumis-sh/wasm-latex/tree-sitter-latex.wasm'))),
  ),
)
const read = (k) => JSON.parse(fs.readFileSync('../../benchmarks/arxiv/' + k + '.json', 'utf8'))
const papers = read('manifest').papers,
  overrides = read('entries')

import { paperModel, joinPaper } from '../src/tex/semantics/paper.ts'
import { execFileSync } from 'node:child_process'
if (!process.env.RUN || !process.env.PAPERS)
  throw Error('Provide RUN (new output folder) and PAPERS (corpus/papers)')
fs.mkdirSync(process.env.RUN)
const out = []
for (const { id, entryFile } of process.env.MYTEX ? [...papers, { id: 'local' }] : papers) {
  const f =
    id === 'local'
      ? process.env.MYTEX
      : path.join(process.env.PAPERS, id, 'source', overrides[id]?.entryFile || entryFile)
  const pdf = id === 'local' ? f.slice(0, -3) + 'pdf' : path.join(process.env.PAPERS, id, 'reference.pdf')
  const txt = process.env.RUN + '/' + id + '.txt'
  execFileSync('pdftotext', ['-enc', 'UTF-8', pdf, txt])
  const norm = (s) =>
    s
      .normalize('NFKD')
      .replace(/[\s\p{M}\u00ad]+/gu, '')
      .replace(/[–−]/g, '-')
      .replace(/[’]/g, "'")
  const ref = norm(fs.readFileSync(txt, 'utf8'))
  const { files, edges } = await readPaper(f),
    entry = path.basename(f)
  const { refs } = await resources(f, files)
  const frames = new Map(
    Object.entries(files).map(([k, v]) => {
      const source = (files[k] = v.replace(/\r\n?/g, '\n'))
      return [k, { source, tree: p.parse(source) }]
    }),
  )
  const { occurrences, labels } = analyzeProject(
    entry,
    frames,
    (file, cmd) => edges[JSON.stringify([file, cmd])],
    refs,
  )
  const rows = paperModel(occurrences, files, labels, refs)
  const joined = joinPaper(rows, files)
  const cites = [],
    bib = []
  function walk(b) {
    if (!b) return
    if (b.tag === 'citation') cites.push(b.text)
    if (b.tag === 'entry') bib.push(b.text)
    b.parts?.forEach(walk)
  }
  for (const r of rows)
    for (const it of r.items) {
      if (it.kind === 'citation') cites.push(it.value)
      walk(it.box)
    }
  fs.writeFileSync(process.env.RUN + '/' + id + '.refs', JSON.stringify({ bib, cites }))
  const uniq = [...new Set(cites.filter(Boolean))]
  const missing = uniq.filter((x) => !ref.includes(norm(x)))
  out.push({
    id,
    count: cites.length,
    unique: uniq.length,
    hits: uniq.length - missing.length,
    bib: bib.length,
    missing,
    examples: uniq.slice(0, 4),
    entry: bib[0],
    size: joined.doc.length,
  })
  for (const frame of frames.values()) frame.tree.delete()
  fs.writeFileSync(process.env.RUN + '/' + 'summary.json', JSON.stringify(out, null, 1))
}
console.log({
  papers: out.length,
  hits: out.reduce((a, r) => a + r.hits, 0),
  unique: out.reduce((a, r) => a + r.unique, 0),
})
