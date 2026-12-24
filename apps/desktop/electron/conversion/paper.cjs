// Work on the Pandoc document model, keeping native math and tables editable.
const path = require('node:path')
const str = (c) => ({ t: 'Str', c: String(c) })
const attr = (id) => [id || '', [], []]
const link = (id, content) => ({ t: 'Link', c: [attr(), content, ['#' + id, '']] })
const span = (id, content) => ({ t: 'Span', c: [attr(id), content] })
function each(v, cb) {
  if (!v || typeof v !== 'object') return
  if (v.t) cb(v)
  for (const child of Object.values(v)) each(child, cb)
}
function ungroup(text) {
  return text
    .replace(
      /\\(?:emph|textit|textbf|texttt|url|textsc|mbox|natexlab|bibinfo|bibfield|href|doi|enquote|bibnamefont|citenamefont)\s*(?=\{)/g,
      '',
    )
    .replace(
      /\\(?:em|newblock|bfseries|bf|it|itshape|relax|nopagebreak|unskip|BibitemShut|selectlanguage)\b/g,
      '',
    )
    .replace(/\\([&%#$])/g, '$1')
    .replace(/[{}]/g, '')
    .replace(/~/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}
async function prepare(context, input) {
  const { job, local, pandoc, warn } = context
  const src = job.children || {}
  const included = new Set()
  let budget = 1000
  function join(data, at, depth) {
    if (depth > 18 || --budget < 0) throw Error('子文件嵌套过深。')
    return data.replace(/\\(input|include|subfile)\s*\{([^{}]+)\}/g, (m, op, v) => {
      if (!v.endsWith('.tex')) v += '.tex'
      const name = [path.posix.normalize(v), path.posix.join(path.posix.dirname(at), v)].find((n) =>
        Object.hasOwn(src, n),
      )
      if (!name || included.has(name)) {
        warn('未展开子文件：' + v)
        return ''
      }
      included.add(name)
      const part = join(src[name], name, depth + 1)
      included.delete(name)
      return '\n' + part + '\n'
    })
  }
  let raw = join(input, job.entry || '', 0).replace(/(?<!\\)%[^\n]*/g, '')
  const base = path.parse(job.file || 'untitled.tex').name
  const aux = await local(base + '.aux'),
    bbl = await local(base + '.bbl')
  const labels = new Map(),
    refs = new Map(),
    numbers = new Map()
  for (const x of aux.matchAll(/\\newlabel\{([^}]+)\}\{\{([^{}]*)\}\{([^}]*)/g))
    labels.set(x[1], { number: x[2].replace(/\\,/g, ' '), page: x[3] })
  for (const x of aux.matchAll(/\\bibcite\{([^}]+)\}\{\{?(\d+)/g)) numbers.set(x[1], x[2])
  const idmap = new Map()
  function anchor(key) {
    if (!idmap.has(key)) idmap.set(key, 'mdtex' + (idmap.size + 1))
    return idmap.get(key)
  }
  const bibbody = raw.match(/\\begin\{thebibliography\}[\s\S]*?\\end\{thebibliography\}/)?.[0] || bbl
  for (const match of bibbody.matchAll(
    /\\bibitem\s*(?:\[[\s\S]*?\]\s*)?\{([^{}]+)\}([\s\S]*?)(?=\\bibitem|\\end\{thebibliography\}|$)/g,
  )) {
    const key = match[1]
    refs.set(key, ungroup(match[2].replace(/\\href\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, '$2 ($1)')))
    if (!numbers.has(key)) numbers.set(key, String(refs.size))
  }
  for (const m of raw.matchAll(/\\(?:bibliography|addbibresource)(?:\[[^\]]*\])?\{([^{}]+)\}/g)) {
    for (let name of m[1].split(',')) {
      name = name.trim()
      const data = await local(name.endsWith('.bib') ? name : name + '.bib')
      if (!data) continue
      try {
        const records = JSON.parse(await pandoc(['--sandbox', '-f', 'biblatex', '-t', 'csljson'], data))
        for (const r of records) {
          const value = [
            r.author?.map((a) => a.literal || [a.given, a.family].filter(Boolean).join(' ')).join(', '),
            r.title,
            r['container-title'] || r.publisher,
            r.volume,
            r.page,
            r.issued?.['date-parts']?.[0]?.[0],
            r.DOI ? 'https://doi.org/' + r.DOI : r.URL,
          ]
            .filter(Boolean)
            .join('. ')
            .replace(/<[^>]*>/g, '')
          if (value && (!refs.has(r.id) || bibbody.includes('\\bibinfo'))) refs.set(r.id, value)
        }
      } catch {
        warn('部分参考文献数据库未能解析。')
      }
    }
  }
  const graphics = [...raw.matchAll(/\\graphicspath\s*\{((?:\s*\{[^{}]+\}\s*)+)\}/g)].flatMap((m) =>
    Array.from(m[1].matchAll(/\{([^}]+)\}/g), (x) => x[1]),
  )
  context.graphics = graphics
  const aliases = new Map()
  raw = raw
    .replace(/\\begin\{thebibliography\}[\s\S]*?\\end\{thebibliography\}/g, '')
    .replace(
      /\\(?:bibliography|bibliographystyle|addbibresource)(?:\[[^\]]*\])?\{[^{}]*\}|\\printbibliography\b/g,
      '',
    )
    .replace(
      /\\(?:subfigure|subfloat)\s*(?:\[([^\]]*)\])?\s*\{(\\includegraphics(?:\[[^\]]*\])?\{[^{}]*\})\}/g,
      (_, label, im) => {
        const key = label?.match(/\\label\{([^}]+)\}/)?.[1]
        if (key) aliases.set(im.match(/\{([^{}]*)\}$/)[1], key)
        return '\n\n' + im + '\n\n'
      },
    )
    .replace(/\\(?:cref|Cref|autoref)\s*\{([^{}]+)\}/g, (_, keys) =>
      keys
        .split(',')
        .map((k) => '\\ref{' + k.trim() + '}')
        .join(', '),
    )
    .replace(/\\(?:onlinecite|citealp|citealt|citeauthor|citeyear|parencite|textcite)\b/g, '\\cite')
    .replace(/\\bm\s*\{/g, '\\boldsymbol{')
    // Provide an ordinary tabular for common journal wrappers.
    .replace(/\\(?:begin|end)\{(?:ruledtabular|widetext|center)\}/g, '')
    .replace(/\\begin\{tabular\*\}\{[^{}]+\}/g, '\\begin{tabular}')
    .replace(/\\end\{tabular\*\}/g, '\\end{tabular}')
  const doc = JSON.parse(await pandoc(['--sandbox', '-f', 'latex', '-t', 'json'], raw))
  const used = new Set(),
    available = new Set(),
    dest = new Map()
  const counters = { Figure: 0, Table: 0, eq: 0 }
  const section = []
  function define(key, num) {
    if (!key) return num
    available.add(key)
    const val = labels.get(key)?.number || String(num)
    dest.set(key, val)
    return val
  }
  function visit(node) {
    if (['Figure', 'Table'].includes(node.t)) {
      const key = node.c[0][0],
        n = define(key, ++counters[node.t])
      if (key) node.c[0][0] = anchor(key)
      const caption = node.c[1][1]?.[0]
      if (caption && ['Plain', 'Para'].includes(caption.t))
        caption.c.unshift(str((node.t === 'Figure' ? 'Figure ' : 'Table ') + n + '.'), { t: 'Space' })
    } else if (node.t === 'Header') {
      const [level, a] = node.c
      section.length = level
      section[level - 1] = (section[level - 1] || 0) + 1
      if (a[0]) {
        define(a[0], section.join('.'))
        a[0] = anchor(a[0])
      }
    } else if (node.t === 'Image' && aliases.has(node.c[2][0])) {
      const key = aliases.get(node.c[2][0])
      define(key, counters.Figure)
      node.c[0][0] = anchor(key)
    } else if (node.t === 'Math') {
      let tex = node.c[1]
      const keys = Array.from(tex.matchAll(/\\label\{([^}]+)\}/g), (x) => x[1])
      const env = tex.match(/^\s*\\begin\{(equation|eqnarray|align|gather|multline)(\*?)\}/)
      const tag = tex.match(/\\tag\*?\{([^{}]+)\}/)?.[1]
      const numbered = (env && !env[2]) || keys.length || tag
      if (env) {
        tex = tex.replace(/\\(?:begin|end)\{(?:equation|eqnarray|align|multline|gather)\*?\}/g, '').trim()
        if (env[1] === 'eqnarray') tex = tex.replace(/&\s*([=+<>-])\s*&/g, '&$1')
        if (tex.includes('\\\\') || tex.includes('&'))
          tex = '\\begin{aligned}' + tex.replace(/\\\\\s*$/, '') + '\\end{aligned}'
      }
      node.c[1] = tex
        .replace(/\\(?:label|tag\*?)\{[^{}]*\}|\\(?:notag|nonumber|displaystyle)\b/g, '')
        .replace(/\\(?:bm|boldsymbol)\{/g, '\\mathbf{')
        .trim()
      if (numbered && node.c[0].t === 'DisplayMath') {
        const n = ++counters.eq
        const values = keys.map((k, i) => define(k, tag || n + i))
        counters.eq += Math.max(0, keys.length - 1)
        const math = { t: 'Math', c: node.c }
        node.t = 'Span'
        const content = [math, { t: 'Space' }]
        if (!keys.length) content.push(str('(' + (tag || n) + ')'))
        keys.forEach((key, i) => content.push(span(anchor(key), [str('(' + values[i] + ')')])))
        node.c = [attr(), content]
        return true
      }
    }
  }
  function walk(obj) {
    if (!obj || typeof obj !== 'object') return
    if (obj.t && visit(obj)) return
    for (const v of Object.values(obj)) walk(v)
  }
  walk(doc)
  function cite(key) {
    used.add(key)
    if (!numbers.has(key)) numbers.set(key, String(Math.max(0, ...Array.from(numbers.values(), Number)) + 1))
    if (!refs.has(key)) {
      warn('未解析的引文：' + key)
      return str(key)
    }
    return link(anchor('bib:' + key), [str(numbers.get(key))])
  }
  each(doc, (node) => {
    if (node.t === 'Link') {
      const props = Object.fromEntries(node.c[0][2])
      const k = props.reference
      if (!k) return
      const value =
        props['reference-type'] === 'pageref' ? labels.get(k)?.page : dest.get(k) || labels.get(k)?.number
      if (!value || !available.has(k)) warn('需核对交叉引用：' + k)
      const label = value || k
      node.c[1] = [str(props['reference-type'] === 'eqref' ? '(' + label + ')' : label)]
      node.c[0] = attr()
      node.c[2][0] = '#' + anchor(k)
    } else if (node.t === 'Cite') {
      const items = [str('[')]
      node.c[0].forEach((r, i) => {
        if (i) items.push(str(','), { t: 'Space' })
        items.push(...r.citationPrefix, cite(r.citationId), ...r.citationSuffix)
      })
      items.push(str(']'))
      node.t = 'Span'
      node.c = [attr(), items]
    }
  })
  const all = bibbody || raw.includes('\\nocite{*}') ? [...refs.keys()] : [...used].filter((k) => refs.has(k))
  if (all.length) {
    for (const k of all) if (!numbers.has(k)) numbers.set(k, String(numbers.size + 1))
    all.sort((a, b) => Number(numbers.get(a)) - Number(numbers.get(b)))
    doc.blocks.push({ t: 'Header', c: [1, attr('references'), [str('References')]] })
    for (const key of all)
      doc.blocks.push({
        t: 'Para',
        c: [
          span(anchor('bib:' + key), [str('[' + numbers.get(key) + ']')]),
          { t: 'Space' },
          str(refs.get(key)),
        ],
      })
  }
  context.stats.references = all.length
  context.stats.labels = available.size
  return doc
}
module.exports = { prepare, each }
