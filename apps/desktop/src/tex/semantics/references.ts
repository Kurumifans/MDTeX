import type { Occurrence } from './analyze.ts'
import type { Box } from './paper.ts'
type Fields = Record<string, string>
type Data = {
  records: Record<string, Fields>
  labels: Fields
  previous: string[]
  order: string[]
  inline?: boolean
}
const cache = new WeakMap<Fields, Data>()
export const metadata = '\0bibliography'
const split = (value: string) =>
  value
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean)
const accents: Fields = {
  "'": '\u0301',
  '"': '\u0308',
  '^': '\u0302',
  v: '\u030c',
  '`': '\u0300',
  '~': '\u0303',
}
const journals: Fields = {
  mnras: 'MNRAS',
  apj: 'ApJ',
  apjs: 'ApJS',
  apjl: 'ApJL',
  araa: 'ARA&A',
  aap: 'A&A',
  aj: 'AJ',
  pasp: 'PASP',
  gamma: 'γ',
  eta: 'η',
  nat: 'Nature',
  prd: 'Phys. Rev. D',
  rmxaa: 'Rev. Mex. Astron. Astrofis.',
  textquoteright: '’',
  sigma: 'σ',
  alpha: 'α',
  beta: 'β',
  ss: 'ß',
  l: 'ł',
  textendash: '–',
  slash: '/',
}
const abbreviations: Fields = {
  Physical: 'Phys.',
  Physics: 'Phys.',
  Review: 'Rev.',
  Reviews: 'Rev.',
  Letters: 'Lett.',
  Materials: 'Mater.',
  Journal: 'J.',
  Nature: 'Nat.',
  Advanced: 'Adv.',
  Frontiers: 'Front.',
  Applied: 'Appl.',
  Chemistry: 'Chem.',
  Chemical: 'Chem.',
  Computer: 'Comput.',
  Computational: 'Comput.',
  Communications: 'Commun.',
  Crystallography: 'Crystallogr.',
  Modern: 'Mod.',
  Science: 'Sci.',
  Condensed: 'Condens.',
  of: '',
  in: '',
}
function journalAbbreviation(title: string) {
  return title
    .split(/\s+/)
    .map((word) => (Object.hasOwn(abbreviations, word) ? abbreviations[word] : word))
    .filter(Boolean)
    .join(' ')
}
const plain = (s = '') =>
  s
    .replace(/\\JournalTitle\s*\{([^{}]*)\}/g, (_, title) => journalAbbreviation(title))
    .replace(/\\(?:makeatother|makeatletter|bibitemStop|bfseries|selectfont)\b/g, '')
    .replace(/\\c\s*\{?([cCsS])\}?/g, (_, c) => (c + '\u0327').normalize())
    .replace(/\\(?:sqrt)\s*\{([^{}]+)\}/g, '√$1')
    .replace(/\\tilde\s*\{n\}/g, 'ñ')
    .replace(/\\\.\s*\{?Z\}?/g, 'Ż')
    .replace(/\\mn@doi\s*\[([^\]]+)\]\s*\{[^}]+\}/g, '$1')
    .replace(/\\(?:doi|dodoi)\s*\{/g, 'doi: {')
    .replace(/\\doarXiv\s*\{/g, 'arXiv:{')
    .replace(/\\hskip\s*[\d.]+em(?: plus [\d.]+em)?(?: minus [\d.]+em)?/g, ' ')
    .replace(/\\bar\s*\{([a-z])\}/g, '$1̄')
    .replace(/\\(?:enquote|JournalTitle|BIBentry(?:ALT|STD)interwordspacing|tt)\b/g, '')
    .replace(/\\([a-zA-Z]+)\b/g, (all, k) => (Object.hasOwn(journals, k) ? journals[k] : all))
    .replace(/``/g, '“')
    .replace(/''/g, '”')
    .replace(/\\etalchar\s*/g, '')
    .replace(/\\S(?![a-zA-Z])/g, '§')
    .replace(/\\(?:bibinfo|bibfield|href|href@noop|Eprint)\s*\{[^{}]*\}/g, '')
    .replace(/\\BibitemShut\s*\{NoStop\}/g, '.')
    .replace(/\\BibitemShut\s*\{Stop\}/g, '')
    .replace(
      /\\(?:emph|bibnamefont|bibfnamefont|citenamefont|natexlab|textbf|textit|url|textnormal|textsc|mbox|mathrm)\b\s*/g,
      '',
    )
    .replace(/\\(?:newblock|and|space)\b/g, ' ')
    .replace(
      /\\(?:BibitemOpen|relax|protect|it|bf|em|sc|rm|normalfont|selectfont|allowbreak|unskip|nobreak|penalty\d*)\b/g,
      '',
    )
    .replace(/\\(['"^`~]|v(?=\s|\{))\s*\{?(?:\\i|([a-zA-Z]))\}?/g, (_, a, c) =>
      ((c || 'i') + accents[a]).normalize(),
    )
    .replace(/\\([&%_$#])/g, '$1')
    .replace(/[{}$]/g, '')
    .replace(/\\[\\\s,:;]|~/g, ' ')
    .replace(/---/g, '—')
    .replace(/--/g, '–')
    .replace(/\s+/g, ' ')
    .replace(/\(\s+/g, '(')
    .replace(/\s+([,.;])/g, '$1')
    .trim()
function dataFor(refs: Fields) {
  let d = cache.get(refs)
  if (!d) {
    d = refs[metadata]
      ? (JSON.parse(refs[metadata]) as Data)
      : { records: {}, labels: {}, previous: [], order: [] }
    cache.set(refs, d)
  }
  return d
}
export const citationPattern =
  /\\((?:[cC]ite(?:p|t|alt|alp|num|author|yearpar|year|palias|talias)?|[pP]arencite|[tT]extcite|autocite|footcite|supercite|nocite)s?)(\*?)\s*(?:\[([^\]]*)\]\s*)?(?:\[([^\]]*)\]\s*)?\{([^{}]+)\}/g
function ordered(list: Occurrence[], files: Fields) {
  const pieces: string[] = []
  function add(o: Occurrence, depth: number) {
    if (depth > 40) return
    const s = files[o.file]
    let last = 0
    for (const child of list)
      if (child.parent === o.id && child.from != null && child.to != null) {
        pieces.push(s.slice(last, child.from))
        add(child, depth + 1)
        last = child.to
      }
    pieces.push(s.slice(last))
  }
  if (list.length) add(list[0], 0)
  return pieces
    .join('\n')
    .replace(/(?<!\\)%[^\n]*/g, '')
    .replace(/\\begin\{(?:verbatim|lstlisting|minted)\}[\s\S]*?\\end\{(?:verbatim|lstlisting|minted)\}/g, '')
}
export function referenceModel(list: Occurrence[], files: Fields, refs: Fields) {
  const source = ordered(list, files)
  // Reuse the expensive formatted catalogue across ordinary prose edits.
  const signature = [
    source.split(/\\begin\s*\{document\}/)[0],
    source.match(citationPattern),
    source.match(/\\\w*cites\b[^\n]*/g),
    source.match(/\\(?:bibliographystyle|defcitealias|bibliography)\b[^\n]*/g),
    source.match(/\\begin\s*\{thebibliography\}[\s\S]*?\\end\s*\{thebibliography\}/g),
  ]
    .map((x) => JSON.stringify(x))
    .join('\0')
  const prev = compiled.get(refs)
  if (prev?.signature === signature) return prev.result
  const result = build(source, refs)
  compiled.set(refs, { signature, result })
  return result
}
const initialKeys = new WeakMap<Fields, string[]>()
const compiled = new WeakMap<Fields, { signature: string; result: ReturnType<typeof build> }>()
function build(source: string, refs: Fields) {
  const pre = source.split(/\\begin\s*\{document\}/)[0]
  const data = dataFor(refs)
  const records = new Map(Object.entries(data.records))
  const inline = [...source.matchAll(/\\bibitem\b\s*(?:\[([\s\S]*?)\]\s*)?\{([^{}]+)\}/g)]
  const manual = inline.map((m, i) => {
    const key = m[2].trim()
    records.set(key, {
      ...records.get(key),
      opt: m[1] || '',
      body: source
        .slice(m.index + m[0].length, inline[i + 1]?.index)
        .split(/\\end\s*\{thebibliography\}/)[0]
        .trim(),
    })
    return key
  })
  const aliases = new Map(
    [...source.matchAll(/\\defcitealias\s*\{([^}]+)\}\s*\{([^}]+)\}/g)].map((m) => [m[1], m[2]]),
  )
  const requested = new Set<string>()
  for (const m of source.matchAll(citationPattern)) {
    for (const k of split(m[5])) if (!k.includes('#')) requested.add(k)
    if (m[1].endsWith('cites')) {
      const rest = /\s*(?:\[[^\]]*\]\s*){0,2}\{([^{}]+)\}/y
      rest.lastIndex = m.index + m[0].length
      let part
      while ((part = rest.exec(source))) for (const k of split(part[1])) requested.add(k)
    }
  }
  const style =
    source.match(/\\bibliographystyle\s*\{([^}]+)\}/)?.[1] || pre.match(/\bstyle\s*=\s*([\w-]+)/)?.[1] || ''
  const authorYear =
    !/\bnumbers\b(?!\s*=)|numeric|apsrev|revtex|IEEEtran|unsrt\b/.test(pre + style) &&
    (/authoryear|dinat|aastex|mnras|aa\}|\bapa\b|harvard|chicago/.test(pre + style) ||
      (/natbib/.test(pre) && [...records.values()].some((r) => r.opt?.includes('('))))
  const square = /\bsquare\b/.test(pre) || (style === 'plainnat' && !/\bround\b/.test(pre))
  const compress =
    /JHEP|jheppub|wlscirep|revtex|compress|numeric-comp|\{cite\}|apsrev/.test(pre + style) &&
    !/nocompress/.test(pre)
  const sort = compress || /\bsort\b/.test(pre)
  const ieee = /IEEEtran|ieeeconf/.test(pre + style)
  const superscript = /\bsuper\b|jcp\b|wlscirep/.test(pre)
  const alpha = /^alpha/.test(style)
  const keys = [...requested]
  const initial = initialKeys.get(refs) ?? keys
  initialKeys.set(refs, initial)
  const changed = (data.previous.length ? data.previous : initial).join(',') !== keys.join(',')
  const useOrder = data.order.length && !data.inline && !changed
  const wanted = keys.flatMap((k) => (k === '*' ? [...records.keys()] : [k]))
  const available = (k: string) => records.has(k) || (Object.hasOwn(refs, k) && !data.inline)
  const order = [
    ...new Set(
      manual.length
        ? manual
        : useOrder
          ? [...data.order, ...wanted.filter(available)]
          : wanted.filter(available),
    ),
  ]
  const info = new Map<
    string,
    {
      short: string
      full: string
      year: string
      body: string
      label: string
      doi?: string
      arxiv?: string
      kind?: string
      keywords?: string
      journal?: string
      volume?: string
    }
  >()
  for (const k of order) {
    const r = records.get(k) ?? {}
    const opt = plain(r.opt)
    // Chicago and MNRAS wrap corporate names and accents inside nested braces.
    const chicago = r.opt?.match(
      /\\citeauthoryear\s*\{((?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*)\}\s*\{((?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*)\}\s*\{(\d{4}\w*)\}/,
    )
    const parts = chicago
      ? [chicago[0], plain(chicago[2]), chicago[3], plain(chicago[1])]
      : (/^(.+?)\s*\(([^()]*)\)(.*)$/.exec(opt) ?? /^(.+?),\s*(\d{4}\w*)$/.exec(opt))
    const names = plain(r.author || r.editor)
      .split(/\s+and\s+/)
      .filter(Boolean)
      .map((n) => (n.includes(',') ? n.split(',')[0] : n.split(' ').at(-1)!))
    const full = parts?.[3]?.trim() || names.join(', ').replace(/, ([^,]*)$/, ' and $1') || parts?.[1] || ''
    const short = parts?.[1]?.trim().replace(/,$/, '') || (names.length > 2 ? names[0] + ' et al.' : full)
    const year = parts?.[2] || r.year || r.date?.slice(0, 4) || ''
    const compiled = (field: string) =>
      r.body?.match(new RegExp('\\\\bibinfo\\s*\\{' + field + '\\}\\s*\\{([^{}]*)\\}'))?.[1]
    const journal = plain(
      compiled('journal') ||
        r.body?.match(/\\JournalTitle\s*\{[^{}]+\}/)?.[0] ||
        r.journal ||
        r.journaltitle ||
        r.booktitle,
    )
    const formattedAuthor = plain(r.author || r.editor)
      .split(' and ')
      .map((n) => n.replace(/^([^,]+),\s*(.+)$/, '$2 $1'))
      .join(' and ')
    const modern = /biblatex/.test(pre)
      ? [
          formattedAuthor && formattedAuthor + '.',
          r.title && (r.kind === 'article' ? '“' + plain(r.title) + '.”' : plain(r.title) + '.'),
          journal && 'In: ' + journal,
          r.publisher && r.publisher + ',',
          [r.volume, year && (journal ? '(' + year + ')' : year)].filter(Boolean).join(' ') +
            (year ? (r.pages ? ',' : '.') : ''),
          plain(r.pages) && 'pp. ' + plain(r.pages) + '.',
          r.doi && 'doi: ' + r.doi + '.',
        ]
          .filter(Boolean)
          .join(' ')
      : ''
    const body =
      plain(!authorYear && /revtex/.test(pre) ? r.body?.replace(/\\natexlab\s*\{[^}]*\}/g, '') : r.body) ||
      modern ||
      [
        plain(r.author || r.editor),
        plain(r.title),
        journal,
        [r.volume, plain(r.pages)].filter(Boolean).join(', '),
        r.publisher,
        year && '(' + year + ')',
      ]
        .filter(Boolean)
        .join(', ') ||
      (Object.hasOwn(refs, k) ? refs[k] : k)
    const label =
      (useOrder && Object.hasOwn(data.labels, k) ? data.labels[k] : '') ||
      ((!parts || style === 'apalike') && opt) ||
      r.labelalpha ||
      (alpha ? (names.length > 1 ? names.map((n) => n[0]).join('') : short.slice(0, 3)) + year.slice(-2) : '')
    info.set(k, {
      short,
      full,
      year,
      body,
      label,
      kind: r.kind,
      keywords: r.keywords,
      journal,
      volume: compiled('volume') || r.volume,
      doi: r.doi || r.body?.match(/doi\.org\/([^}\s]+)/)?.[1],
      arxiv: r.eprint || r.body?.match(/arxiv\.org\/abs\/([^}\s]+)/i)?.[1],
    })
  }
  if (
    !manual.length &&
    !useOrder &&
    (/^(plain|abbrv|alpha|apalike)/.test(style) || (authorYear && !/sorting=none/.test(pre)))
  )
    order.sort((a, b) => {
      const x = info.get(a)!,
        y = info.get(b)!
      return (x.full + x.year).localeCompare(y.full + y.year)
    })
  const duplicates = new Map<string, string[]>()
  for (const [i, k] of order.entries()) {
    const x = info.get(k)!
    x.label ||= String(i + 1)
    if (authorYear && x.short && x.year) {
      const key = x.short + x.year
      const group = duplicates.get(key) ?? []
      group.push(k)
      duplicates.set(key, group)
    }
  }
  for (const group of duplicates.values())
    if (group.length > 1) group.forEach((k, i) => (info.get(k)!.year += String.fromCharCode(97 + i)))
  function citation(cmd: string, value: string, before = '', after = ''): Box {
    const notes = (text: string) =>
      plain(text.replace(/\\cite[tp]alias\{([^}]+)\}/g, (_, k) => aliases.get(k) ?? k))
    const keys = compress && /revtex/.test(pre) ? [...new Set(split(value))] : split(value)
    const star = cmd.endsWith('*')
    let name = cmd.toLowerCase().replace(/\*$/, '')
    if (name === 'cite' && (before || after) && /natbib/.test(pre)) name = 'citep'
    if (name === 'nocite') return { tag: 'text', text: '' }
    const numeric = !authorYear && !/author|year|alias/.test(name)
    if (!numeric && /\bsort\b/.test(pre)) keys.sort((a, b) => order.indexOf(a) - order.indexOf(b))
    else if (numeric && sort) keys.sort((a, b) => Number(info.get(a)?.label) - Number(info.get(b)?.label))
    const parts: string[] = []
    const bracket = (s: string) =>
      name === 'supercite' || superscript || /num|alt|alp/.test(name) ? s : '[' + s + ']'
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i],
        x = info.get(k)
      if (!x) {
        parts.push('?' + k)
        continue
      }
      let who = (star ? x.full : x.short) || k
      if (/mnras|aastex/.test(pre)) who = who.replace(/ and /g, ' & ')
      if (/alias/.test(name)) parts.push(aliases.get(k) || k)
      else if (name === 'citeauthor') parts.push(who)
      else if (name === 'citeyear' || name === 'citeyearpar') parts.push(x.year)
      else if (numeric) {
        let text = x.label
        if (compress) {
          let j = i
          while (j + 1 < keys.length && Number(info.get(keys[j + 1])?.label) === Number(x.label) + j + 1 - i)
            j++
          if (j - i >= 2) {
            text += (ieee ? ']–[' : '–') + info.get(keys[j])!.label
            i = j
          }
        }
        parts.push(/^(citet|textcite)$/.test(name) ? who + ' ' + bracket(text) : text)
      } else {
        const textual = /^(cite|citet|textcite)$/.test(name)
        let years = x.year,
          lastYear = x.year
        while (
          i + 1 < keys.length &&
          info.get(keys[i + 1])?.[star ? 'full' : 'short'] === (star ? x.full : x.short) &&
          !!x.short
        ) {
          const next = info.get(keys[++i])!.year
          years +=
            next.slice(0, 4) === lastYear.slice(0, 4) && next.length === 5 ? ',' + next.slice(4) : ', ' + next
          lastYear = next
        }
        parts.push(
          who +
            (textual ? ' (' + years + ')' : (/mnras|aastex|citealt/.test(pre + name) ? ' ' : ', ') + years),
        )
      }
    }
    const text =
      (before ? notes(before) + ' ' : '') +
      parts.join(
        numeric
          ? ieee
            ? '], ['
            : ', '
          : square
            ? ', '
            : /^(cite|citet|textcite)$/.test(name) && !/mnras|sectionbib/.test(pre)
              ? ', '
              : '; ',
      ) +
      (after ? ', ' + notes(after) : '')
    let rendered = numeric
      ? /^(citet|textcite)$/.test(name)
        ? text
        : bracket(text)
      : /^(citep|citepalias|citeyearpar|parencite|autocite|footcite)$/.test(name)
        ? '(' + text + ')'
        : text
    if (!numeric && after && /^(cite|citet|textcite)$/.test(name))
      rendered = rendered.replace('), ' + notes(after), ', ' + notes(after) + ')')
    if (square && !numeric) rendered = rendered.replaceAll('(', '[').replaceAll(')', ']')
    return { tag: 'citation', text: rendered, keys, raised: name === 'supercite' || superscript }
  }
  function entries(options = '') {
    const type = options.match(/(?:^|,)\s*type\s*=\s*([^,\s]+)/)?.[1]
    const keyword = options.match(/\bkeyword\s*=\s*([^,\s]+)/)?.[1]
    return order.flatMap((k) => {
      const r = info.get(k)!
      if ((type && type !== r.kind) || (keyword && !split(r.keywords || '').includes(keyword))) return []
      return [
        {
          tag: 'entry',
          keys: [k],
          text: (authorYear ? '' : /wlscirep/.test(pre) ? r.label + '. ' : '[' + r.label + '] ') + r.body,
          journal: r.journal,
          volume: r.volume,
        } as Box,
      ]
    })
  }
  return { citation, entries, info, records }
}
