// Summarize evidence only. Independent semantic review stays a separate gate.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
const root = process.argv[2]
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8')
const json = (name) => JSON.parse(read(name))
const build = read('build-id.txt').trim()
const papers = json('audit.json')
const edits = json('corpus.json')
const extras = json('supplemental.json')
assert.equal(papers.length, 48)
assert.equal(edits.length, 144)
assert.equal(extras.length, 3)
for (const p of papers) {
  assert.equal(p.error, undefined)
  assert.equal(edits.filter((x) => x.id === p.id).length, 3)
}
const sum = (k) => papers.reduce((s, x) => s + x[k], 0)
const risks = papers.reduce((s, x) => s + x.anchorRisks.length, 0)
const lines = [
  '# 自动核查明细',
  '',
  build,
  '',
  '工程共读取 ' +
    sum('files') +
    ' 个文件（按篇累计）。主入口 ' +
    papers.length +
    ' 篇，独立单点编辑 ' +
    edits.length +
    ' 次。下列数字仅为诊断。',
  '',
  '两种扫描共用原始文件。词法扫描有 ' +
    sum('lexMath') +
    ' 个数学候选，起点与新内核一致的有 ' +
    sum('matchingStart') +
    ' 个。新内核提交 ' +
    sum('math') +
    ' 个数学对象，KaTeX 报错 ' +
    sum('texErrors') +
    ' 个。标注近似 ' +
    sum('approximations') +
    ' 个，交换图预览 ' +
    sum('diagrams') +
    ' 个。逐项位置和原因见 audit.json 中的 failures。另有 ' +
    sum('unresolved') +
    ' 次引用待核。投影对象内部重叠或越界 ' +
    sum('overlap') +
    ' 次，未包含父子视图间覆盖。',
  '',
  '先在源码和参考 PDF 中寻找相同的连续英文片段，再查该文件的语义投影。候选 ' +
    sum('sourcePdfAnchors') +
    ' 个，未找到 ' +
    risks +
    ' 个。检查忽略大小写、标点和空格，不能证明可见性、顺序、重复次数、非英文内容或整篇覆盖。',
  '',
  '## 12 篇桌面操作',
  '',
  '无改动导出与各已载入 TeX 逐字节相同，插入测试串后仅有一个文件不同，去掉串以后与原文相同。测试使用隔离导出，未在原论文上写回。',
  '',
  '| 入口 | 编辑文件 | 文件 / 实例 | 数学 / 报错 | 未解引用 | 英文片段未命中 |',
  '|---|---|---:|---:|---:|---:|',
]
for (const id of [
  '2211.11538',
  '2203.01275',
  '2407.09256',
  '2207.12826',
  '2311.18412',
  '2207.03512',
  '2211.09653',
  '2211.15679',
  '2211.05908',
  '2211.12518',
  '2211.07130',
  '2103.11489',
]) {
  const p = papers.find((x) => x.id === id)
  const log = read(id + '.log')
  assert.ok(log.includes(build) && log.includes('PASS unchanged copy'))
  const file = /PASS isolated edit (.+)/.exec(log)?.[1]
  assert.ok(file)
  lines.push(
    '| [' +
      id +
      '](' +
      id +
      '.log) | ' +
      file +
      ' | ' +
      p.files +
      ' / ' +
      p.occurrences +
      ' | ' +
      p.math +
      ' / ' +
      p.texErrors +
      ' | ' +
      p.unresolved +
      ' | ' +
      p.anchorRisks.length +
      ' |',
  )
}
lines.push(
  '',
  '## 计时',
  '',
  '单位 ms。各格依次为 p50、p95、最大值。输入取下一次动画帧，局部和编号取观察到目标版本与哨兵文本或引用后的帧。每轮依次 100、30、30 个操作。排版列依次列出三组操作的实际 KaTeX 调用次数。合并列记录后台处理期间出现新编辑后废弃的结果批次。',
  '',
  '| 篇目 / 轮次 | 输入 | 局部 | 编号 | >50 ms 任务 | 合并批次 | 排版 |',
  '|---|---|---|---|---:|---:|---|',
)
const summarize = (xs) => {
  const values = xs.slice().sort((a, b) => a - b)
  return [0.5, 0.95, 1].map((q) => values[Math.ceil(q * values.length) - 1].toFixed(1)).join(' / ')
}
for (const id of ['2211.11538', '2407.09256'])
  for (let r = 1; r <= 3; r++) {
    const key = id + '-' + r
    assert.ok(read(key + '.log').includes(build))
    const m = json(key + '.json')
    const [a, b, c] = m.results
    assert.deepEqual([a.first.length, b.complete.length, c.complete.length], [100, 30, 30])
    lines.push(
      '| [' +
        id +
        ' / ' +
        r +
        '](' +
        key +
        '.json) | ' +
        [a.first, b.complete, c.complete].map(summarize).join(' | ') +
        ' | ' +
        m.long.filter((x) => x > 50).length +
        ' | ' +
        (m.merged ?? 0) +
        ' | ' +
        m.results.map((x) => x.renders).join(' / ') +
        ' |',
    )
  }
lines.push('', '## 补充入口', '', '这三个入口单列，未使用主稿 PDF 作正文核对。', '')
for (const p of extras)
  lines.push(
    '- ' +
      p.id +
      ' / ' +
      p.entry +
      '。数学 ' +
      p.math +
      '，报错 ' +
      p.texErrors +
      '，待核引用 ' +
      p.unresolved +
      '。',
  )
lines.push(
  '',
  '[48 篇记录](audit.json) · [144 次对照](corpus.json) · [补充入口](supplemental.json) · [桌面探针](session.log)',
  '',
)
fs.writeFileSync(path.join(root, 'RESULTS.md'), lines.join('\n'), { flag: 'wx' })
