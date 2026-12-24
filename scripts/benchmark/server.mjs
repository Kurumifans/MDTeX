import { createServer } from 'vite'
import { readFile, writeFile, mkdir, readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const corpus = path.join(root, 'output/benchmark/corpus')
const allowHoldout = process.argv.includes('--holdout')
const hash = data => createHash('sha256').update(data).digest('hex')
if (allowHoldout) {
  const freeze = JSON.parse(await readFile(path.join(root, 'output/benchmark/implementation-freeze.json'), 'utf8'))
  for (const [filename, expected] of Object.entries(freeze.hashes)) {
    if (hash(await readFile(path.join(root, filename))) !== expected) throw Error('Holdout refused: implementation changed since freeze')
  }
}
const manifest = async () => {
  try { return JSON.parse(await readFile(path.join(root, 'benchmarks/arxiv/manifest.json'), 'utf8')) }
  catch { const state = JSON.parse(await readFile(path.join(corpus, 'acquisition.json'), 'utf8')); return { papers: Object.values(state.groups).flat() } }
}
async function filesIn(folder, base = folder) {
  const result = []
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue
    const filename = path.join(folder, entry.name)
    if (entry.isDirectory()) result.push(...await filesIn(filename, base))
    else result.push(path.relative(base, filename).replaceAll('\\', '/'))
  }
  return result
}
const safePath = (base, target) => {
  const resolved = path.resolve(base, target)
  if (!resolved.startsWith(path.resolve(base) + path.sep)) throw Error('Path outside corpus')
  return resolved
}
const server = await createServer({
  root: path.join(root, 'apps/desktop'), configFile: path.join(root, 'apps/desktop/vite.config.ts'),
  server: { host: '127.0.0.1', port: 4185, strictPort: true, fs: { allow: [root] } },
  plugins: [{ name: 'local-benchmark', configureServer(vite) {
    vite.middlewares.use(async (req, res, next) => {
      const url = new URL(req.url, 'http://127.0.0.1:4185')
      if (!url.pathname.startsWith('/__benchmark/')) return next()
      try {
        if (url.pathname === '/__benchmark/view') {
          res.setHeader('Content-Type', 'text/html; charset=utf-8')
          return res.end('<!doctype html><html data-theme="ivory"><head><meta charset="utf-8"><title>MDTeX benchmark</title></head><body><main class="markdown-body" style="max-width:1000px;margin:32px auto;padding:32px;background:var(--preview-bg);color:var(--ink)"></main></body></html>')
        }
        if (url.pathname === '/__benchmark/app') {
          const prefix = url.searchParams.get('engine') === 'baseline' ? '/.benchmark-baseline/src' : '/src'
          res.setHeader('Content-Type', 'text/html; charset=utf-8')
            return res.end(await server.transformIndexHtml(url.pathname, `<!doctype html><html><head><meta charset="utf-8"><title>MDTeX app benchmark</title></head><body><div id="root"></div><script type="module" src="${prefix}/main.tsx"></script></body></html>`))
        }
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        const data = await manifest()
        const papers = data.papers.filter(paper => allowHoldout || paper.split !== 'holdout')
        if (url.pathname === '/__benchmark/papers') return res.end(JSON.stringify(papers))
        const id = url.searchParams.get('id')
        const paper = papers.find(paper => paper.id === id)
        if (!paper) { res.statusCode = 403; return res.end(JSON.stringify({ error: 'Paper unavailable or held out' })) }
        const sourceRoot = path.join(corpus, 'papers', id, 'source')
        if (url.pathname === '/__benchmark/paper') {
          const files = {}
          for (const filename of await filesIn(sourceRoot)) {
            if (/\.(tex|bib|bbl|sty|cls|txt)$/i.test(filename) && (await stat(safePath(sourceRoot, filename))).size < 4e6)
              files[filename] = await readFile(safePath(sourceRoot, filename), 'utf8')
          }
          let overrides = {}
          try { overrides = JSON.parse(await readFile(path.join(root, 'benchmarks/arxiv/entries.json'), 'utf8')) } catch { /* optional reviewed overrides */ }
          return res.end(JSON.stringify({ ...paper, entryFile: overrides[id]?.entryFile ?? paper.entryFile, files,
            clientUrl: '/@fs/' + path.join(root, 'scripts/benchmark/client.mjs').replaceAll('\\', '/'), assets: await filesIn(sourceRoot) }))
        }
        if (url.pathname === '/__benchmark/asset') {
          const target = url.searchParams.get('path')
          const filename = safePath(sourceRoot, target)
          res.setHeader('Content-Type', ({ '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' })[path.extname(filename).toLowerCase()] ?? 'application/octet-stream')
          return res.end(await readFile(filename))
        }
        if (url.pathname === '/__benchmark/result' && req.method === 'POST') {
          const run = url.searchParams.get('run')
          if (!/^[a-z0-9-]+$/.test(run ?? '')) throw Error('Invalid run name')
          const chunks = []; let length = 0
          for await (const chunk of req) { length += chunk.length; if (length > 30e6) throw Error('Result exceeds limit'); chunks.push(chunk) }
          const result = JSON.parse(Buffer.concat(chunks).toString())
          const directory = path.join(root, 'output/benchmark/runs', run)
          await mkdir(directory, { recursive: true })
          await writeFile(path.join(directory, `${id}.json`), JSON.stringify({ ...result, evidenceSha256: hash(JSON.stringify(result)) }, null, 2), { flag: 'wx' })
          return res.end(JSON.stringify({ saved: true }))
        }
        res.statusCode = 404; res.end('{}')
      } catch (error) { res.statusCode = 500; res.end(JSON.stringify({ error: error.message })) }
    })
  } }],
})
await server.listen()
console.log(`Benchmark server http://127.0.0.1:4185; holdout access: ${allowHoldout}`)
