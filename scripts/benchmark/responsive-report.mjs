import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const load = relative => JSON.parse(fs.readFileSync(path.join(root, relative), 'utf8'))
const median = items => [...items].sort((a, b) => a - b)[Math.floor(items.length / 2)]
const papers = ['2211.11538', '2203.01275', '2407.09256', '2207.03512']
const rows = papers.map(id => {
  const before = ['', '-r2', '-r3'].map(suffix => load(`output/benchmark/runs/input-current${suffix}/${id}.json`))
  const after = [1, 2, 3].map(repeat => load(`output/benchmark/runs/responsive-final-r${repeat}/${id}.json`))
  if (after.some(item => item.samples !== 40 || item.finalPreviewAcknowledged !== 40)) throw Error('Incomplete input/preview verification: ' + id)
  return { id, beforeP50: median(before.map(item => item.p50)), beforeP95: median(before.map(item => item.p95)),
    afterP50: median(after.map(item => item.p50)), afterP95: median(after.map(item => item.p95)),
    beforeMainHeapMiB: median(before.map(item => item.memory)) / 1024 ** 2,
    afterMainHeapMiB: median(after.map(item => item.memory)) / 1024 ** 2,
    previewUpdateMs: after.flatMap(item => item.previewUpdates), before, after }
})
const parity = fs.readdirSync(path.join(root, 'output/benchmark/runs/responsive-parity')).filter(name => name.endsWith('.json'))
  .map(name => load(`output/benchmark/runs/responsive-parity/${name}`))
if (parity.length !== 36 || parity.some(item => !item.workerParity || !item.finalDomEqual || !item.htmlEqual || !item.diagnosticsEqual || !item.statsEqual)) throw Error('Development corpus parity incomplete')
const hashes = {}
function walk(relative) {
  for (const entry of fs.readdirSync(path.join(root, relative), { withFileTypes: true })) {
    const file = `${relative}/${entry.name}`
    if (entry.isDirectory()) walk(file)
    else hashes[file] = createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex')
  }
}
walk('apps/desktop/src')
const result = { createdAt: new Date().toISOString(), node: process.version, cpu: os.cpus()[0]?.model,
  rows, parity, sourceHashes: hashes, productionWorker: load('output/benchmark/production-worker-probe.json'),
  limitations: ['Input-to-animation-frame in Chromium development app with simulated filesystem; not native GPU/input latency.',
    'Preview-update samples acknowledge the latest text after debouncing; intermediate keystrokes may be coalesced.',
    'Main-thread heap samples exclude worker/DOM/native peak memory and are affected by garbage collection.',
    '36 development papers only; this does not certify semantic correctness or holdout acceptance.',
    'Large documents still have long tasks and roughly half-second final preview latency.'] }
const out = path.join(root, 'output/benchmark/responsiveness')
fs.mkdirSync(out, { recursive: true })
fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(result, null, 2))
const format = n => n.toFixed(1)
fs.writeFileSync(path.join(out, 'index.html'), `<!doctype html><meta charset="utf-8"><title>MDTeX 实时转译优化</title><style>body{font:16px/1.7 system-ui;max-width:1050px;margin:40px auto;padding:24px;color:#25282e;background:#faf9f6}table{border-collapse:collapse;width:100%}td,th{text-align:left;border-bottom:1px solid #ccc;padding:12px}code{background:#ecebe8;padding:3px}</style><h1>兼容性与实时响应</h1><p>后台解析、最新任务合并、可取消分批渲染、未变化节点复用、有限公式缓存。使用原转译规则，没有按论文 ID 增加分支，没有延长输入防抖。</p><h2>输入延迟</h2><p>每篇独立浏览器运行 3 次，每次 40 次正文输入；下表为每次 p95 的中位数，单位毫秒。所有测试都确认最后 40 个字符实际出现在预览。</p><table><tr><th>开发集论文</th><th>改进前 p95</th><th>改进后 p95</th><th>主线程堆 MiB 前→后</th></tr>${rows.map(row => `<tr><td>${row.id}</td><td>${format(row.beforeP95)}</td><td>${format(row.afterP95)}</td><td>${format(row.beforeMainHeapMiB)} → ${format(row.afterMainHeapMiB)}</td></tr>`).join('')}</table><h2>保真检查</h2><p>36/36 开发论文的后台解析、HTML、最终 DOM、诊断及统计一致。小型回归覆盖取消任务、重复段落、公式分块、图片节点保留和多文件反向定位。112 项应用测试、lint、构建通过；独立 Electron 文件加载验证后台线程通过。</p><h2>仍有边界</h2><p>普通文档在停止输入后约 0.2–0.3 秒更新预览，两个重文档约 0.5 秒。个别渲染阶段仍产生长任务；这是显著改善，不是任意规模文档的无卡顿保证。缓存增加会占用更多内存；堆采样不是整个进程的峰值内存。未重新认证保留集，也没有将内容一致性当作语义正确性。</p><p><a href="results.json">完整测量与源码哈希</a> · <a href="../report/index.html">此前跨领域转译报告</a> · <a href="../../../docs/RESPONSIVENESS_2026-09-23.md">实现与限制</a></p>`)
console.log(JSON.stringify(rows.map(({ id, beforeP95, afterP95, afterMainHeapMiB }) => ({ id, beforeP95, afterP95, afterMainHeapMiB }))))
