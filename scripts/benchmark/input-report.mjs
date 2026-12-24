import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const papers = ['2211.11538', '2203.01275', '2407.09256', '2207.03512']
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]
const rows = papers.map(id => {
  const engines = Object.fromEntries(['baseline', 'current'].map(engine => {
    const repeats = ['', '-r2', '-r3'].map(suffix => {
      const filename = path.join(root, 'output/benchmark/runs', `input-${engine}${suffix}`, `${id}.json`)
      return fs.existsSync(filename) ? JSON.parse(fs.readFileSync(filename, 'utf8')) : null
    }).filter(Boolean)
    return [engine, { repeats, medianP50: median(repeats.map(item => item.p50)), medianP95: median(repeats.map(item => item.p95)),
      complete: repeats.length === 3 && repeats.every(item => item.samples === 40) }]
  }))
  return { id, ...engines, p95Ratio: engines.current.medianP95 / engines.baseline.medianP95,
    gate: engines.current.complete && engines.baseline.complete ? engines.current.medianP95 <= 1.2 * engines.baseline.medianP95 ? 'within-threshold-for-this-sample' : 'failed' : 'incomplete' }
})
const out = path.join(root, 'output/benchmark/report')
fs.mkdirSync(out, { recursive: true })
fs.writeFileSync(path.join(out, 'input-performance.json'), JSON.stringify({ rows,
  definition: 'Median across three fresh-browser runs per engine, 40 body insertions each. Input-event to next animation frame, not GPU presentation or full preview-update latency.',
  limitations: 'Development server and mocked filesystem, same machine; retained content differs between engines. Ambient JS heap is not isolated document peak memory.' }, null, 2))
console.log(JSON.stringify(rows.map(({ id, baseline, current, gate }) => ({ id, baselineP95: baseline.medianP95, currentP95: current.medianP95, gate }))))
