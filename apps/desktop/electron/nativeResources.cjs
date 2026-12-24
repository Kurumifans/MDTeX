const fs = require('node:fs/promises')
const path = require('node:path')
const mime = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.pdf': 'application/pdf',
  '.eps': 'application/postscript',
}
async function resources(entry, files) {
  const root = path.dirname(await fs.realpath(entry))
  const source = Object.values(files)
    .join('\n')
    .replace(/(?<!\\)%[^\n]*/g, '')
  const images = new Map()
  const unavailable = new Set()
  async function safe(target, limit) {
    if (!target || /[\\:#$%\0]/.test(target) || target.startsWith('/') || target.split('/').includes('..'))
      return
    try {
      const file = await fs.realpath(path.join(root, target)),
        rel = path.relative(root, file)
      if (rel.startsWith('..') || path.isAbsolute(rel) || path.extname(file) !== path.extname(target)) return
      const st = await fs.stat(file)
      if (st.isFile() && st.size <= limit) return file
    } catch {
      return
    }
  }
  const paths = ['']
  for (const match of source.matchAll(/\\graphicspath\s*\{((?:\s*\{[^{}]*\})+)\s*\}/g)) {
    for (const item of match[1].matchAll(/\{([^{}]+)\}/g)) paths.push(item[1])
  }
  for (const m of source.matchAll(
    /\\(?:includegraphics|plotone|pgfimage)\*?\s*(?:\[[^\]]*\]\s*)?\{([^{}]+)\}/g,
  )) {
    const key = m[1].trim()
    if (images.has(key)) continue
    if (!/[\\:#$%\0]/.test(key) && !key.startsWith('/') && !key.split('/').includes('..') &&
        (!path.extname(key) || Object.hasOwn(mime,path.extname(key).toLowerCase()))) unavailable.add(key)
    search: for (const prefix of paths.slice(0, 24)) {
      for (const suffix of path.extname(key) ? [''] : Object.keys(mime)) {
        const target = prefix + key + suffix
        const type = mime[path.extname(target).toLowerCase()]
        if (!type) continue
        const file = await safe(target, 32000000)
        if (file) {
          unavailable.delete(key)
          images.set(key, { file, type })
          break search
        }
      }
    }
  }
  for (const m of source.matchAll(
    /\\addplot\+?\s*(?:\[[^\]]*\])?\s*table\s*(?:\[[^\]]*\])?\s*\{([^{}]+\.csv)\}/g,
  )) {
    const key = '@points:' + m[1]
    if (images.has(key)) continue
    const file = await safe(m[1], 2000000)
    if (file) images.set(key, { file, type: 'text/csv' })
  }
  const refs = await require('./referenceData.cjs').referenceData(entry, source, safe)
  if (source.includes('\\label')) {
    const aux = await require('./crossLabels.cjs')
      .crossLabels(entry, files, safe)
      .catch(() => undefined)
    if (aux) refs['\0cross'] = aux
  }
  if (unavailable.size) refs['\0unavailable'] = JSON.stringify([...unavailable])
  return {
    refs,
    async read(key) {
      const image = images.get(key)
      if (!image || (await fs.realpath(image.file)) !== image.file) return null
      if ((await fs.stat(image.file)).size > 32000000) return null
      return { bytes: await fs.readFile(image.file), type: image.type }
    },
  }
}
module.exports = { resources }
