import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const hashes = {}
function recordDirectory(directory) {
  for (const name of fs.readdirSync(path.join(root, directory))) {
    const relative = `${directory}/${name}`
    if (fs.statSync(path.join(root, relative)).isDirectory()) recordDirectory(relative)
    else
      hashes[relative] = createHash('sha256').update(fs.readFileSync(path.join(root, relative))).digest('hex')
  }
}
for (const directory of ['scripts/benchmark', 'benchmarks/arxiv']) recordDirectory(directory)
hashes['package-lock.json'] = createHash('sha256').update(fs.readFileSync(path.join(root, 'package-lock.json'))).digest('hex')
const record = { recordedAt: new Date().toISOString(), node: process.version, platform: process.platform,
  osRelease: os.release(), cpu: os.cpus()[0]?.model, logicalCpus: os.cpus().length, installedRamBytes: os.totalmem(),
  sourceFreeze: JSON.parse(fs.readFileSync(path.join(root, 'output/benchmark/implementation-freeze.json'), 'utf8')),
  hashes, runs: ['baseline-v3', 'current-v3'],
  toolingHashScope: 'Tooling hashes recorded at delivery, after reporting and resume-only changes; application hashes are the pre-holdout freeze.',
  acceptance: 'Incomplete: full semantic review and performance gate have not passed.',
}
const filename = path.join(root, 'output/benchmark/evidence-provenance.json')
fs.writeFileSync(filename, JSON.stringify(record, null, 2), { flag: 'wx' })
console.log(filename)
