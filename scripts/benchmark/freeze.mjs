import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const target = path.join(root, 'output/benchmark/implementation-freeze.json')
const hashes = {}
function walk(folder) {
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    const filename = path.join(folder, entry.name)
    if (entry.isDirectory()) walk(filename)
    else hashes[path.relative(root, filename).replaceAll('\\', '/')] = createHash('sha256').update(fs.readFileSync(filename)).digest('hex')
  }
}
walk(path.join(root, 'apps/desktop/src'))
if (process.argv.includes('--verify')) {
  const frozen = JSON.parse(fs.readFileSync(target, 'utf8'))
  if (JSON.stringify(frozen.hashes) !== JSON.stringify(hashes)) throw Error('Application changed since held-out freeze')
  console.log('Application source matches pre-holdout freeze.')
} else {
  fs.writeFileSync(target, JSON.stringify({ createdAt: new Date().toISOString(), hashes, tests: '110 application tests + 3 scoring tests; lint/build pass',
    note: 'Held-out data may only be inspected for evaluation after this freeze; subsequent targeted fixes require new holdout.' }, null, 2), { flag: 'wx' })
  console.log('Implementation frozen before held-out evaluation.')
}
