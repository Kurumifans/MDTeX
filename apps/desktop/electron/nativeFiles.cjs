const path = require('node:path')
const fs = require('node:fs/promises')
const { randomUUID } = require('node:crypto')

async function readPaper(file, observe) {
  const entry = await fs.realpath(file)
  const root = path.dirname(entry),
    name = path.basename(entry)
  const files = Object.create(null),
    edges = Object.create(null)
  const known = new Map()
  let left = 4000000
  async function visit(filename, depth) {
    if (depth > 24 || known.size >= 256) throw Error('工程文件过多')
    const real = await fs.realpath(filename)
    const rel = path.relative(root, real)
    if (rel.startsWith('..') || path.isAbsolute(rel) || path.extname(rel).toLowerCase() !== '.tex')
      throw Error('路径超出范围')
    if (known.has(real)) return known.get(real)
    const stat = await fs.stat(real)
    if (!stat.isFile() || stat.size > left) throw Error('文件过大')
    observe?.(real, stat)
    const bytes = await fs.readFile(real)
    left -= bytes.length
    const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    if (raw.includes('\0')) throw Error('仅支持 UTF-8 文本')
    const key = rel.split(path.sep).join('/')
    files[key] = raw
    known.set(real, key)
    // Limit path macros to explicit constant directory definitions.
    const macros = new Map()
    let skipped = false
    for (const line of raw.split(/\r?\n/)) {
      if (/^\s*\\iffalse\b/.test(line)) skipped = true
      if (/^\s*\\fi\b/.test(line)) {
        skipped = false
        continue
      }
      if (skipped) continue
      const def = /^\s*\\newcommand\{(\\[A-Za-z]+)\}\{([A-Za-z0-9_.\/-]+)\}\s*(?:%.*)?$/.exec(line)
      if (def) macros.set(def[1], def[2])
      const m =
        /^[ \t]*(\\(?:input|include)\s*\{([^{}%#$:\r\n]+)\})[ \t]*(?:[.,;]|\\\\\*?(?:\[[+-]?[\d.]+(?:cm|mm|pt|em|ex|in)\])?)?[ \t]*(?:%.*)?$/.exec(
          line,
        )
      if (!m) continue
      const target = m[2].trim().replace(/^\\[A-Za-z]+(?=\/)/, (name) => macros.get(name) ?? name)
      if (target.includes('\\')) continue
      if (target.startsWith('/') || target.split('/').includes('..')) continue
      const location = path.resolve(root, /\.tex$/i.test(target) ? target : target + '.tex')
      try {
        edges[JSON.stringify([key, m[1]])] = await visit(location, depth + 1)
      } catch {
        /* no edge means the command remains visible with a diagnostic */
      }
    }
    return key
  }
  const entryId = await visit(entry, 0)
  return { name, entryId, files, edges }
}

async function exportPaper(folder, files) {
  const tmp = await fs.mkdtemp(path.join(folder, '.mdtex-'))
  try {
    for (const [key, raw] of Object.entries(files)) {
      if (
        !/\.tex$/i.test(key) ||
        key.split('/').some((p) => !p || p === '..' || p === '.') ||
        /[\\:\0]/.test(key) ||
        typeof raw !== 'string' ||
        !raw.isWellFormed()
      )
        throw Error('无效文件')
      const output = path.resolve(tmp, key)
      if (path.relative(tmp, output).startsWith('..')) throw Error('路径超出范围')
      await fs.mkdir(path.dirname(output), { recursive: true })
      await fs.writeFile(output, raw, { flag: 'wx' })
    }
    const dest = path.join(folder, 'MDTeX-' + randomUUID().slice(0, 12))
    await fs.rename(tmp, dest)
    return dest
  } catch (error) {
    if (
      path.dirname(path.resolve(tmp)) === path.resolve(folder) &&
      path.basename(tmp).startsWith('.mdtex-')
    )
      await fs.rm(tmp, { recursive: true, force: true })
    throw error
  }
}
module.exports = { readPaper, exportPaper }
