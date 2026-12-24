import { columns, graphicOptions, type Column } from './layout.ts'
import { crossIndex } from './cross.ts'
import { referenceModel } from './references.ts'
import type { Item, Occurrence } from './analyze.ts'
import { finishMath, previewMacros } from './previewMath.ts'

export type Box = Partial<Column> & {
  rule?: string
  bottom?: boolean
  ruled?: boolean
  tag: string
  keys?: string[]
  raised?: boolean
  journal?: string
  volume?: string
  text?: string
  parts?: Box[]
  token?: Item
  span?: number
  rows?: number
  width?: number
  note?: string
  macros?: Record<string, string>
}
type Group = { value: string; end: number }
export function group(s: string, start: number, open = '{', close = '}'): Group | undefined {
  while (start < s.length && /\s/.test(s[start])) start++
  if (s[start] !== open) return
  let level = 1
  for (let i = start + 1; i < s.length; i++) {
    if (s[i] === '\\') {
      i++
      continue
    }
    if (s[i] === '%') {
      const next = s.indexOf('\n', i)
      if (next < 0) return
      i = next
      continue
    }
    if (s[i] === open) level++
    else if (s[i] === close && !--level) return { value: s.slice(start + 1, i), end: i + 1 }
  }
}
function splitCells(body: string) {
  const rows: string[][] = [[]]
  let start = 0,
    depth = 0,
    math = false
  const add = (i: number) => rows.at(-1)!.push(body.slice(start, i).trim())
  for (let i = 0; i < body.length; i++) {
    const c = body[i]
    if (c === '\\') {
      if (body[i + 1] === '\\' && !depth && !math) {
        add(i)
        rows.push([])
        start = group(body, i + 2, '[', ']')?.end ?? i + 2
        i = start - 1
      } else i++
    } else if (c === '$') math = !math
    else if (c === '{') depth++
    else if (c === '}') depth--
    else if (c === '&' && !depth && !math) {
      add(i)
      start = i + 1
    }
  }
  add(body.length)
  return rows.filter((r) => r.length > 1 || r[0])
}
type Macro = { body: string; count: number; optional?: string }
function definition(s: string, i: number) {
  const m =
    /^\\(?:(?:re)?newcommand|providecommand|DeclareRobustCommand|def)\*?\s*(?:\{(\\[a-zA-Z@]+)\}|(\\[a-zA-Z@]+))((?:#\d)*)/.exec(
      s.slice(i, i + 200),
    )
  if (!m) return
  let at = i + m[0].length
  const args = group(s, at, '[', ']')
  if (args) at = args.end
  const opt = args && group(s, at, '[', ']')
  const body = group(s, opt?.end ?? at)
  if (!body) return
  return {
    name: m[1] || m[2],
    end: body.end,
    macro: { body: body.value, count: args ? Number(args.value) : m[3].length / 2, optional: opt?.value },
  }
}
const styles: Record<string, string> = {
  textsl: 'i',
  IEEEauthorrefmark: 'sup',
  textbf: 'b',
  textit: 'i',
  emph: 'i',
  texttt: 'code',
  textrm: 'span',
  textnormal: 'span',
  textsf: 'sans',
  textsc: 'caps',
  underline: 'u',
  sout: 's',
  textsuperscript: 'sup',
  textsubscript: 'sub',
  mbox: 'span',
  text: 'span',
  url: 'url',
  path: 'code',
  doi: 'url',
  thanks: 'footnote',
  footnote: 'footnote',
  tablefootnote: 'footnote',
  tnote: 'sup',
  footnotetext: 'footnote',
  title: 'title',
  author: 'author',
  affiliation: 'affiliation',
  affil: 'affiliation',
  address: 'affiliation',
  institute: 'affiliation',
  email: 'email',
  date: 'date',
  authorrunning: 'small',
  titlerunning: 'small',
  collaboration: 'author',
  keywords: 'keywords',
  keyword: 'keywords',
  abstract: 'abstract',
  pacs: 'keywords',
  IEEEauthorblockN: 'author',
  IEEEauthorblockA: 'affiliation',
  paragraph: 'b',
  subparagraph: 'b',
  section: 'heading',
  subsection: 'heading',
  subsubsection: 'heading',
  caption: 'caption',
  subcaption: 'caption',
  acknowledgments: 'ack',
  shorttitle: 'small',
  shortauthors: 'small',
  correspondingauthor: 'author',
  State: 'step',
  STATE: 'step',
  KwIn: 'step',
  KwOut: 'step',
  Require: 'step',
  Ensure: 'step',
  Comment: 'small',
  boxed: 'code',
  fbox: 'code',
  makecell: 'span',
}
const headings: Record<string, string> = {
  abstract: 'Abstract',
  keywords: 'Keywords',
  IEEEkeywords: 'Index terms',
  ack: 'Acknowledgments',
  acknowledgments: 'Acknowledgments',
  acknowledgements: 'Acknowledgements',
  thebibliography: 'References',
  proof: 'Proof',
  remark: 'Remark',
  theorem: 'Theorem',
  lemma: 'Lemma',
  proposition: 'Proposition',
  definition: 'Definition',
  corollary: 'Corollary',
  example: 'Example',
  assumption: 'Assumption',
  conjecture: 'Conjecture',
}
const envs = new Set(
  'ruledtabular figure figure* table table* center centering flushleft flushright landscape small footnotesize normalsize scriptsize large quote quotation description inparaenum itemize enumerate equation* algorithm algorithm* algorithmic algorithmic* algorithm2e algorithms threeparttable tablenotes subfigure subtable minipage titlepage appendix appendices adjustbox adjustwidth tcolorbox widetext split abstract* document'
    .split(' ')
    .filter((x) => !['equation*', 'split'].includes(x)),
)
const layout = new Set(
  'centering raggedright raggedleft clearpage clearpageafter newpage noindent indent small bigskip medskip smallskip normalsize footnotesize scriptsize tiny large Large LARGE huge Huge hfill vfill linebreak pagebreak relax protect sloppy flushbottom onecolumn twocolumn appendix longtable endhead endfirsthead endfoot endlastfoot hline midrule toprule bottomrule maketitle tableofcontents printbibliography DontPrintSemicolon normalfont singlespacing doublespacing selectfont balance IEEEpeerreviewmaketitle IEEEoverridecommandlockouts null strut xspace thickhline'.split(
    ' ',
  ),
)
const symbols: Record<string, string> = {
  o: 'ø',
  i: 'ı',
  l: 'ł',
  textendash: '–',
  newblock: ' ',
  LaTeX: 'LaTeX',
  TeX: 'TeX',
  ldots: '…',
  dots: '…',
  quad: ' ',
  qquad: ' ',
  newline: '\n',
  par: '\n',
  and: ' · ',
  copyright: '©',
  S: '§',
  dag: '†',
  dagger: '†',
  pm: '±',
  times: '×',
  textemdash: '—',
  textbackslash: '\\',
  textasciitilde: '~',
  textgreater: '>',
  textless: '<',
  textbar: '|',
  textquotedblleft: '“',
  textquotedblright: '”',
  textbullet: '•',
  aa: 'å',
  AA: 'Å',
  ss: 'ß',
}
const sz = (v: string) => {
  const m = /(?:width\s*=\s*)?((?:\d*\.)?\d+)?\\(?:columnwidth|textwidth|linewidth)/.exec(v)
  return m ? Math.min(1, Number(m[1] || 1)) : undefined
}
const txt = (text: string): Box => ({ tag: 'text', text })
const box = (tag: string, parts: Box[]): Box => ({ tag, parts })
// Work only inside parser-confirmed environments. Do not infer standalone
// placement from graphic width: a narrow graphic can still own the whole row.
export function arrangeFloats(source: string, items: Item[]) {
  let first = 0
  for (const caption of items.filter(it=>it.kind==='caption')) {
    if (!caption.range) continue
    const [start, end] = caption.range
    while (first < items.length && items[first].from < start) first++
    const media: Item[] = []
    for (let j = first; j < items.length && items[j].from < end; j++) {
      const t = items[j]
      if (t.kind === 'image' || t.kind === 'table' || t.box?.token?.kind === 'image' ||
          t.box?.tag === 'table' || t.box?.tag === 'subfig') media.push(t)
    }
    const node = media[0]
    if (!node) continue
    const prefix = source.slice(start, node.from).replace(/(?<!\\)%[^\n]*/g, '')
    if (/\\begin\s*\{(?:minipage|subfigure|subtable)\}/.test(prefix)) continue
    const directive = [...prefix.matchAll(/\\(?:begin\s*\{(center|flushleft|flushright)\}|(centering|raggedleft|raggedright)\b)/g)].at(-1)
    const align = directive?.[1] || directive?.[2]
    if (media.length === 1 && node.box?.tag !== 'subfig') {
      if (align) node.floatAlign = /^(center|centering)$/.test(align) ? 'center'
        : /^(flushright|raggedleft)$/.test(align) ? 'right' : 'left'
      continue
    }
    // A soft newline between minipages is not a paragraph break. Keep
    // individual widgets (and their local anchors) intact for editing.
    for (let j = 1; j < media.length; j++) {
      const a = media[j-1], b = media[j]
      if (a.box?.tag !== 'subfig' || b.box?.tag !== 'subfig') continue
      const gap = source.slice(a.to,b.from)
      if (!/^[ \t]*(?:\\hfill)?[ \t]*\r?\n[ \t]*$/.test(gap)) continue
      const at = items.indexOf(a, first)
      const next = items.indexOf(b, at+1)
      if (next === at+2 && items[at+1].kind === 'hidden') items[at+1].to = b.from
      else if (next === at+1) items.splice(next,0,{kind:'hidden',value:'',from:a.to,to:b.from})
    }
  }
}

const original = (token: Item): Box => ({ tag: 'token', token })
const unsafe =
  /\\(?:input|include|write|read|def|let|catcode|if\w*|csname|expandafter|begin|end|special|loop|newcommand)\b/
export function paperModel(
  list: Occurrence[],
  files: Record<string, string>,
  labels: Record<string, string>,
  refs: Record<string, string>,
  publishReferences?: (
    model: ReturnType<typeof referenceModel>,
    objects: ReturnType<typeof crossIndex>,
  ) => void,
) {
  labels = { ...labels }
  const macros = new Map<string, Macro>()
  const plotDefs: Record<string, string> = {}
  const model = referenceModel(list, files, refs)
  const objects = crossIndex(list, files, labels, refs['\0cross'])
  publishReferences?.(model, objects)
  const entryByKey = new Map(
    Object.values(files).some((s) => s.includes('\\bibitem'))
      ? model.entries().map((e) => [e.keys![0], e] as const)
      : [],
  )
  const titles: Box[] = []
  const toc: Box[] = []

  let declared = false,
    hasTitle = false,
    foot = 0
  const math: Record<string, string> = { ...previewMacros, '\\ensuremath': '#1' }
  let context = math
  let allowance = 1_000_000
  function collect(source: string) {
    const clean = source.replace(/(?<!\\)%[^\n]*/g, '')
    for (const m of clean.matchAll(/\\(?:(?:re)?newcommand|providecommand|DeclareRobustCommand|def)\b/g)) {
      const d = definition(clean, m.index)
      if (d) {
        const conditional =
          /^\s*\\ifmmode\b((?:(?!\\if|\\else|\\fi)[\s\S])*)\\else\b((?:(?!\\if|\\fi)[\s\S])*)\\fi\s*$/.exec(
            d.macro.body,
          )
        if (conditional) {
          math[d.name] = conditional[1]
          d.macro.body = conditional[2]
          d.macro.optional = undefined
          macros.set(d.name, d.macro)
          continue
        }
      }
      if (d && d.macro.count <= 5 && d.macro.body.length < 4096 && !unsafe.test(d.macro.body)) {
        macros.set(d.name, d.macro)
        plotDefs[d.name] = d.macro.body
        if (!d.macro.optional) math[d.name] = d.macro.body
      }
    }
  }
  const root = files[list[0].file]
  const pre = root.slice(0, root.indexOf('\\begin{document}') < 0 ? 0 : root.indexOf('\\begin{document}'))
  for (const child of list.slice(1)) {
    if (child.parent === list[0].id && child.from !== undefined && child.from < pre.length)
      collect(files[child.file])
  }
  collect(pre)
  function formula(input: Item): Box {
    const it = { ...input }
    let value = it.value.replace(/\\protect\s*%(?:[^\n]*)\n/g, '')
    // Preserve notes outside KaTeX. Their argument is text and may contain inline math.
    const notes: Box[] = []
    const note = /\\footnote\s*\{/.exec(value)
    if (note) {
      const g = group(value, note.index + note[0].length - 1)
      if (g) {
        notes.push({ tag: 'footnote', text: String(++foot), parts: inline(g.value, 1) })
        value = value.slice(0, note.index) + value.slice(g.end)
      }
    }
    const mixed =
      /^([^]*?)\\left\(\s*(\\begin\{tikzcd\}[^]*?\\end\{tikzcd\})\s*\\right\)([.,;:]?)(\s*\\tag\{[^{}]+\})?\s*$/.exec(
        value,
      )
    if (mixed) {
      const token = { ...it, value: mixed[2] + mixed[3] + (mixed[4] ?? '') }
      return box('equation', [
        original({ ...it, kind: 'inline', value: mixed[1] }),
        txt('('),
        original(token),
        txt(')'),
      ])
    }
    const defs = it.macros!
    if (/\\(?:big)?cupdot(?![a-zA-Z])/.test(value)) {
      value = value.replace(/\\(big)?cupdot(?![a-zA-Z])/g, (raw, big) =>
        defs[raw]?.includes('charfusion')
          ? big
            ? '\\mathop{\\dot{\\bigcup}}'
            : '\\mathbin{\\dot{\\cup}}'
          : raw,
      )
      it.detail = '近似显示 · 叠加运算符'
    }
    if (
      defs['\\cat']?.includes('\\StrLen') &&
      defs['\\cat'].includes('\\mathscr{#1}') &&
      defs['\\cat'].includes('\\mathrm{#1}')
    )
      value = value.replace(
        /\\cat\{([A-Za-z]+)\}/g,
        (_, name) => (name.length === 1 ? '\\mathscr' : '\\mathrm') + '{' + name + '}',
      )
    if (defs['\\mathqed']?.includes('\\vrule')) value = value.replace(/\\mathqed\b/g, '\\blacksquare')
    value = value
      .replace(/\\eqnum\{\s*\}/g, '')
      .replace(/\\tnote\{(\d+)\}/g, '[$1]')
      .replace(/\\vrule\s+width\s*([\d.]+pt)\s+height\s*([\d.]+pt)\s+depth\s*0pt/g, '\\rule{$1}{$2}')
    it.value = value
    if (value.includes('\\')) finishMath(it, labels, [])
    return notes.length ? box('equation', [original(it), ...notes]) : original(it)
  }
  function inline(s: string, depth = 0): Box[] {
    if (depth > 14 || allowance < 0) return [txt(s)]
    const out: Box[] = []
    let pos = 0
    const re =
      /\\[a-zA-Z@]+\*?|\\.|(?<!\\)\$|~|\{(?=\\(?:bf|it|em|tt|rm|color|sffamily|itshape|bfseries|Large|large|sc)\b)/g
    for (let m; (m = re.exec(s));) {
      const a = command(s, m.index, m[0], depth)
      if (!a) continue
      if (m.index > pos) out.push(txt(s.slice(pos, m.index)))
      out.push(a.node)
      pos = re.lastIndex = a.end
    }
    if (pos < s.length) out.push(txt(s.slice(pos)))
    return out
  }
  function table(body: string, depth: number, spec: string, ruled: boolean): Box | undefined {
    if (/\\begin\{(?:tabular|tabularx|longtable|array|aligned)/.test(body)) return
    const specCols = columns(spec)
    const cleaned = body
      .replace(/\\(?:endhead|endfirsthead|endfoot|endlastfoot|addlinespace)\b(?:\[[^\]]*\])?/g, '')
      .replace(/\\tabularnewline\b/g, '\\\\')
      .replace(/(?<!\\)%[^\n]*/g, '')
    const rows = splitCells(cleaned)
    if (!rows.length || rows.length > 700) return
    const occupied: number[] = []
    const result: Box[] = []
    for (const [y, row] of rows.entries()) {
      const rules: [number, number, string][] = []
      row[0] = row[0]
        .replace(
          /\\(toprule|bottomrule|midrule|hline|cmidrule|cline)\b(?:\[[^\]]*\])?(?:\([^)]*\))?(?:\{(\d+)-(\d+)\})?/g,
          (_, k, a, b) => {
            rules.push([
              a ? +a - 1 : 0,
              b ? +b : Infinity,
              /top|bottom/.test(k) ? 'solid 1.6px' : 'solid 1px',
            ])
            return ''
          },
        )
        .trim()
      if (row.length === 1 && !row[0] && rules.length) {
        if (result.length) result.at(-1)!.bottom = true
        continue
      }
      let col = 0
      const cells: Box[] = []
      for (let value of row) {
        value = value.trim()
        if (occupied[col] > y && !value) {
          col++
          continue
        }
        while (occupied[col] > y) col++
        let format = specCols[col]
        let span = 1,
          height = 1
        for (let k = 0; k < 2; k++) {
          const m = /^\\multi(column|row)\s*(?:\[[^\]]*\])?\{(\d+)\}/.exec(value)
          if (!m) break
          const style = group(value, m[0].length)
          const content = style && group(value, style.end)
          if (!content || Number(m[2]) > 100) break
          if (m[1] === 'column') {
            span = Number(m[2])
            format = columns(style!.value)[0] ?? format
          } else height = Number(m[2])
          value = content.value + value.slice(content.end)
        }
        const rule = rules.find(([a, b]) => a <= col && b > col)?.[2]
        cells.push({ ...box('td', inline(value, depth + 1)), ...format, rule, span, rows: height })
        for (let k = 0; k < span; k++) occupied[col++] = y + height
      }
      result.push(box('tr', cells))
    }
    return { ...box('table', result), ruled }
  }
  function command(s: string, i: number, raw: string, depth: number) {
    const name = raw.slice(1).replace(/\*$/, '')
    const j = i + raw.length
    const take = (node: Box, end = j) => ({ node, end })
    const hide = (end = j) => take(txt(''), end)
    if (raw === '~') return take(txt(' '))
    if (raw === '$' || raw === '\\(' || raw === '\\[') {
      const sep = raw === '$' ? (s[j] === '$' ? '$$' : '$') : raw === '\\(' ? '\\)' : '\\]'
      const from = i + sep.length
      let k = s.indexOf(sep, from)
      while (k > from && s[k - 1] === '\\' && sep === '$') k = s.indexOf(sep, k + 1)
      if (k < from || k - from > 16000) return
      return take(
        formula({
          kind: sep === '$' || sep === '\\)' ? 'inline' : 'block',
          from: i,
          to: k + sep.length,
          value: s.slice(from, k),
          raw: s.slice(i, k + sep.length),
          macros: context,
        }),
        k + sep.length,
      )
    }
    if (raw === '{') {
      const v = group(s, i)
      if (!v) return
      const m = /^\\(it|em|bf|tt|rm|bfseries|itshape|sffamily|color|Large|large|sc)\b\s*/.exec(v.value)
      if (!m) return
      const color = m[1] === 'color' ? group(v.value, m[0].length) : undefined
      return take(
        box(
          color
            ? 'color-' + color.value
            : m[1] === 'Large'
              ? 'title'
              : m[1] === 'sc'
                ? 'caps'
                : /^bf/.test(m[1])
                  ? 'b'
                  : /^(it|em)/.test(m[1])
                    ? 'i'
                    : m[1] === 'tt'
                      ? 'code'
                      : 'span',
          inline(v.value.slice(color?.end ?? m[0].length), depth + 1),
        ),
        v.end,
      )
    }
    if (name === '\\') return take(txt('\n'), group(s, j, '[', ']')?.end ?? j)
    if (name.length === 1 && '&%#$ _{}~'.includes(name)) return take(txt(name))
    if (name.length === 1 && ',;:!/'.includes(name)) return take(txt(name === '!' ? '' : ' '))
    if (Object.hasOwn(symbols, name) && !macros.has(raw)) return take(txt(symbols[name]))
    const accents: Record<string, string> = {
      "'": '\u0301',
      '"': '\u0308',
      '^': '\u0302',
      '~': '\u0303',
      c: '\u0327',
      v: '\u030c',
    }
    if (Object.hasOwn(accents, name)) {
      const value = /^\s*(?:\{([a-zA-Z])\}|([a-zA-Z]))/.exec(s.slice(j, j + 12))
      if (value) return take(txt(((value[1] || value[2]) + accents[name]).normalize()), j + value[0].length)
    }
    const opt = group(s, j, '[', ']')
    const opt2 = opt && group(s, opt.end, '[', ']')
    const start = opt2?.end ?? opt?.end ?? j
    const g = group(s, start)
    if (name === 'checkmark') return take(txt('✓'))
    if (name === 'ding' && g && ['51', '52', '55', '56'].includes(g.value))
      return take(txt(Number(g.value) < 55 ? '✓' : '✗'), g.end)
    if (name === 'sep') return take(txt(' · '))
    if (name === 'ead' && g) return take(box('email', inline(g.value, depth + 1)), g.end)
    if (g && /^(?:IEEEmembership|MakeLowercase|preprint|subjclass|pagerange|centerline)$/.test(name))
      return take(box('small', inline(g.value, depth + 1)), g.end)
    if (name === 'today')
      return take(
        txt(new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })),
      )
    if (g && /^(?:cellcolor|rowcolor|captionsetup)$/.test(name)) return hide(g.end)
    if (name === 'raisebox' && g) {
      const h = group(s, g.end, '[', ']'),
        d = h && group(s, h.end, '[', ']')
      const body = group(s, d?.end ?? h?.end ?? g.end)
      if (body) return take(box('span', inline(body.value, depth + 1)), body.end)
    }
    if (name === 'begin' || name === 'end') {
      if (!g) return
      const e = g.value
      if (name === 'end') {
        if (envs.has(e) || Object.hasOwn(headings, e)) return hide(g.end)
        return
      }
      // Fallback only for closed display environments missed by the grammar.
      if (/^(?:equation|align|gather|multline|eqnarray)\*?$/.test(e)) {
        const close = '\\end{' + e + '}'
        const k = s.indexOf(close, g.end)
        if (k < 0 || k - g.end > 32000) return
        const body = s
          .slice(g.end, k)
          .replace(/\^\^(?=[a-zA-Z])/g, '\\text{\\textasciicircum\\textasciicircum}')
          .replace(/(?<!\\)%[^\n]*/g, '')
          .replace(/\\label\s*\{(?:[^{}]|\{[^{}]*\})*\}|\\allowdisplaybreaks\b(?:\[\d\])?/g, '')
          .replace(/\\(eqref|ref|cite)\{([^{}]+)\}/g, (_, cmd, key) => {
            const v =
              cmd === 'cite'
                ? (model.citation('cite', key).text ?? key)
                : Object.hasOwn(labels, key)
                  ? labels[key]
                  : '?'
            return (
              '\\text{' +
              (cmd === 'eqref' ? '(' : '') +
              v.replace(/([_%&#$])/g, '\\$1') +
              (cmd === 'eqref' ? ')' : '') +
              '}'
            )
          })
        if (/\\(?:input|include|begin\s*\{(?:document|equation|align\*?\}))/.test(body)) return
        const env =
          e.startsWith('align') || e.startsWith('eqnarray') || /^\s*&&/.test(body)
            ? 'align*'
            : e.startsWith('gather')
              ? 'gather*'
              : ''
        const value = env ? '\\begin{' + env + '}' + body + '\\end{' + env + '}' : body
        return take(
          formula({
            kind: 'block',
            from: i,
            to: k + close.length,
            raw: s.slice(i, k + close.length),
            value,
            macros: context,
            detail: '近似显示 · 恢复公式',
          }),
          k + close.length,
        )
      }
      const option = group(s, g.end, '[', ']')
      let end = option?.end ?? g.end
      if (
        /^(?:tabular\*?|tabularx|longtable|deluxetable\*?|tikzpicture|comment|verbatim|lstlisting|minted)$/.test(
          e,
        )
      ) {
        const close = '\\end{' + e + '}',
          k = s.indexOf(close, end)
        if (k < 0) return
        const until = k + close.length
        if (e === 'comment') return hide(until)
        if (e === 'tikzpicture')
          return take({ tag: 'tikz', text: s.slice(end, k), macros: { ...context, ...plotDefs } }, until)
        if (/^(verbatim|lstlisting|minted)$/.test(e))
          return take({ tag: 'pre', text: s.slice(end, k) }, until)
        if (e === 'tabular*' || e === 'tabularx') end = group(s, end)?.end ?? end
        const spec = group(s, end)
        if (!spec || spec.end > k) return
        const body = s.slice(spec.end, k)
        if (body.includes('\\begin{' + e + '}')) return
        const t = table(
          body,
          depth,
          spec.value,
          /\\begin\{ruledtabular\}\s*$/.test(s.slice(Math.max(0, i - 256), i)),
        )
        if (t) return take(t, until)
        return
      }
      if (/^(subfigure|subtable|minipage)$/.test(e)) {
        const width = group(s, end)
        const close = '\\end{' + e + '}',
          stop = s.indexOf(close, end)
        if (width && stop > width.end && stop - end < 16000) {
          const body = s.slice(width.end, stop)
          // A minipage can own a full, independently numbered caption. Keep its
          // original source items and all their anchors in that case.
          if (
            /\\(?:includegraphics|plotone)\b/.test(body) &&
            !(e === 'minipage' && /\\caption(?:of)?\b/.test(body)) &&
            !body.includes('\\begin{' + e + '}')
          ) {
            const key = /\\label\s*\{([^{}]+)\}/.exec(body)?.[1]
            const letter = key && labels[key]?.match(/[a-z]$/)?.[0]
            const parts = inline(
              body.trim().replace(/^\s*\\centering\b\s*/, '')
                .replace(/\{\\(?:small|footnotesize|scriptsize)\s+([^{}]*)\}/g, '$1')
                .replace(/\\caption\s*\{/, letter ? '\\caption{(' + letter + ') ' : '\\caption{'),
              depth + 1,
            )
            return take({ ...box('subfig', parts), width: sz(width.value) }, stop + close.length)
          }
        }
      }
      if (['minipage', 'subfigure', 'subtable', 'thebibliography', 'adjustbox', 'adjustwidth'].includes(e))
        end = group(s, end)?.end ?? end
      if (e === 'adjustwidth') end = group(s, end)?.end ?? end
      if (e === 'thebibliography') {
        const start = s.indexOf('\\bibitem', end)
        const prefix = s.slice(end, start)
        if (
          start > end &&
          /^(\s|%[^\n]*\n)*\\makeatletter/.test(prefix) &&
          prefix.includes('\\providecommand') &&
          !prefix.includes('\\end{thebibliography}')
        )
          end = start
      }
      if (Object.hasOwn(headings, e))
        return take({ tag: 'subhead', text: headings[e] + (option ? ' · ' + option.value : '') }, end)
      if (envs.has(e)) return hide(end)
      return
    }
    if (name === 'noindent' && g) return take(box('span', inline(g.value, depth + 1)), g.end)
    if (name === 'ensuremath' && g)
      return take(
        original({ kind: 'inline', from: i, to: g.end, value: g.value, raw: g.value, macros: context }),
        g.end,
      )
    if (name === 'vskip' || name === 'hskip') {
      const dim = /^\s*[+-]?[\d.]+(?:cm|mm|em|pt|in|ex)/.exec(s.slice(j, j + 32))
      if (dim) return hide(j + dim[0].length)
    }
    if (name === 'item') return take({ tag: 'step', text: opt?.value || '• ' }, start)
    if (name === 'label' && g) return hide(g.end)
    if (/^(BibitemOpen|bibitemStop|stoptoc|makeatother)$/.test(name)) return hide()
    if (name === 'BibitemShut' && g) return take(txt(g.value === 'NoStop' ? '.' : ''), g.end)
    if (g && /^(?:bibinfo|bibfield|href@noop|Eprint)$/.test(name)) {
      const v = group(s, g.end)
      if (v) return take(box('span', inline(v.value, depth + 1)), v.end)
    }
    if (g && /^(?:bibnamefont|bibfnamefont|citenamefont|natexlab)$/.test(name))
      return take(box('span', inline(g.value, depth + 1)), g.end)
    if (name === 'bibitem' && g) {
      const entry = entryByKey.get(g.value.trim())
      const next = /\\(?:bibitem\b|end\s*\{thebibliography\})/g
      next.lastIndex = g.end
      const stop = next.exec(s)
      if (entry && stop) return take(entry, stop.index)
    }
    if (
      name === 'bibliography' ||
      name === 'printbibliography' ||
      (name === 'input' && g?.value.endsWith('.bbl'))
    )
      return take(
        box('bibliography', model.entries(opt?.value)),
        name === 'printbibliography' ? start : (g?.end ?? start),
      )
    if (name === 'tableofcontents') return take(box('contents', toc))
    if (name === 'maketitle') {
      declared = true
      return take(box('front', titles))
    }
    if (layout.has(name)) return hide(start)
    if (
      /^(?:hypersetup|selectlanguage|vspace|hspace|thispagestyle|bibliographystyle|pagestyle|setcounter|addtocounter|addtolength|setlength|markboth|markright|cline|color|fontsize|graphicspath|rule|hyphenation|index)$/.test(
        name,
      ) &&
      g
    ) {
      const two = /^(setcounter|addtocounter|setlength|addtolength|markboth|fontsize|rule)$/.test(name)
      return hide(two ? (group(s, g.end)?.end ?? g.end) : g.end)
    }
    if ((name === 'includegraphics' || name === 'plotone' || name === 'pgfimage') && g)
      return take(
        {
          ...original({
            kind: 'image',
            value: g.value.trim(),
            graphic: graphicOptions(opt?.value ?? ''),
            from: i,
            to: g.end,
          }),
          width: sz(opt?.value ?? ''),
        },
        g.end,
      )
    if (
      g &&
      /^(subfigure|subfloat|resizebox|scalebox|rotatebox|href|textcolor|colorbox|foreignlanguage|parbox|texorpdfstring)$/.test(
        name,
      )
    ) {
      const next = group(s, g.end),
        data = name === 'resizebox' && next ? group(s, next.end) : next
      if (name === 'subfigure' || name === 'subfloat')
        return take(
          {
            ...box('subfig', [
              ...inline(g.value, depth + 1),
              box('caption', inline(opt?.value ?? '', depth + 1)),
            ]),
            width: sz(g.value),
          },
          g.end,
        )
      if (!data) return
      return take(
        box(
          name === 'resizebox'
            ? 'resize'
            : name === 'textcolor'
              ? 'color-' + g.value
              : name === 'href'
                ? 'url'
                : 'span',
          inline(name === 'texorpdfstring' ? g.value : data.value, depth + 1),
        ),
        data.end,
      )
    }
    if (g && /^(?:[cC]ref(?:range)?|ref|eqref|autoref|pageref|nameref|subref|vref)$/.test(name)) {
      const end = name.endsWith('range') ? group(s, g.end) : undefined
      return take(objects.reference(name, g.value, end?.value), end?.end ?? g.end)
    }
    if (g && /^(?:[cC]ite[a-zA-Z]*|(?:paren|text|auto|foot|super|no)cite)s?$/.test(name)) {
      const node = model.citation(
        raw.slice(1).replace(/cites$/, 'cite'),
        g.value,
        opt2 ? opt?.value : '',
        opt2?.value ?? opt?.value,
      )
      if (/cites$/.test(name)) {
        const parts = [node]
        let end = g.end
        for (;;) {
          const note = group(s, end, '[', ']'),
            post = note && group(s, note.end, '[', ']')
          const more = group(s, post?.end ?? note?.end ?? end)
          if (!more) break
          parts.push(
            txt('; '),
            model.citation(
              name.slice(0, -1),
              more.value,
              post ? note?.value : '',
              post?.value ?? note?.value,
            ),
          )
          end = more.end
        }
        return take(box('span', parts), end)
      }
      return take(node, g.end)
    }
    if (g && Object.hasOwn(styles, name)) {
      const tag = styles[name]
      if (tag === 'footnote') {
        const n = String(++foot)
        for (const match of g.value.matchAll(/\\label\{([^{}]+)\}/g)) labels[match[1]] = n
        return take({ ...box(tag, inline(g.value, depth + 1)), text: n }, g.end)
      }
      return take(box(tag, inline(g.value, depth + 1)), g.end)
    }
    if (
      /^(?:STATE|State|Statex|Require|Ensure|REQUIRE|ENSURE|Return|RETURN|ELSE|Else|END\w+|End\w+|Kw\w+|For|FOR|IF|If|While|WHILE|Repeat|UNTIL|Procedure|Function|SetKw|Input|Output)$/.test(
        name,
      )
    ) {
      return take({ tag: 'step', text: /^state$/i.test(name) ? '' : name + ' ' })
    }
    if (/^(?:newcommand|renewcommand|providecommand|DeclareRobustCommand|def)$/.test(name)) {
      const d = definition(s, i)
      if (d && d.macro.count <= 5 && !unsafe.test(d.macro.body)) {
        macros.set(d.name, d.macro)
        plotDefs[d.name] = d.macro.body
        return hide(d.end)
      }
    }
    const macro = macros.get(raw)
    if (macro && depth < 10 && allowance > 0) {
      const args: string[] = []
      let at = j
      if (macro.optional !== undefined) {
        args.push(opt?.value ?? macro.optional)
        at = opt?.end ?? at
      }
      while (args.length < macro.count) {
        const v = group(s, at)
        if (!v) return
        args.push(v.value)
        at = v.end
      }
      if (args.some((v, k) => v && !macro.body.includes('#' + (k + 1)))) return
      if (
        macro.body.includes(raw) ||
        macro.body.length + args.join('').length > 24000 ||
        (macro.body.match(/#[1-9]/g)?.length ?? 0) > 16
      )
        return
      allowance -= macro.body.length + args.join('').length + 1
      const value = macro.body.replace(/#([1-9])/g, (m, n) => args[Number(n) - 1] ?? m)
      return take(box('span', inline(value, depth + 1)), at)
    }
  }

  const frontNames =
    /^\\(?:title|author|affiliation|affil|institute|address|email|date|collaboration|correspondingauthor|IEEEauthorblockN|IEEEauthorblockA)\b/
  const clean = pre.replace(/(?<!\\)%[^\n]*/g, '')
  let last = 0
  for (const m of clean.matchAll(
    /\\(?:title|author|affiliation|affil|institute|address|email|date|collaboration|correspondingauthor)\b/g,
  )) {
    if (m.index < last) continue
    const a = command(clean, m.index, m[0], 0)
    if (a) {
      titles.push(a.node)
      last = a.end
    }
  }
  const result = list.map((o) => {
    const s = files[o.file]
    const items: Item[] = []
    const known = new Map(o.items.map((it) => [it.from, it]))

    const start = o.parent
      ? 0
      : /\\begin\s*\{document\}/.exec(s.replace(/(?<!\\)%[^\n]*/g, (t) => ' '.repeat(t.length)))
    const meta =
      o.items.find((it) => it.kind === 'meta') ??
      (start ? { kind: 'meta' as const, value: '', from: 0, to: start.index + start[0].length } : undefined)
    const formulae = o.items.filter((t) => t.macros)
    let idx = 0
    context = formulae[0]?.macros ?? math
    if (meta) items.push({ ...meta })
    const add = (from: number, to: number, node: Box, block = false) => {
      if (node.tag === 'token' && node.token && !node.width) {
        items.push({ ...node.token, from, to })
        return
      }
      const hidden = node.tag === 'text' && !node.text
      items.push({
        kind: hidden ? 'hidden' : 'rich',
        from,
        to,
        value: '',
        box: hidden ? undefined : node,
        block,
      })
    }
    const re =
      /\\[a-zA-Z@]+\*?|\\.|(?<!\\)\$|~|\{(?=\\(?:bf|it|em|tt|rm|color|sffamily|itshape|bfseries|Large|large|sc)\b)|%/g
    re.lastIndex = meta?.to ?? 0

    for (let m; (m = re.exec(s));) {
      const i = m.index,
        raw = m[0],
        it = known.get(i)

      while (idx + 1 < formulae.length && formulae[idx + 1].from <= i) idx++
      context = formulae[idx]?.macros ?? math
      if (raw === '\\end' && s.startsWith('\\end{document}', i) && !o.parent) {
        add(i, s.length, txt(''))
        break
      }
      if (raw === '%' && !it) {
        const nl = s.indexOf('\n', i)
        re.lastIndex = nl < 0 ? s.length : nl
        add(i, re.lastIndex, txt(''))
        continue
      }
      if (
        it &&
        it.kind !== 'title' &&
        it.kind !== 'table' &&
        it.kind !== 'meta' &&
        !(
          raw === '\\begin' &&
          it.kind === 'hidden' &&
          /^\\begin\{(?:proof|itemize|enumerate)\}/.test(s.slice(i, i + 24))
        )
      ) {
        if (it.macros) {
          add(i, it.to, formula(it), it.kind === 'block')
        } else if (it.kind === 'heading') {
          const parts = inline(it.value)
          toc.push(box('tocline', parts))
          add(i, it.to, box(raw.startsWith('\\sub') ? 'minor' : 'heading', parts), true)
        } else if (it.kind === 'citation') {
          const c = command(s, i, raw, 0)
          if (c && c.end >= it.to) {
            add(i, c.end, c.node)
            re.lastIndex = c.end
            continue
          }
          items.push(it)
        } else if (it.kind === 'image') {
          const options = /\[([^\]]*)\]/.exec(s.slice(i, it.to))?.[1] ?? ''
          const width = sz(options)
          it.graphic = graphicOptions(options)
          add(i, it.to, { ...original(it), width }, !width || width > 0.9)
        } else if (it.kind === 'ref') {
          const key = it.key ?? it.value.slice(3)
          const ref = objects.reference(raw.slice(1), key)
          const d = objects.destinations.get(key)
          if (d) items.push({ ...it, value: ref.text!, target: { id: d.id, at: d.at } })
          else add(i, it.to, ref)
        } else items.push(it)
        re.lastIndex = it.to
        continue
      }
      // A prose colour wrapper can contain multiple displays. Preserve each
      // display's original range, labels and row numbers instead of flattening it.
      if (raw === '\\textcolor') {
        const name = group(s, re.lastIndex)
        const body = name && group(s, name.end)
        if (
          body &&
          /\\begin\s*\{(?:equation|align|gather|multline|subequations|eqnarray|alignat)\*?\}/.test(body.value)
        ) {
          re.lastIndex = body.end - body.value.length - 1
          add(i, re.lastIndex, txt(''))
          add(body.end - 1, body.end, txt(''))
          continue
        }
      }
      if (raw === '\\ContinuedFloat') {
        add(i, re.lastIndex, txt(''))
        continue
      }
      const a = command(s, i, raw, 0)
      if (!a) continue
      if (a.end <= i || a.end > s.length) continue
      if (frontNames.test(raw)) {
        hasTitle = true

        add(i, a.end, a.node, true)
      } else if (raw === '\\maketitle') {
        add(i, a.end, hasTitle && !titles.length ? txt('') : a.node, true)
      } else
        add(
          i,
          a.end,
          a.node,
          [
            'title',
            'table',
            'subhead',
            'bibliography',
            'entry',
            'contents',
            'pre',
            'tikz',
            'abstract',
            'heading',
          ].includes(a.node.tag),
        )
      re.lastIndex = a.end
    }
    // Some syntax nodes start at a closing brace or plain text rather than a command.
    let end = 0
    const covered = items.concat(o.items)
    const merged: Item[] = []
    for (const item of covered.sort((a, b) => a.from - b.from)) {
      if (item.from < end || item.to <= item.from || item.to > s.length) continue
      if (item.kind === 'hidden' && item.from > 0 && s[item.from - 1] === '\n' && s[item.to] === '\n') {
        merged.push({ ...item, to: item.to + 1 })
        end = item.to + 1
      } else {
        merged.push(item)
        end = item.to
      }
    }
    // Omit whitespace occupied solely by comments/layout declarations.
    for (let k = merged.length - 1; k >= 0; k--) {
      const a = merged[k],
        b = merged[k + 1]
      if (a.kind !== 'hidden') continue
      if (b?.kind === 'hidden' && /^\s*$/.test(s.slice(a.to, b.from))) {
        merged[k] = { ...a, to: b.to }
        merged.splice(k + 1, 1)
      }
    }
    if (!o.parent && titles.length && !declared && meta) {
      const head = merged.find((it) => it.kind === 'meta')
      if (head) {
        head.kind = 'rich'
        head.box = box('front', titles)
        head.block = true
      }
    }
    arrangeFloats(s, merged)
    const anchors = objects.locations.get(o.id)
    let index = 0
    for (const [at, keys] of [...(anchors ?? [])].sort((a, b) => a[0] - b[0])) {
      while (index < merged.length && merged[index].to <= at) index++
      const it = merged[index]
      if (it && it.from <= at) {
        it.anchors = [...(it.anchors ?? []), ...keys]
        if (it.kind === 'block' && it.anchors.length > 1)
          it.rowNumbers = it.anchors.map((k) => objects.destinations.get(k)?.number ?? '')
      }
    }
    for (const it of merged)
      if (it.anchors || it.kind === 'ref' || it.box?.keys || it.box?.parts)
        it.origin = { id: o.id, at: it.from }
    return { ...o, items: merged }
  })
  return result
}

/** One read-only viewport for all included chapters, with root-to-preview scroll anchors. */
export function joinPaper(list: Occurrence[], files: Record<string, string>) {
  const byId = new Map(list.map((o) => [o.id, o]))
  const items: Item[] = [],
    anchors: { from: number; to: number; delta: number; start: number }[] = []
  let doc = ''
  function append(o: Occurrence, depth: number) {
    if (depth > 40 || doc.length > 16000000) throw Error('preview expansion limit')
    const text = files[o.file]
    let pos = 0
    for (const item of o.items) {
      const child = item.kind === 'child' ? byId.get(item.value) : undefined
      // Avoid a single multi-screen block. CodeMirror remeasures that block
      // whenever it enters the viewport, which makes the scroll position jump.
      const entries = item.box?.tag === 'bibliography' ? item.box.parts : undefined
      if (entries && entries.length > 6) {
        doc += text.slice(pos, item.from) + '\n'
        const start = doc.length - 1
        const from = doc.length
        doc += 'References\n'
        items.push({
          kind: 'rich',
          from,
          to: from + 10,
          value: '',
          block: true,
          box: { tag: 'subhead', text: 'References' },
        })
        for (const entry of entries) {
          const from = doc.length
          doc += (entry.text ?? '') + '\n'
          if (entry.keys)
            items.push({ kind: 'rich', from, to: doc.length - 1, value: '', block: true, box: entry })
        }
        pos = item.to
        if (!depth) anchors.push({ from: item.from, to: pos, delta: doc.length - pos, start })
        continue
      }
      if (!child) {
        const shift = doc.length - pos
        const joined = { ...item, from: item.from + shift, to: item.to + shift }
        if (item.box?.tag === 'citation') joined.citationOrigin = { id: o.id, at: item.from }
        items.push(joined)
        continue
      }
      doc += text.slice(pos, item.from) + '\n'
      const start = doc.length - 1
      append(child, depth + 1)
      doc += '\n'
      pos = item.to
      if (!depth) anchors.push({ from: item.from, to: pos, delta: doc.length - pos, start })
    }
    doc += text.slice(pos)
  }
  append(list[0], 0)
  return { doc, items, anchors }
}
