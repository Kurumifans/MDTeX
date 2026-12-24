const fs = require('node:fs/promises')
const path = require('node:path')
// A mismatch disables the entire snapshot, including page numbers.
function stamp(text) {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return h >>> 0
}
function fields(text) {
  const values = []
  let depth = 0,
    start = 0
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\') {
      i++
      continue
    }
    if (text[i] === '{' && depth++ === 0) start = i + 1
    if (text[i] === '}' && --depth === 0) values.push(text.slice(start, i))
  }
  return values
}
async function crossLabels(entry, files, safe) {
  const main = path.basename(entry, path.extname(entry)) + '.aux'
  const file = await safe(main, 4e6)
  if (!file) return
  const time = (await fs.stat(file)).mtimeMs,
    stamps = Object.create(null),
    entries = Object.create(null)
  for (const [name, text] of Object.entries(files)) {
    const f = await safe(name, 16000000)
    if (!f || (await fs.stat(f)).mtimeMs > time) return
    stamps[name] = stamp(text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'))
  }
  const queue = [main],
    seen = new Set()
  let budget = 6e6
  while (queue.length && seen.size < 64) {
    const name = queue.pop()
    if (seen.has(name)) continue
    seen.add(name)
    const f = await safe(name, budget)
    if (!f) continue
    const bytes = await fs.readFile(f)
    budget -= bytes.length
    if (budget < 0) return
    for (const line of bytes.toString('utf8').split(/\r?\n/)) {
      const child = /^\\@input\{([^{}]+\.aux)\}/.exec(line)
      if (child) {
        queue.push(child[1])
        continue
      }
      const m = /^\\newlabel\{([^{}]{1,512})\}\{(.+)\}\s*%?$/.exec(line)
      if (!m || m[1].endsWith('@cref')) continue
      const [n = '', page = ''] = fields(m[2])
      const v = n.replace(/\\[, ]/g, ' ').trim()
      if (/^[A-Za-z0-9.(): -]{1,64}$/.test(v)) entries[m[1]] = [v, /^[\w.-]{1,16}$/.test(page) ? page : '']
    }
  }
  if (Object.keys(entries).length) return JSON.stringify({ entries, stamps })
}
module.exports = { crossLabels }
