import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { inventory, score } from './inventory.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const baselineName = process.argv[2] ?? 'baseline-v3'
const currentName = process.argv[3] ?? 'current-v3'
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'benchmarks/arxiv/manifest.json'), 'utf8'))
const entries = JSON.parse(fs.readFileSync(path.join(root, 'benchmarks/arxiv/entries.json'), 'utf8'))
const out = path.join(root, 'output/benchmark/report')
fs.mkdirSync(out, { recursive: true })
const read = filename => fs.existsSync(filename) ? JSON.parse(fs.readFileSync(filename, 'utf8')) : null
const escape = text => String(text ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const rows = [], failures = []
for (const paper of manifest.papers) {
  const baseline = read(path.join(root, 'output/benchmark/runs', baselineName, `${paper.id}.json`))
  const current = read(path.join(root, 'output/benchmark/runs', currentName, `${paper.id}.json`))
  if (!current) { rows.push({ id: paper.id, group: paper.group, split: paper.split, verdict: 'not-run' }); continue }
  const directory = path.join(root, 'output/benchmark/corpus/papers', paper.id, 'source')
  const files = {}
  const walk = folder => { for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    const filename = path.join(folder, entry.name)
    if (entry.isDirectory()) walk(filename)
    else if (/\.(tex|bbl)$/i.test(filename)) files[path.relative(directory, filename).replaceAll('\\', '/')] = fs.readFileSync(filename, 'utf8')
  } }
  walk(directory)
  const expected = inventory(files, current.entryFile ?? entries[paper.id]?.entryFile ?? paper.entryFile)
  const review = read(path.join(root, 'benchmarks/arxiv/reviews', `${paper.id}.json`))
  const validReview = review?.pdfSha256 === paper.pdfSha256 && review?.sourceSha256 === paper.sourceSha256
  if (review?.inventoryComplete === true && validReview)
    expected.inventoryComplete = true
  if (validReview && Array.isArray(review?.inventory)) expected.units = review.inventory
  const assessment = score(expected, validReview ? review?.units ?? {} : {})
  const observations = [
    ...(current.unsupported ?? []).map(block => ({ code: 'UNSUPPORTED_ENVIRONMENT', construct: block.environment ?? 'command',
      file: block.sourceFile ?? current.entryFile, line: block.originalLineStart ?? block.sourceLineStart,
      expected: 'Readable content equivalent to the source and reference PDF', actual: 'Explicit source fallback',
      example: files[block.sourceFile ?? current.entryFile]?.split('\n').slice((block.originalLineStart ?? block.sourceLineStart) - 1, block.originalLineEnd ?? block.sourceLineEnd).join('\n') ?? block.markdown,
      exampleStatus: 'Original context; not yet reduced to a minimal reproduction', impact: 'Object retained as source; not successfully translated',
      feasibility: /tikz|picture|pspicture/i.test(block.markdown ?? '') ? 'Requires graphics execution; preserve source or existing author asset' : 'Structural parser extension; inspect minimal reproduction' })),
    ...(current.diagnostics ?? []).map(diagnostic => ({ code: diagnostic.code ?? 'RENDER_DIAGNOSTIC', construct: diagnostic.construct ?? '',
      file: diagnostic.sourceFile ?? current.entryFile, line: diagnostic.sourceLine ?? diagnostic.line,
      actual: diagnostic.message, feasibility: /counter|number|reference/i.test(diagnostic.message) ? 'Numbering/reference model extension' : /bibliograph/i.test(diagnostic.message) ? 'Bibliography package/BBL support' : 'Inspect source context; no paper-specific patch' })),
    ...(current.mathErrors ?? []).map(error => ({ code: 'MATH_PARSE', construct: /Undefined control sequence: (\\\w+)/.exec(error.message)?.[1] ?? 'math',
      example: error.text, actual: error.message, feasibility: 'Bounded macro or KaTeX syntax adaptation; compare mathematical meaning to PDF' })),
    ...(current.images ?? []).filter(image => !image.loaded).map(image => ({ code: 'IMAGE_LOAD', construct: 'includegraphics', actual: image.src, feasibility: 'Resolve resource/extension, or unsupported image format' })),
    ...(current.pdfChecks ?? []).filter(pdf => !pdf.hydrated).map(pdf => ({ code: 'PDF_IMAGE_LOAD', construct: 'includegraphics', actual: pdf.src, feasibility: 'Inspect PDF resource and preview hydration' })),
  ]
  for (const observation of observations) {
    if (!observation.example && observation.file && observation.line && files[observation.file])
      observation.example = files[observation.file].split('\n').slice(Math.max(0, observation.line - 2), observation.line + 2).join('\n')
    failures.push({ id: paper.id, ...observation })
  }
  const coldRatio = baseline?.cold?.totalMs > 0 ? current.cold?.totalMs / baseline.cold.totalMs : null
  const demonstratedFailure = observations.some(item => ['MATH_PARSE', 'IMAGE_LOAD', 'PDF_IMAGE_LOAD'].includes(item.code))
  const row = { id: paper.id, title: paper.title, group: paper.group, split: paper.split,
    verdict: demonstratedFailure ? 'insufficient' : assessment.verdict, verificationIncomplete: !assessment.inventoryComplete || assessment.units.some(unit => unit.status === 'unverified'),
    score: assessment.composite, dimensions: assessment.dimensions,
    inventoryComplete: assessment.inventoryComplete, pendingUnits: assessment.units.filter(unit => unit.status === 'unverified').length,
    baselineUnsupported: baseline?.unsupported?.length ?? null, currentUnsupported: current.unsupported?.length ?? null,
    mathErrors: current.mathErrors?.length ?? null, observations: observations.length,
    coldBaselineMs: baseline?.cold?.totalMs ?? null, coldCurrentMs: current.cold?.totalMs ?? null,
    inputBaseline: read(path.join(root, 'output/benchmark/runs/input-baseline', `${paper.id}.json`)),
    inputCurrent: read(path.join(root, 'output/benchmark/runs/input-current', `${paper.id}.json`)),
    coldRatio, performanceReviewRequired: coldRatio > 1.2, additionalEntries: entries[paper.id]?.additionalEntries ?? [],
    silentFailures: null, silentFailureStatus: 'Not exhaustively verified; never inferred from zero diagnostics' }
  rows.push(row)
  fs.writeFileSync(path.join(out, `${paper.id}.json`), JSON.stringify({ ...row, assessment, observations }, null, 2))
  fs.writeFileSync(path.join(out, `${paper.id}.html`), `<!doctype html><meta charset="utf-8"><title>${escape(paper.id)}</title><style>body{font:16px/1.65 system-ui;max-width:1100px;margin:30px auto;color:#202329}pre{white-space:pre-wrap;background:#f3f3f3;padding:12px}td,th{padding:8px;border:1px solid #ddd}table{border-collapse:collapse}</style><a href="index.html">返回总表</a><h1>${escape(paper.title)}</h1><p>${escape(paper.version)} · ${escape(paper.group)} · ${escape(paper.split)}</p><p>评估：${escape(row.verdict)}；待核验单元 ${row.pendingUnits}；综合分 ${row.score ?? '未核验，不评分'}。</p><p><a href="../corpus/papers/${paper.id}/reference.pdf">原论文 PDF</a> · <a href="../runs/${baselineName}/${paper.id}.png">基线截图</a> · <a href="../runs/${currentName}/${paper.id}.png">当前截图</a></p><h2>失败与降级观察</h2>${observations.map(item => `<details><summary>${escape(item.code)} ${escape(item.construct)} · ${escape(item.file)}:${item.line ?? '?'}</summary><p>${escape(item.actual)}</p><p>${escape(item.feasibility)}</p><pre>${escape(item.example)}</pre></details>`).join('')}<h2>核验范围</h2><p>${escape(expected.limitation)}</p>`)
  const reviewedUnits = assessment.units.filter(unit => unit.status !== 'unverified')
  if (reviewedUnits.length) fs.appendFileSync(path.join(out, `${paper.id}.html`), `<h2>已核验的局部证据</h2><p>这些对象的核验不代表整篇完成。</p>${reviewedUnits.map(unit => `<h3>${escape(unit.file)}:${unit.line} · ${escape(unit.status)}</h3><p>${escape(unit.evidence)}</p><pre>${escape(unit.source)}</pre>`).join('')}`)
}
const aggregate = Object.entries(Object.groupBy(failures, failure => failure.construct || failure.code)).map(([construct, items]) => ({ construct, occurrences: items.length, papers: new Set(items.map(item => item.id)).size })).sort((a, b) => b.papers - a.papers || b.occurrences - a.occurrences)
const summarize = items => ({ papers: items.length, sufficient: items.filter(row => row.verdict === 'sufficient').length,
  insufficient: items.filter(row => row.verdict === 'insufficient').length, verificationIncomplete: items.filter(row => row.verificationIncomplete).length,
  unsupportedBefore: items.reduce((n, row) => n + (row.baselineUnsupported ?? 0), 0),
  unsupportedAfter: items.reduce((n, row) => n + (row.currentUnsupported ?? 0), 0),
  performanceReviewRequired: items.filter(row => row.performanceReviewRequired).length,
  semanticScore: items.length && items.every(row => row.score !== null && row.score !== undefined) ? items.reduce((n, row) => n + row.score, 0) / items.length : null,
})
const splits = Object.fromEntries(Object.entries(Object.groupBy(rows, row => row.split)).map(([split, items]) => [split, summarize(items)]))
const domains = Object.fromEntries(Object.entries(Object.groupBy(rows, row => row.group)).map(([group, items]) => [group,
  Object.fromEntries(Object.entries(Object.groupBy(items, row => row.split)).map(([split, papers]) => [split, summarize(papers)]))]))
fs.writeFileSync(path.join(out, 'summary.json'), JSON.stringify({ baselineName, currentName, splits, domains, rows, aggregate,
  limitations: ['Semantic review incomplete: no coverage percentage may be inferred from diagnostics.', 'Cold timings cover parse and HTML generation, not complete native application startup.', 'Additional standalone supplements have not been evaluated.', 'Initial sampling used seeded 2021-2025 monthly lists, not the full requested 2021-2026 interval.'] }, null, 2))
fs.writeFileSync(path.join(out, 'failures.json'), JSON.stringify(failures, null, 2))
fs.writeFileSync(path.join(out, 'index.html'), `<!doctype html><meta charset="utf-8"><title>MDTeX 跨领域评测</title><style>body{font:16px/1.6 system-ui;max-width:1400px;margin:32px auto;color:#24262a}table{border-collapse:collapse;width:100%}td,th{padding:8px;border-bottom:1px solid #ddd;text-align:left}input{padding:8px;width:350px}</style><h1>MDTeX 跨领域转译评测</h1><p>48 篇固定版本论文。当前页面区分自动观察与语义核验；未核验不等于通过，诊断数量也不等于转译率。每个领域等权汇总，不能推广为全部 arXiv 兼容率。</p><p>基线 ${escape(baselineName)} → 当前 ${escape(currentName)}</p><input placeholder="筛选领域、论文或状态" oninput="for(const row of document.querySelectorAll('tbody tr'))row.hidden=!row.textContent.toLowerCase().includes(this.value.toLowerCase())"><table><thead><tr><th>论文</th><th>领域 / 集合</th><th>核验状态</th><th>不支持块 前→后</th><th>数学解析错误</th><th>观察项</th><th>待核验</th></tr></thead><tbody>${rows.map(row => `<tr><td><a href="${row.id}.html">${row.id}</a></td><td>${row.group} / ${row.split}</td><td>${row.verdict}</td><td>${row.baselineUnsupported ?? '—'} → ${row.currentUnsupported ?? '—'}</td><td>${row.mathErrors ?? '—'}</td><td>${row.observations ?? '—'}</td><td>${row.pendingUnits ?? '—'}</td></tr>`).join('')}</tbody></table><h2>跨论文问题分布</h2><table>${aggregate.slice(0, 60).map(item => `<tr><td>${escape(item.construct)}</td><td>${item.papers} 篇</td><td>${item.occurrences} 次</td></tr>`).join('')}</table>`)
fs.appendFileSync(path.join(out, 'index.html'), `<h2>验收边界</h2><p><strong>完整验收尚未通过。</strong>全部论文仍缺少全文独立语义核验，正式五维分数、综合分和静默失败总数不可用。另有三个独立补充文档待评测，抽样时间池为 2021—2025，尚未覆盖 2026。</p><h2>分领域结果</h2><table><tr><th>领域</th><th>开发集未支持块 前→后</th><th>保留集未支持块 前→后</th><th>充分转译 开发/保留</th></tr>${Object.entries(domains).map(([group, values]) => `<tr><td>${escape(group)}</td><td>${values.development.unsupportedBefore} → ${values.development.unsupportedAfter}</td><td>${values.holdout.unsupportedBefore} → ${values.holdout.unsupportedAfter}</td><td>${values.development.sufficient} / ${values.holdout.sufficient}</td></tr>`).join('')}</table><h2>性能门槛</h2><p>开发集 ${splits.development.performanceReviewRequired} 篇、保留集 ${splits.holdout.performanceReviewRequired} 篇的首次解析及 HTML 生成耗时超过基线 20%。恢复更多内容不是交互卡顿的豁免理由。<a href="input-performance.json">正文输入重复测试</a>；<a href="../../../docs/ARXIV_BENCHMARK_2026-09-23.md">实施记录与限制</a>。</p>`)
console.log(JSON.stringify({ papers: rows.length, executed: rows.filter(row => row.verdict !== 'not-run').length,
  sufficient: rows.filter(row => row.verdict === 'sufficient').length, observations: failures.length, report: out }))
