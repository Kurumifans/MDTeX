import { inventory } from '../../../scripts/benchmark/inventory.mjs'
import { readPaper } from '../electron/nativeFiles.cjs'
import { resources } from '../electron/nativeResources.cjs'
import { analyzeProject } from '../src/tex/semantics/analyze.ts'
import { Language, Parser } from 'web-tree-sitter'
import fs from 'node:fs'
import path from 'node:path'
import katex from 'katex'
import { diagrams } from '../src/tex/semantics/diagram.ts'
await Parser.init()
const parser = new Parser()
parser.setLanguage(
  await Language.load(
    fs.readFileSync(new URL(import.meta.resolve('@lumis-sh/wasm-latex/tree-sitter-latex.wasm'))),
  ),
)
const root = process.argv[2]
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'))
const entries = read('../../benchmarks/arxiv/entries.json'),
  results = []
const supplemental = process.argv.includes('--supplements')
const papers = supplemental
  ? [
      { id: '2203.05978', entryFile: 'si.tex' },
      { id: '2407.21238', entryFile: 'supplement_1.tex' },
      { id: '2407.15276', entryFile: '2_CCFF_2024_NonlinearBinscatter--SA.tex' },
    ]
  : read('../../benchmarks/arxiv/manifest.json').papers
for (const { id, entryFile, split } of papers) {
  const entry = supplemental ? entryFile : entries[id]?.entryFile || entryFile
  const filename = path.join(root, 'corpus/papers', id, 'source', entry)
  try {
    const { files, edges } = await readPaper(filename)
    const { refs } = await resources(filename, files)
    const normalized = Object.fromEntries(
      Object.entries(files).map(([k, v]) => [k, v.replace(/\r\n?/g, '\n')]),
    )
    const inv = inventory(normalized, entry)
    const pdf = supplemental
      ? ''
      : read(path.join(root, 'pdf-evidence', split, id, 'text.json'))
          .join(' ')
          .toLowerCase()
          .replace(/[^a-z]/g, '')
    const frames = new Map(
      Object.entries(files).map(([k, s]) => {
        const source = s.replace(/\r\n?/g, '\n')
        return [k, { source, tree: parser.parse(source) }]
      }),
    )
    // Freeze source/PDF anchors independently before asking the editor for projections.
    const anchors = []
    for (const [file, frame] of frames) {
      const clean = frame.source.replace(/(?<!\\)%[^\n]*/g, (t) => ' '.repeat(t.length))
      const body = clean.indexOf('\\begin{document}')
      const end = clean.indexOf('\\end{document}')
      for (const m of clean.matchAll(/[A-Za-z]{3,}(?:[ \t\n,.;:-]+[A-Za-z]{2,}){4,}/g)) {
        if (m.index < body || (end >= 0 && m.index >= end)) continue
        const text = m[0].toLowerCase().replace(/[^a-z]/g, '')
        if (text.length < 24 || !pdf.includes(text)) continue
        anchors.push({ file, from: m.index, to: m.index + m[0].length, text })
      }
    }
    const { occurrences, issues, labels } = analyzeProject(
      entry,
      frames,
      (file, command) => edges[JSON.stringify([file, command])],
      refs,
    )
    const stats = {
      id,
      entry,
      supplemental,
      files: frames.size,
      occurrences: occurrences.length,
      issues: issues.length,
      mathRefsPending: issues.filter((s) => s.startsWith('公式内引用待确认')).length,
      duplicateLabels: issues.filter((s) => s.startsWith('重复标签 ')).length,
      labels: Object.keys(labels).length,
      unresolved: issues.filter((s) => s.includes('引用待确认')).length,
      blocks: {},
      math: 0,
      texErrors: 0,
      approximations: 0,
      diagrams: 0,
      failures: [],
      overlap: 0,
      lexMath: 0,
      matchingStart: 0,
      paragraphs: 0,
      pdfAnchor: 0,
      inventoryComplete: false,
      failedLines: [],
    }
    stats.sourcePdfAnchors = anchors.length
    stats.anchorRisks = []
    const projected = new Map()
    for (const occurrence of occurrences) {
      const frame = frames.get(occurrence.file)
      let value = '',
        pos = 0
      for (const item of occurrence.items) {
        value += frame.source.slice(pos, item.from)
        value += ['meta', 'hidden'].includes(item.kind) ? ' ' : item.value
        pos = item.to
      }
      value += frame.source.slice(pos)
      projected.set(occurrence.file, value.toLowerCase().replace(/[^a-z]/g, ''))
    }
    for (const { file, from, to, text } of anchors) {
      if (!projected.get(file)?.includes(text)) stats.anchorRisks.push({ file, from, to })
    }
    const ranges = new Set()
    stats.lexFiles = inv.files.length
    if (id === '2103.11489') stats.kappa = labels['sec:kappa_bounds'] ?? null
    if (id === '2211.12518') {
      const lines = normalized[entry].split('\n')
      const start = lines.slice(0, 836).join('\n').length + 1,
        end = lines.slice(0, 904).join('\n').length
      stats.disabled = occurrences[0].items.filter(
        (i) => i.from >= start && i.from < end && ['caption', 'image'].includes(i.kind),
      ).length
    }
    stats.childMath = 0
    stats.childImages = 0
    stats.childRef = 0
    const defined = new Set(
      occurrences
        .slice(1)
        .flatMap((o) => Array.from(normalized[o.file].matchAll(/\\label\s*\{([^}]+)\}/g), (m) => m[1])),
    )
    for (const x of occurrences[0].items)
      if (x.kind === 'ref' && labels[x.key] && defined.has(x.key)) stats.childRef++
    for (const { file, items } of occurrences) {
      let last = 0
      for (const item of items) {
        if (last > item.from || item.to > frames.get(file).source.length) stats.overlap++
        last = item.to
        stats.blocks[item.kind] = (stats.blocks[item.kind] || 0) + 1
        if (file !== entry && item.kind === 'image') stats.childImages++
        if (item.kind === 'ref' && item.value.startsWith('?? '))
          stats.failures.push({ file, from: item.from, to: item.to, kind: 'ref', key: item.key })
        if (!item.macros) continue
        if (file !== entry) stats.childMath++
        stats.math++
        ranges.add(file + ':' + item.from)
        try {
          const render = (tex, displayMode = false) =>
            katex.renderToString(tex, {
              displayMode,
              trust: false,
              maxSize: 50,
              maxExpand: 500,
              macros: { ...item.macros },
            })
          if (diagrams(item.value, render)) {
            stats.approximations++
            stats.diagrams++
          } else {
            render(item.value, item.kind === 'block')
            if (item.detail?.includes('近似')) stats.approximations++
          }
        } catch (e) {
          stats.failures.push({
            file,
            from: item.from,
            to: item.to,
            kind: 'math',
            reason: e.message.split(' at position')[0].split(' at end')[0].slice(0, 96),
          })
          stats.texErrors++
          if (stats.failedLines.length < 12)
            stats.failedLines.push([
              file,
              frames.get(file).source.slice(0, item.from).split('\n').length,
            ])
        }
      }
    }
    for (const u of inv.units) {
      if (u.dimension === 'math') {
        stats.lexMath++
        const offset = Number(u.id.split(':').at(-3))
        if (ranges.has(u.file + ':' + offset)) stats.matchingStart++
      }
      if (u.construct === 'paragraph') {
        stats.paragraphs++
        const text = u.source
          .match(/[a-zA-Z][a-zA-Z ,.-]{32,}/)?.[0]
          ?.toLowerCase()
          .replace(/[^a-z]/g, '')
          .slice(0, 30)
        if (text?.length >= 20 && pdf.includes(text)) stats.pdfAnchor++
      }
    }
    results.push(stats)
    for (const f of frames.values()) f.tree.delete()
  } catch (e) {
    results.push({ id, error: String(e), inventoryComplete: false })
  }
}
fs.writeFileSync(process.argv[3], JSON.stringify(results, null, 2), { flag: 'wx' })
