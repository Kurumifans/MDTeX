// Treat all project files as data. No TeX evaluation, external tools or remote reads.
const fs = require('node:fs/promises')
const path = require('node:path')
function fieldEnd(s, i) {
  const close = s[i] === '"' ? '"' : '}'
  let depth = 0
  for (let j = i + 1; j < s.length; j++) {
    if (s[j] === '\\') {
      j++
      continue
    }
    if (!depth && s[j] === close) return j
    if (s[j] === '{') depth++
    if (s[j] === '}') depth--
  }
  return s.length
}
function database(text, records) {
  const starts = [...text.matchAll(/@([a-z]+)\s*[{(]\s*([^,\s]+)\s*,/gi)]
  const strings = new Map()
  for (const m of text.matchAll(/@string\s*[{(]\s*(\w+)\s*=\s*["{]([^"}]+)/gi))
    strings.set(m[1].toLowerCase(), m[2])
  for (const [i, m] of starts.entries()) {
    const kind = m[1].toLowerCase()
    if (['string', 'comment', 'preamble'].includes(kind)) continue
    const body = text.slice(m.index + m[0].length, starts[i + 1]?.index)
    const re = /(\w+)\s*=\s*/g,
      rec = (records[m[2]] ??= Object.create(null))
    rec.kind = kind
    let match
    while ((match = re.exec(body))) {
      const at = re.lastIndex
      let value
      if (/["{]/.test(body[at])) {
        const end = fieldEnd(body, at)
        value = body.slice(at + 1, end)
        re.lastIndex = end + 1
      } else {
        const word = /^[^,\s})]+/.exec(body.slice(at))?.[0] || ''
        value = strings.get(word.toLowerCase()) || word
      }
      const k = match[1].toLowerCase()
      if (
        /^(author|editor|title|year|date|journal|journaltitle|volume|pages|doi|eprint|booktitle|publisher|keywords|crossref)$/.test(
          k,
        )
      )
        rec[k] = value.replace(/\s+/g, ' ').trim()
    }
  }
}
function items(text, records) {
  const matches = [...text.matchAll(/\\bibitem\b\s*(?:\[([\s\S]*?)\]\s*)?\{([^{}]+)\}/g)]
  return matches.map((m, i) => {
    const key = m[2].trim(),
      r = (records[key] ??= Object.create(null))
    r.opt = m[1] || ''
    r.body = text
      .slice(m.index + m[0].length, matches[i + 1]?.index)
      .split(/\\end\s*\{thebibliography\}/)[0]
      .trim()
    return key
  })
}
async function referenceData(entry, source, safe) {
  const data = { records: Object.create(null), order: [], labels: Object.create(null), previous: [] }
  const { records } = data
  const refs = Object.create(null)
  if (!/\\(?:bibitem|bibliography|addbibresource|printbibliography|input\s*\{[^}]*\.bbl)/.test(source))
    return refs
  const stem = path.basename(entry, path.extname(entry))
  let budget = 24e6,
    latest = 0
  async function read(name, db = false) {
    const f = await safe(name, Math.min(budget, 8e6))
    if (!f) return ''
    const st = await fs.stat(f)
    if (db) latest = Math.max(latest, st.mtimeMs)
    budget -= st.size
    return fs.readFile(f, 'utf8')
  }
  const bibs = new Set()
  for (const m of source.matchAll(/\\(?:bibliography|addbibresource)\s*(?:\[[^\]]*\]\s*)?\{([^}]+)\}/g))
    for (const x of m[1].split(',')) bibs.add(x.trim().replace(/\.bib$/i, '') + '.bib')
  for (const name of [...bibs].slice(0, 32)) database(await read(name, true), records)
  for (const r of Object.values(records))
    if (r.crossref && records[r.crossref])
      for (const prop of ['year', 'publisher', 'booktitle', 'journal']) r[prop] ??= records[r.crossref][prop]
  const bbl = source.match(/\\input\s*\{([^{}]+\.bbl)\}/)?.[1] || stem + '.bbl'
  const file = await safe(bbl, 8e6)
  if (file && (await fs.stat(file)).mtimeMs + 1000 >= latest) {
    const raw = (await read(bbl)).replace(/(?<!\\)%[^\n]*/g, '')
    data.order = items(raw, records)
    for (const m of raw.matchAll(/\\entry\{([^}]+)\}\{([^}]+)\}([\s\S]*?)\\endentry/g)) {
      const r = (records[m[1]] ??= Object.create(null))
      r.kind = m[2]
      data.order.push(m[1])
      for (const v of m[3].matchAll(/\\field\{(year|title|volume|journaltitle|labelalpha)\}\{/g))
        r[v[1]] = m[3].slice(v.index + v[0].length, fieldEnd(m[3], v.index + v[0].length - 1))
      r.author ??= [...m[3].matchAll(/family=\{([^}]+)\}/g)].map((x) => x[1]).join(' and ')
    }
    const aux = await read(stem + '.aux')
    for (const m of aux.matchAll(/\\bibcite\{([^}]+)\}\{\{?([^\n{}]+)\}/g)) data.labels[m[1]] = m[2]
    data.previous = [
      ...new Set(
        [...aux.matchAll(/\\citation\{([^}]+)\}/g)].flatMap((m) => m[1].split(',').map((k) => k.trim())),
      ),
    ]
  }
  const inline = items(source, records)
  if (inline.length) {
    data.order = inline
    data.inline = true
  }
  for (const [key, r] of Object.entries(records))
    refs[key] =
      [r.author?.split(' and ')[0], r.year, r.title].filter(Boolean).join(' · ') ||
      r.body?.slice(0, 140) ||
      key
  refs['\0bibliography'] = JSON.stringify(data)
  return refs
}
module.exports = { referenceData, database, items }
