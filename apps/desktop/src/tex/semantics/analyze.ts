import type { Tree } from 'web-tree-sitter'
import { finishMath, previewMacros, roman } from './previewMath.ts'

export type Item = {
  box?: import('./paper.ts').Box
  block?: boolean
  floatAlign?: 'left' | 'center' | 'right'
  from: number
  to: number
  kind:
    | 'rich'
    | 'inline'
    | 'block'
    | 'heading'
    | 'ref'
    | 'hidden'
    | 'meta'
    | 'child'
    | 'image'
    | 'table'
    | 'caption'
    | 'citation'
    | 'emph'
    | 'bold'
    | 'title'
  detail?: string
  raw?: string
  graphic?: import('./layout.ts').Graphic
  anchors?: string[]
  rowNumbers?: string[]
  number?: string
  scope?: 'figure' | 'table' | 'equation' | 'section'
  range?: [number, number]
  origin?: { id: string; at: number }
  citationOrigin?: { id: string; at: number }
  target?: { id: string; at: number }
  value: string
  key?: string
  macros?: Record<string, string>
}
export type Finding = {
  kind: 'reference'|'citation'|'duplicate'|'include'|'cycle'|'image'|'heading'|'delimiter'|'brace'|'syntax'|'preview'|'compile'
  level: 'error'|'warning'|'layout'|'internal'
  file: string; at?: number; line?: number; key: string; id?: string
}
export type Report = { items: Item[]; labels: Record<string, string>; issues: string[] }
const names = [
  'inline_formula',
  'displayed_equation',
  'math_environment',
  'label_definition',
  'label_reference',
  'section',
  'chapter',
  'class_include',
  'package_include',
  'subsection',
  'subsubsection',
  'block_comment',
  'line_comment',
  'new_command_definition',
  'old_command_definition',
  'environment_definition',
  'paired_delimiter_definition',
  'theorem_definition',
  'enum_item',
  'hyperlink',
  'latex_include',
  'counter_within_declaration',
  'counter_definition',
  'counter_addition',
  'counter_increment',
  'counter_without_declaration',
  'generic_command',
  'generic_environment',
  'caption',
  'graphics_include',
  'citation',
  'title_declaration',
  'ERROR',
]

// Verify braces only when the grammar actually encountered an error.
// Literal environments, comments, escaped braces and \verb do not group text.
function unmatchedBraces(source:string){
  const opens:number[]=[], extra:number[]=[]
  const scan=/\\begin\{(verbatim\*?|Verbatim|lstlisting|minted|comment)\}[\s\S]*?\\end\{\1\}|\\verb\*?([^\sA-Za-z]).*?\2|\\.|%[^\n]*|[{}]/g
  for(const m of source.matchAll(scan)){
    if(m[0]==='{')opens.push(m.index)
    else if(m[0]==='}'&&!opens.length)extra.push(m.index)
    else if(m[0]==='}')opens.pop()
  }
  return extra.concat(opens)
}

// Only top-level row separators advance an AMS alignment counter.
function rows(body: string) {
  const result: string[] = []
  let depth = 0,
    start = 0
  for (const m of body.matchAll(/\\(?:begin|end)\{[^}]+\}|\\[\s\S]|[{}]/g)) {
    const token = m[0]
    if (token === '{' || token.startsWith('\\begin')) depth++
    if (token === '}' || token.startsWith('\\end')) depth--
    if (!depth && token === '\\\\') {
      result.push(body.slice(start, m.index))
      start = m.index + 2
    }
  }
  if (body.slice(start).trim()) result.push(body.slice(start))
  return result
}

// Recover nested section arguments when the grammar closes a group too early.
function groupEnd(source: string, start: number) {
  if (source[start] !== '{') return null
  let depth = 1
  for (let i = start + 1; i < Math.min(start + 8192, source.length); i++) {
    if (source[i] === '\\') {
      i++
      continue
    }
    if (source[i] === '%') {
      const nl = source.indexOf('\n', i)
      if (nl < 0) return null
      i = nl
      continue
    }
    if (source[i] === '{') depth++
    if (source[i] === '}' && !--depth) return i + 1
  }
  return null
}
export type Frame = { tree: Tree; source: string }
export type Include = (parent: string, command: string) => string | undefined
export type Occurrence = {
  id: string
  file: string
  parent?: string
  from?: number
  to?: number
  items: Item[]
}
export function analyze(tree: Tree, source: string): Report {
  const { items, issues, labels } = analyzeProject(
    'root',
    new Map([['root', { tree, source }]]),
    () => undefined,
  )
  return { items, issues, labels }
}
export function analyzeProject(
  entry: string,
  files: ReadonlyMap<string, Frame>,
  resolve: Include,
  refs: Record<string, string> = {},
) {
  let figure = 0,
    table = 0,
    title = '',
    numberWithin = false,
    figureWithin = false,
    tableWithin = false,
    appendix = false
  const findings: Finding[] = []
  const literals=new Map<string,{file:string;id:string;at:number}>()
  const repeated=new Map<string,Finding[]>()
  const issues: string[] = [],
    labels: Record<string, string> = Object.create(null)
  const sections = [0, 0, 0],
    occurrences: Occurrence[] = []
  const targets = new Map<string, { id: string; at: number }>()
  let macros: Record<string, string> = { ...previewMacros, '\\ensuremath': '#1' }
  let chapter = '',
    chaptered = false,
    chapterIndex = 0,
    mainMatter = true,
    algorithm = 0
  const chapterPrefix = () => (chaptered && chapter ? chapter + '.' : '')
  const preamble = files
    .get(entry)!
    .source.split('\\begin{document}', 1)[0]
    .replace(/(?<!\\)%[^\n]*/g, '')
  const type = /\\documentclass\s*(?:\[[^\]]*\]\s*)?\{([^}]+)\}/.exec(preamble)?.[1] ?? ''
  const captionPackage = /\\usepackage\s*(?:\[[^\]]*\]\s*)?\{[^}]*\b(?:sub)?caption\b/.test(preamble)
  const separator = /\blabelsep\s*=\s*(period|colon|space|none|quad)\b/.exec(preamble)?.[1]
  if (/\\usepackage\s*(?:\[[^\]]*\]\s*)?\{[^}]*\bjheppub\b/.test(preamble)) numberWithin = true
  const aps = /^revtex4/.test(type),
    ieee = /^(?:IEEEtran|ieeeconf)$/i.test(type)
  const chinese = /^ctex/.test(type)
  const formats = new Map<string, string>()
  function printed(key: string, n: number, base: string) {
    const format = formats.get(key)
    if (!format) return base
    const values: Record<string, number> = {
      figure,
      table,
      equation,
      section: sections[0],
      subsection: sections[1],
      chapter: chapterIndex,
      [key]: n,
    }
    const v = format
      .replace(/\\thesubsection\b/g, () => section)
      .replace(/\\the(section|chapter)\b/g, (_, x) => (x === 'section' ? section.split(/[. ]/)[0] : chapter))
      .replace(
        /\\(arabic|Roman|roman|alph|Alph)\{(figure|table|equation|chapter|section|subsection)\}/g,
        (_, fmt, x) => {
          const a = values[x]
          if (fmt === 'Roman' || fmt === 'roman') return fmt === 'Roman' ? roman(a).toUpperCase() : roman(a)
          if (/alph/i.test(fmt) && a >= 1 && a <= 26)
            return String.fromCharCode((fmt === 'alph' ? 96 : 64) + a)
          return String(a)
        },
      )
    return /^[\w.(): -]{1,64}$/.test(v) ? v : base
  }
  const astro = /^(?:aastex|mnras)/.test(type)
  const captionStyles = new Map<string, { name?: string; sep?: string }>()
  function caption(fig: boolean, n: string) {
    const style = captionStyles.get(fig ? 'figure' : 'table')
    if (chinese && !style) return (fig ? '图 ' : '表 ') + n + '　'
    const prefix = style?.name
      ? style.name + ' '
      : aps || ieee
        ? fig
          ? ieee
            ? 'Fig. '
            : 'FIG. '
          : 'TABLE '
        : fig
          ? 'Figure '
          : 'Table '
    // Some classes supply their own caption styles even with subcaption.
    const override =
      captionPackage &&
      type !== 'mnras' &&
      (!ieee || /\\usepackage\s*(?:\[[^\]]*\]\s*)?\{[^}]*\bcaption\b/.test(preamble))
    const delimiter = style?.sep ?? separator
    if (delimiter || override || type === 'revtex4') {
      const sep = delimiter
        ? ({ period: '. ', colon: ': ', space: ' ', none: '', quad: '　' } as Record<string, string>)[
            delimiter
          ]
        : type === 'scrartcl'
          ? '.: '
          : ': '
      return prefix + n + sep
    }
    if (aps || ieee) return (fig ? (ieee ? 'Fig. ' : 'FIG. ') : 'TABLE ') + n + (ieee && !fig ? '　' : '. ')
    return (fig ? 'Figure ' : 'Table ') + n + (/^(?:aastex|mnras|wlscirep|amsart)/.test(type) ? '. ' : ': ')
  }
  function floatNumber(fig: boolean, continued = false) {
    const prefix =
      appendix && astro
        ? section.split('.')[0] || 'A'
        : (fig ? figureWithin : tableWithin)
          ? (section
              .split('.')
              .slice(0, chaptered ? 2 : 1)
              .join('.') || '0') + '.'
          : chapterPrefix()
    const n = continued && (fig ? figure : table) ? (fig ? figure : table) : fig ? ++figure : ++table
    return printed(
      fig ? 'figure' : 'table',
      n,
      prefix + (!fig && (aps || ieee) ? roman(n).toUpperCase() : String(n)),
    )
  }
  let sub: { id: string; until: number; prefix: string; n: number } | undefined
  function nextEquation() {
    if (sub) return sub.prefix + String.fromCharCode(97 + sub.n++)
    const prefix =
      aps && appendix
        ? section.split(' ')[0] || 'A'
        : numberWithin
          ? (section
              .split('.')
              .slice(0, chapter ? 2 : 1)
              .join('.') || '0') + '.'
          : chapterPrefix()
    equation++
    return printed('equation', equation, prefix + equation)
  }
  type Counter = { n: number; within: boolean }
  const theorems = new Map<string, { caption: string; counter: Counter }>()
  let defaults: Record<string, string> = {}
  function applyDefaults(math: string) {
    // Fold a literal formatting choice only. Never evaluate user TeX or expand
    // arbitrary expressions, nested arguments, or more than one level here.
    if (math.length <= 65536)
      math = math.replace(/\\[A-Za-z]+\s*\{[A-Za-z0-9]{1,80}\}/g, (token) => {
        const name = /^\\[A-Za-z]+/.exec(token)![0]
        const body = macros[name]
        if (!body || body.length > 512 || !body.includes('\\StrLen')) return token
        const rule =
          /^\s*\\StrLen\s*\{#1\}\s*\[(\\[a-zA-Z]+)\]\s*\\ifnum\s*\1\s*=\s*(\d{1,2})\s*(\\math(?:rm|it|bf|scr|cal|sf|bb|tt))\{#1\}\s*\\else\s*(\\math(?:rm|it|bf|scr|cal|sf|bb|tt))\{#1\}\s*\\fi\s*$/.exec(
            body,
          )
        if (!rule) return token
        const arg = token.slice(token.indexOf('{') + 1, -1)
        return (arg.length === Number(rule[2]) ? rule[3] : rule[4]) + '{' + arg + '}'
      })
    if (!Object.keys(defaults).length) return math
    return math.replace(/\\[A-Za-z]+\s*(?:\[[^[\]\n]*\])?/g, (token, index) => {
      const cmd = /^\\[A-Za-z]+/.exec(token)![0]
      if (!Object.hasOwn(defaults, cmd) || math[index + token.length] === '[') return token
      const arg = token.includes('[') ? token.slice(token.indexOf('[') + 1, -1) : defaults[cmd]
      return cmd + '{' + arg + '}'
    })
  }
  let footnote = 0,
    equation = 0,
    section = '',
    remaining = 4_000_000
  function visit(current: Occurrence, stack: string[]) {
    const { file, items } = current
    const { tree, source } = files.get(file)!
    remaining -= source.length
    occurrences.push(current)
    if(tree.rootNode.hasError) {
      for(const pos of unmatchedBraces(source)) {
        findings.push({kind:'brace',level:'warning',file,id:current.id,at:pos,key:source[pos]})
      }
    }
    let skip = 0
    const lists = new Map<number, number>()
    const floats = new Map<number, string>()
    const subfigures = new Map<number, { from: number; to: number; key: string; index: number }[]>()
    const alphabetic = new Set<number>()
    const initialSub = sub
    const scopes: { end: number; macros: typeof macros; defaults: typeof defaults }[] = []
    function unwind(offset: number) {
      while (scopes.length && scopes.at(-1)!.end <= offset) {
        const s = scopes.pop()!
        macros = s.macros
        defaults = s.defaults
      }
    }
    const instances = new Map<string, number>()
    let at = 0
    function flag(message:string, kind:Finding['kind']='preview', key='', offset=at) {
      issues.push(message)
      findings.push({kind, key:key||message.replace(file+' ', '').replace(/ @\d+$/, ''), file, id:current.id, at:offset,
        level:kind==='syntax'||kind==='preview'?'internal':'warning'})
    }
    const define = (name: string, value: string) => {
      name = name.trim().replace(/\s+/g, ' ')
      targets.set(name, { id: current.id, at })
      if (Object.hasOwn(labels, name)) {
        flag('重复标签 ' + name, 'duplicate', name)
        labels[name] = ''
      } else labels[name] = value
    }
    function includeAt(from: number, to: number, raw: string) {
      const target = resolve(file, raw)
      if (!target || !files.has(target)) {
        flag(file + ' 未载入 ' + raw, 'include', raw, from)
        return
      }
      if (
        stack.includes(target) ||
        stack.length >= 24 ||
        occurrences.length >= 256 ||
        files.get(target)!.source.length > remaining
      ) {
        flag(file + ' 引入循环或超出限制 ' + raw, 'cycle', raw, from)
        return
      }
      instances.set(target, (instances.get(target) ?? 0) + 1)
      visit(
        {
          file: target,
          parent: current.id,
          id: current.id + '/' + encodeURIComponent(target) + '#' + instances.get(target),
          from,
          to,
          items: [],
        },
        [...stack, target],
      )
      return
    }
    let definitionEnd=0
    for (const node of tree.rootNode.descendantsOfType(names)) {
      const from = node.startIndex,
        to = node.endIndex
      // Heading and equation visitors may consume the label before its node.
      // Keep exact token locations independent of the counter's owner.
      if(node.type==='new_command_definition'||node.type==='old_command_definition'||node.type==='environment_definition')
        definitionEnd=Math.max(definitionEnd,to)
      if(node.type==='label_definition'&&from>=definitionEnd){
        const key=/^\\label\s*\{([^{}\\#%]+)\}$/.exec(source.slice(from,to))?.[1].trim()
        if(key){
          const first=literals.get(key)
          const loc={file,id:current.id,at:from}
          if(!first)literals.set(key,loc)
          else {
            const rows:Finding[]=repeated.get(key)??[{...first,kind:'duplicate',level:'warning',key}]
            rows.push({...loc,kind:'duplicate',level:'warning',key})
            repeated.set(key,rows)
          }
        }
      }
      if (from < skip || from === to) continue
      if (sub?.id === current.id && sub.until <= from) sub = undefined
      unwind(from)
      if (
        node.type === 'new_command_definition' ||
        node.type === 'old_command_definition' ||
        node.type === 'latex_include'
      ) {
        let p = node.parent
        while (p && p.type !== 'curly_group' && p.type !== 'generic_environment') p = p.parent
        if (
          p &&
          p.childForFieldName('begin')?.text !== '\\begin{document}' &&
          p.endIndex !== scopes.at(-1)?.end
        )
          scopes.push({ end: p.endIndex, macros, defaults })
      }
      at = from
      const raw = source.slice(from, to)
      const push = (kind: Item['kind'], value: string, end = to) => {
        const item: Item = { from, to: end, kind, value }
        if (kind === 'inline' || kind === 'block') item.raw = raw
        items.push(item)
        skip = end
        return item
      }
      if (
        node.type === 'generic_command' ||
        node.type === 'new_command_definition' ||
        node.type.startsWith('counter_')
      ) {
        const def =
          /^\\renewcommand\*?\s*\{?\\the(figure|equation|table|subsection)\}?\s*\{((?:[^{}]|\{[^{}]*\})+)\}$/.exec(
            raw,
          )
        if (def) formats.set(def[1], def[2].trim())
        const change =
          /^\\(setcounter|addtocounter|stepcounter|refstepcounter)\s*\{(equation|figure|table|section|chapter)\}(?:\s*\{(-?\d{1,6})\})?$/.exec(
            raw,
          )
        if (change) {
          // Tree-sitter can expose the body of a low-level TeX macro as
          // ordinary groups (notably macros with @). Defining it never
          // executes counter changes in its replacement text.
          let deferred = false
          for (let parent = node.parent; parent; parent = parent.parent) {
            if (parent.type !== 'curly_group') continue
            const head = source.slice(Math.max(0, parent.startIndex - 128), parent.startIndex)
            if (/\\(?:[gex]?def)\s*\\[a-zA-Z@]+(?:\s*#\d)*\s*$/.test(head)) {
              deferred = true
              break
            }
          }
          if (deferred) continue
          const [, op, k, arg] = change,
            next = (v: number) => (op === 'setcounter' ? 0 : v) + Number(arg ?? 1)
          if (k === 'figure') figure = next(figure)
          if (k === 'table') table = next(table)
          if (k === 'equation') equation = next(equation)
          if (k === 'section') sections[0] = next(sections[0])
          if (k === 'chapter') chapterIndex = next(chapterIndex)
          if (op === 'refstepcounter') {
            const label = /^\s*\\label\s*\{([^{}]+)\}/.exec(source.slice(to, to + 512))
            if (label) {
              const value = (
                { figure, table, equation, section: sections[0], chapter: chapterIndex } as Record<
                  string,
                  number
                >
              )[k]
              define(label[1], printed(k, value, String(value)))
              push('hidden', '', to + label[0].length)
              continue
            }
          }
          push('hidden', '')
          continue
        }
        const reset = /^\\counterwithout\{(figure|equation|table)\}\{section\}$/.exec(raw)
        if (reset) {
          if (reset[1] === 'figure') figureWithin = false
          if (reset[1] === 'table') tableWithin = false
          if (reset[1] === 'equation') numberWithin = false
          push('hidden', '')
          continue
        }
      }
      switch (node.type) {
        case 'ERROR':
          flag(file + ' 语法待修正 @' + from, 'syntax')
          // Recovery nodes may wrap entire sections. Preserve valid descendants.
          break
        case 'block_comment':
        case 'line_comment':
          push('hidden', '')
          break
        case 'latex_include':
          includeAt(from, to, raw)
          break
        case 'class_include':
          if (/\{mnras\}$/.test(raw)) macros = { ...macros, '\\rmn': '{\\mathrm{#1}}' }
          chaptered = /\{(?:book|report|memoir|scrbook|scrreprt)\}/.test(raw)
          break
        case 'package_include': {
          const packages =
            node
              .childForFieldName('paths')
              ?.text.slice(1, -1)
              .split(',')
              .map((s) => s.trim()) ?? []
          if (packages.includes('commath') || packages.includes('physics')) {
            macros = { ...macros, '\\norm': '\\left\\lVert #1\\right\\rVert' }
          }
          if (packages.includes('physics')) {
            macros = {
              ...macros,
              '\\dd': '\\mathop{}\\!\\mathrm{d}',
              '\\derivative': '\\frac{\\mathrm{d}#1}{\\mathrm{d}#2}',
              '\\dv': '\\derivative{#1}{#2}',
            }
          }
          break
        }
        case 'theorem_definition': {
          const m =
            /^\\newtheorem\s*\{([\w-]+)\}\s*(?:\[([\w-]+)\])?\s*\{([^{}]+)\}\s*(?:\[(section)\])?$/.exec(raw)
          if (m) {
            const counter = m[2] ? theorems.get(m[2])?.counter : { n: 0, within: !!m[4] }
            if (counter) theorems.set(m[1], { caption: m[3], counter })
            else flag(file + ' 定理计数器未解析 ' + m[2])
          } else flag(file + ' 定理定义保留源码 @' + from)
          skip = to
          break
        }
        case 'hyperlink': {
          const label = node.childForFieldName('label')?.text.slice(1, -1)
          if (label && !/[\\{}$]/.test(label))
            push('emph', label).detail = node.childForFieldName('uri')?.text.slice(1, -1)
          break
        }
        case 'enum_item': {
          const parent = node.parent
          if (!parent || !lists.has(parent.startIndex)) break
          const n = lists.get(parent.startIndex)!
          if (n >= 0) lists.set(parent.startIndex, n + 1)
          if (/^\\item\b(?!\s*\[)/.test(raw)) {
            const label = n < 0 ? null : /^\\item\s*\\label\s*\{([^{}]+)\}/.exec(raw)
            const upper = alphabetic.has(parent.startIndex)
            const style = macros['\\theenumi'] ?? '\\arabic{enumi}'
            const number =
              style === '\\roman{enumi}'
                ? roman(n + 1)
                : style === '\\alph{enumi}' && n < 26
                  ? String.fromCharCode(97 + n)
                  : String(n + 1)
            let ancestor = parent.parent
            while (ancestor && ancestor.type !== 'enum_item') ancestor = ancestor.parent
            const simple = !ancestor && /^\\(?:roman|alph|arabic)\{enumi\}$/.test(style)
            if (upper && n >= 0 && n < 26) {
              const ref = '(' + String.fromCharCode(65 + n) + ')'
              if (label && !ancestor) define(label[1], ref)
              push('bold', ref + ' ', from + (label?.[0].length ?? 5))
              break
            }
            if (label && simple) define(label[1], number)
            if (simple) push('bold', n < 0 ? '• ' : number + '. ', from + (label?.[0].length ?? 5))
          }
          break
        }
        case 'environment_definition': {
          const wrap =
            /^\\newenvironment\s*\{([A-Za-z]+)\}\s*\{\s*\\begin\{([A-Za-z_]+)\}(?:\\(?:normalfont|rmfamily|itshape))*\s*\}\s*\{\s*(?:\\bend|\\hfill\{\\LARGE\$\\lrcorner\$\})?\s*\\end\{\2\}\s*\}$/.exec(
              raw,
            )
          const inner = wrap && theorems.get(wrap[2])
          if (wrap && inner) theorems.set(wrap[1], inner)
          if (!node.hasError) skip = to
          break
        }
        case 'paired_delimiter_definition': {
          // The grammar can consume the next command as another delimiter argument.
          const next = /\\newcommand\s*\{(\\[A-Za-z]+)\}$/.exec(raw)
          if (next && !Object.hasOwn(macros, next[1])) {
            const end = groupEnd(source, to)
            if (
              end &&
              /^\\(?:mathbf|mathcal|mathbb|mathrm)\{[a-zA-Z]\}$/.test(source.slice(to + 1, end - 1))
            ) {
              macros = { ...macros, [next[1]]: source.slice(to + 1, end - 1) }
              skip = end
            }
          }
          break
        }
        case 'old_command_definition': {
          const m = /^\\def\s*(\\[a-zA-Z]+)\s*(?:#1(?:#2(?:#3)?)?)?\s*\{/.exec(source.slice(from, from + 256))
          if (!m) {
            flag(file + ' 未展开定义 @' + from)
            const prefix = /^\\def\s*\\[a-zA-Z@]+(?:\s*#[1-9])+(?:\s*\\[A-Za-z@]+)?\s*\{/.exec(
              source.slice(from, from + 256),
            )
            if (prefix) skip = groupEnd(source, from + prefix[0].length - 1) ?? to
            break
          }
          const start = from + m[0].length - 1,
            end = groupEnd(source, start)
          if (!end) break
          const body = source.slice(start + 1, end - 1)
          if (
            /@|\\(?:Greekmath|mathchar|def\b|gdef\b|input\b|write\b|catcode\b|protect\b|expandafter\b|if[a-zA-Z]*)/.test(
              body,
            )
          ) {
            flag(file + ' 宏定义未采用 ' + m[1])
          } else {
            macros = { ...macros, [m[1]]: body }
            if (Object.hasOwn(defaults, m[1])) {
              defaults = { ...defaults }
              delete defaults[m[1]]
            }
          }
          skip = end
          break
        }
        case 'new_command_definition': {
          const optional = node.childForFieldName('default')
          const match =
            /^\\(newcommand|renewcommand|providecommand|DeclareMathOperator)(\*?)\s*(?:\{\s*(\\[A-Za-z]+)\s*\}|(\\[A-Za-z]+))\s*(?:\[[1-9]\])?\s*\{([\s\S]*)\}$/.exec(
              optional ? raw.slice(0, optional.startIndex - from) + raw.slice(optional.endIndex - from) : raw,
            )
          if (match && !/\\(?:def|gdef|input|write|catcode)\b/.test(match[5])) {
            const key = match[3] || match[4]
            const body =
              match[1] === 'DeclareMathOperator'
                ? '\\operatorname' + match[2] + '{' + match[5] + '}'
                : match[5].replace(
                    /^\s*\\ifmmode\b((?:(?!\\if|\\else|\\fi)[\s\S])*)\\else\b(?:(?!\\if|\\fi)[\s\S])*\\fi\s*$/,
                    '$1',
                  )
            if (match[1] !== 'providecommand' || !Object.hasOwn(macros, key)) {
              macros = { ...macros, [key]: body }
              if (optional) defaults = { ...defaults, [key]: source.slice(optional.startIndex+1,optional.endIndex-1) }
              else if (Object.hasOwn(defaults, key)) {
                defaults = { ...defaults }
                delete defaults[key]
              }
            }
          } else flag('未展开宏 @' + from)
          skip = to
          break
        }
        case 'title_declaration':
          { const t = node.childForFieldName('text')
            title = t ? source.slice(t.startIndex + 1, t.endIndex - 1) : '' }
          skip = to
          break
        case 'counter_within_declaration':
        case 'generic_command': {
          if (raw.startsWith('\\captionsetup')) {
            const setup = /^\\captionsetup\s*(?:\[(figure|table)\])?\s*\{((?:[^{}]|\{[^{}]*\})*)\}/.exec(
              source.slice(from, from + 1024),
            )
            if (setup) {
              const name = /(?:^|,)\s*name\s*=\s*\{?([\p{L} .-]{1,32})\}?(?=\s*(?:,|$))/u
                .exec(setup[2])?.[1]
                ?.trim()
              const sep = /\blabelsep\s*=\s*(period|colon|space|none|quad)\b/.exec(setup[2])?.[1]
              for (const k of setup[1] ? [setup[1]] : ['figure', 'table']) {
                const previous = captionStyles.get(k)
                captionStyles.set(k, { name: name ?? previous?.name, sep: sep ?? previous?.sep })
              }
              push('hidden', '', from + setup[0].length)
              break
            }
          }
          const within = /^\\(?:counterwithin|numberwithin)\{(figure|table)\}\{section\}$/.exec(raw)
          if (within) {
            if (within[1] === 'figure') figureWithin = true
            else tableWithin = true
            break
          }
          const outside = /^\\captionof\{(table|figure)\}\{/.exec(raw)
          const capEnd = outside && groupEnd(source, from + outside[0].length - 1)
          if (outside && capEnd) {
            const fig = outside[1] === 'figure',
              number = floatNumber(fig)
            floats.set(from, number)
            const start = from + outside[0].length
            const label = /^\s*\\label\{([^{}]+)\}/.exec(source.slice(start, capEnd))
            if (label) define(label[1], number)
            Object.assign(push('caption', caption(fig, number), start + (label?.[0].length ?? 0)), {
              number,
              scope: fig ? 'figure' : 'table',
            })
            items.push({ kind: 'hidden', value: '', from: capEnd - 1, to: capEnd })
            break
          }
          if (/^\\footnote\{/.test(raw) && groupEnd(source, from + 9) === to) {
            let parent = node.parent
            while (
              parent &&
              !/^\\begin\{(?:minipage|table|figure)\*?\}/.test(
                source.slice(parent.startIndex, parent.startIndex + 32),
              )
            )
              parent = parent.parent
            if (!parent) {
              const n = String(++footnote)
              floats.set(from, n)
              push('bold', '〔' + n + ' ', from + 10)
              items.push({ kind: 'bold', value: '〕', from: to - 1, to })
              break
            }
          }
          if (raw === '\\maketitle' && title) push('title', title)
          if (/^\\(?:numberwithin|counterwithin)\{equation\}\{section\}$/.test(raw)) {
            numberWithin = true
            equation = 0
          }
          if (raw === '\\frontmatter' || raw === '\\backmatter') mainMatter = false
          if (raw === '\\mainmatter') mainMatter = true
          const command = /^\\[A-Za-z]+/.exec(raw)?.[0]
          if (command && macros[command] === '\\begin{equation}') {
            const ending = Object.keys(macros).find((k) => macros[k] === '\\end{equation}')
            if (ending) {
              const stop = source.indexOf(ending, from + command.length)
              const body = source.slice(from + command.length, stop)
              if (
                stop >= to &&
                !/[a-zA-Z]/.test(source[stop + ending.length] ?? '') &&
                !/\\(?:begin|end)\{(?:document|equation)\}/.test(body) &&
                !body.includes(command + '\n')
              ) {
                const num = nextEquation()
                for (const m of body.matchAll(/\\label\s*\{([^{}]+)\}/g)) define(m[1], num)
                const widget = push(
                  'block',
                  applyDefaults(body.replace(/\\label\s*\{[^{}]+\}/g, '') + '\\tag{' + num + '}'),
                  stop + ending.length,
                )
                widget.raw = source.slice(from, widget.to)
                widget.macros = macros
                break
              }
            }
          }
          if (/^\\appendix(?:\s*\{\s*\})?$/.test(raw)) {
            if (astro) figure = table = 0
            chapterIndex = 0
            if (aps) equation = 0
            appendix = true
            section = ''
            sections.fill(0)
          }
          const emphasis = /^\\(textbf|textit|emph)\{([^{}\\$\n]+)\}$/.exec(raw)
          if (emphasis) push(emphasis[1] === 'textbf' ? 'bold' : 'emph', emphasis[2])
          break
        }
        case 'graphics_include': {
          const img = node.childForFieldName('path')?.text.slice(1, -1).trim()
          const full = /^\\includegraphics\*?\s*(?:\[[^\]]*\]\s*)?\{([^{}]+)\}/.exec(
            source.slice(from, from + 4096),
          )
          if (full) push('image', full[1].trim(), from + full[0].length)
          else if (img) push('image', img)
          break
        }
        case 'caption': {
          let container = node.parent
          while (
            container &&
            !(
              container.type === 'generic_environment' &&
              /^\\begin\s*\{(?:figure|table|algorithm)\*?\}/.test(
                container.childForFieldName('begin')?.text ?? '',
              )
            )
          ) {
            if (
              container.type === 'generic_environment' &&
              /^\\begin\{sub(?:figure|table)\}/.test(container.text)
            )
              break
            container = container.parent
          }
          const env = container?.childForFieldName('begin')?.text
          const cap = node.childForFieldName('long')
          if (!container || !cap || !env || !/^\\begin\s*\{(figure|table|algorithm)\*?\}/.test(env)) break
          const fig = env.includes('figure'),
            alg = env.includes('algorithm')
          const continued = /\\ContinuedFloat\b(?!\*)/.test(
            source.slice(container.startIndex, from).replace(/(?<!\\)%[^\n]*/g, ''),
          )
          const number = alg ? String(++algorithm) : floatNumber(fig, continued)
          if (fig) {
            for (const part of subfigures.get(container.startIndex) ?? []) {
              if (part.index < 0 || part.index >= 26) continue
              const saved = at
              at = part.from
              define(part.key, number + String.fromCharCode(97 + part.index))
              at = saved
              items.push({
                kind: 'bold',
                value: '(' + String.fromCharCode(97 + part.index) + ')',
                from: part.from,
                to: part.to,
              })
            }
            subfigures.delete(container.startIndex)
          }
          floats.set(container.startIndex, number)
          const heading = push(
            'caption',
            alg ? 'Algorithm ' + number + ' ' : caption(fig, number),
            cap.startIndex + 1,
          )
          if (!alg)
            Object.assign(heading, {
              number,
              scope: fig ? 'figure' : 'table',
              range: [container.startIndex, container.endIndex],
            })
          items.push({
            kind: 'hidden',
            from: cap.endIndex - 1,
            to,
            value: '',
          })
          break
        }
        case 'generic_environment': {
          const env = node.childForFieldName('begin')?.text
          const begin = node.childForFieldName('begin'),
            end = node.childForFieldName('end')
          const name = begin?.childForFieldName('name')?.text.slice(1, -1)
          if (name && begin && end && end.text === '\\end{' + name + '}') {
            if (name === 'subequations' && !sub) {
              const prefix = nextEquation()
              sub = { id: current.id, until: end.startIndex, prefix, n: 0 }
              const label = /^\s*\\label\{([^{}]+)\}/.exec(
                source.slice(begin.endIndex, begin.endIndex + 1024),
              )
              if (label) define(label[1], prefix)
              push('hidden', '', begin.endIndex + (label?.[0].length ?? 0))
              items.push({ kind: 'hidden', from: end.startIndex, to: end.endIndex, value: '' })
              break
            }
            if (/^deluxetable\*?$/.test(name)) {
              const explicit = /\\tablenum\{([A-Za-z0-9.]+)\}/.exec(raw)?.[1]
              if (explicit) floats.set(from, explicit)
            }
            if (
              name === 'enumerate' &&
              /^\\begin\{enumerate\}\[label=\{\(\\Alph\*\)\}(?:,\s*(?:itemsep|topsep)=[\d.]+pt)*\]/.test(raw)
            ) {
              lists.set(from, 0)
              alphabetic.add(from)
              const offset = raw.indexOf(']') + 1
              push('hidden', '', from + offset)
              items.push({ kind: 'hidden', value: '', from: end.startIndex, to: end.endIndex })
              break
            }
            const theorem = theorems.get(name)
            if (
              theorem ||
              name === 'proof' ||
              ((name === 'enumerate' || name === 'itemize') && !begin.childForFieldName('options'))
            ) {
              const options = begin.childForFieldName('options')
              let caption = ''
              let after = begin.endIndex
              if (theorem) {
                const c = theorem.counter
                const number = (c.within ? (section.split('.')[0] || '0') + '.' : '') + String(++c.n)
                caption = theorem.caption + ' ' + number
                floats.set(from, number)
                const label = /^\s*\\label\{([^{}]+)\}/.exec(source.slice(after, after + 1024))
                // Later labels can refer to this theorem after its opening sentence.
                if (label) {
                  define(label[1], number)
                  const until = after + label[0].length
                  if (options) items.push({ kind: 'hidden', from: after, to: until, value: '' })
                  else after = until
                }
              } else if (name === 'proof') caption = options ? '' : 'Proof'
              else lists.set(from, name === 'itemize' ? -1 : 0)
              if (options) {
                push('bold', caption ? caption + ' (' : '', options.startIndex + 1)
                items.push({
                  kind: 'bold',
                  from: options.endIndex - 1,
                  to: begin.endIndex,
                  value: caption ? '). ' : '. ',
                })
              } else push(caption ? 'bold' : 'hidden', caption ? caption + '. ' : '', after)
              items.push({ kind: 'hidden', from: end.startIndex, to: end.endIndex, value: '' })
              break
            }
          }
          if (env === '\\begin{tabular}') {
            const simple = /^\\begin\{tabular\}\s*\{([lcr| ]+)\}([\s\S]*?)\\end\{tabular\}$/.exec(raw)
            if (!simple || /\\(?:multirow|multicolumn|begin|cline)\b/.test(simple[2])) {
              flag(file + ' 表格结构保留源码 @' + from)
              break
            }
            const cells = rows(simple[2].replace(/\\(?:toprule|bottomrule|midrule|hline)\b/g, '')).map((r) =>
              r.split(/(?<!\\)&/).map((x) => x.trim().replace(/\\&/g, '&')),
            )
            if (cells.length && cells.every((r) => r.length === simple[1].replace(/[^lcr]/g, '').length))
              push('table', JSON.stringify(cells))
          }
          break
        }
        case 'citation': {
          const keys = node
            .childForFieldName('keys')
            ?.text.slice(1, -1)
            .split(',')
            .map((k) => k.trim())
          if (!keys?.length) break
          const prefix = source.slice(from, node.childForFieldName('keys')!.startIndex)
          const notes = /^\\[a-zA-Z]+\*?\s*(?:\[([^[\]]*)\]\s*)?(?:\[([^[\]]*)\]\s*)?$/.exec(prefix)
          if (!notes || node.childForFieldName('keys')!.endIndex !== to) {
            flag(file + ' 复杂引用保留原文 @' + from)
            skip = to
            break
          }
          const before = notes[2] !== undefined ? notes[1] : ''
          const after = notes[2] ?? notes[1]
          const item = push(
            'citation',
            '[' + (before ? before + ' ' : '') + keys.join(', ') + (after ? ', ' + after : '') + ']',
          )
          item.detail = keys
            .map((k) => {
              if (Object.hasOwn(refs, k)) return refs[k]
              flag(file + ' 文献待核实 ' + k, 'citation', k)
              return '未解析 ' + k
            })
            .join('\n')
          break
        }
        case 'chapter':
        case 'section':
        case 'subsection':
        case 'subsubsection': {
          const title = node.childForFieldName('text')
          if (!title) break
          const end = groupEnd(source, title.startIndex)
          if (!end) {
            flag(file + ' 标题未闭合 @' + from, 'heading')
            break
          }
          const previousSection = section
          const depth = ['section', 'subsection', 'subsubsection'].indexOf(node.type)
          if (/^\\\w+\*/.test(raw)) section = ''
          else if (depth < 0) {
            if (!chaptered || !mainMatter) {
              section = ''
              break
            }
            chapterIndex++
            footnote = 0
            chapter = appendix ? String.fromCharCode(64 + chapterIndex) : String(chapterIndex)
            section = chapter
            sections.fill(0)
            equation = figure = table = 0
          } else {
            sections[depth]++
            sections.fill(0, depth + 1)
            if (depth === 0 && (numberWithin || (aps && appendix))) equation = 0
            if (depth === 0 && appendix && type === 'mnras') figure = table = 0
            if (depth === 0 && figureWithin) figure = 0
            if (depth === 0 && tableWithin) table = 0
            if (depth === 0) for (const t of theorems.values()) if (t.counter.within) t.counter.n = 0
            section =
              chapterPrefix() +
              sections
                .slice(0, depth + 1)
                .map((v, i) => (appendix && !chaptered && !i ? String.fromCharCode(64 + v) : String(v)))
                .join('.')
            if (aps || ieee) {
              const parts = [
                appendix ? String.fromCharCode(64 + sections[0]) : roman(sections[0]).toUpperCase(),
                String.fromCharCode(64 + sections[1]),
                String(sections[2]),
              ]
              section = parts.slice(0, depth + 1).join(ieee ? '-' : ' ')
            }
          }
          if (depth === 1 && section && formats.has('subsection'))
            section = printed('subsection', sections[1], section)
          const heading = push(
            'heading',
            (section
              ? (aps || ieee
                  ? appendix && !depth
                    ? 'Appendix ' + section + ':'
                    : section.split(/[ -]/).at(-1) + '.'
                  : section) + '  '
              : '') +
              source.slice(title.startIndex + 1, end - 1).replace(/\\label\s*\{([^{}]+)\}/g, (raw, key) => {
                if (!section) return raw
                define(key, section)
                return ''
              }),
            end,
          )
          if (section) {
            heading.scope = 'section'
            heading.number = section
            const label = /^\s*\\label\s*\{([^{}]+)\}/.exec(source.slice(end, end + 1024))
            if (label) {
              define(label[1], section)
              skip = end + label[0].length
              items.push({ kind: 'hidden', from: end, to: skip, value: '', key: 'section' })
            }
          }
          // A starred heading does not change the current counter prefix.
          if (/^\\\w+\*/.test(raw)) section = previousSection
          break
        }
        case 'label_definition': {
          const key = /^\\label\s*\{([^}]+)\}/.exec(raw)?.[1]
          if (items.some((i) => i.kind === 'hidden' && i.from <= from && i.to >= to)) break
          if (key) {
            let parent = node.parent
            let owner = parent
            while (owner && owner.type !== 'generic_environment') owner = owner.parent
            if (
              owner &&
              /^\\begin\{algorithm\}/.test(owner.text) &&
              /^\\begin\{algorithm\}(?:\[[^\]]*\])?\s*\\DontPrintSemicolon\s*\\For\{[^{}]+\}\s*\{/.test(
                owner.text,
              )
            ) {
              const prefix = source.slice(owner.startIndex, from)
              if (
                !prefix.includes('\\caption') &&
                /^\s*\\;/.test(source.slice(to, to + 20)) &&
                !/\\(?:If|While|Else|Repeat|Kw\w+)\b/.test(prefix) &&
                (prefix.match(/\\For\b/g) ?? []).length === 1
              ) {
                const text = prefix.replace(/\$[^$]*\$/g, '')
                if (!text.includes('$') && !text.includes('%')) {
                  define(key, String(2 + (text.match(/\\;/g) ?? []).length))
                  push('hidden', '')
                  break
                }
              }
            }
            owner = parent
            while (
              owner &&
              !(owner.type === 'generic_environment' && /^\\begin\{figure\*?\}/.test(owner.text))
            )
              owner = owner.parent
            if (owner && !floats.has(owner.startIndex)) {
              const before = source.slice(owner.startIndex, from).replace(/(?<!\\)%[^\n]*/g, '')
              const parts = [...before.matchAll(/\\(?:begin\{subfigure\}|subfloat\b|subcaption\b)/g)]
              if (
                parts.length &&
                (/\\subfloat\s*\[\s*$/.test(before) ||
                  /\\(?:subcaption|caption)\{[^]*\}\s*$/.test(before.slice(parts.at(-1)!.index)))
              ) {
                const rows = subfigures.get(owner.startIndex) ?? []
                rows.push({ from, to, key, index: parts.length - 1 })
                subfigures.set(owner.startIndex, rows)
                break
              }
            }
            while (parent && !floats.has(parent.startIndex)) {
              if (
                parent.type === 'generic_environment' &&
                /^\\begin\{(?:subfigure|subtable|equation|enumerate|algorithmic)\}/.test(parent.text)
              )
                break
              if (parent.type === 'generic_command' && /^\\(?:footnote|subfloat)\b/.test(parent.text)) break
              parent = parent.parent
            }
            const value = parent && floats.get(parent.startIndex)
            if (value) {
              define(key, value)
              push('hidden', '')
              break
            }
          }
          const last = items.at(-1)
          if (
            key &&
            section &&
            ((last?.kind === 'heading' && last.number) ||
              (last?.kind === 'hidden' && last.key === 'section')) &&
            /^[~\s]*$/.test(source.slice(last.to, from))
          ) {
            define(key, section)
            push('hidden', '').key = 'section'
          }
          break
        }
        case 'label_reference': {
          const ref = /^\\(eqref|ref)\s*\{([^}]+)\}$/.exec(raw)
          if (ref) push('ref', ref[1]).key = ref[2].trim().replace(/\s+/g, ' ')
          break
        }
        case 'inline_formula':
        case 'displayed_equation': {
          const block = node.type === 'displayed_equation'
          const width = raw.startsWith('$') && !raw.startsWith('$$') ? 1 : 2
          if (node.hasError) {
            flag('数学定界符 @' + from, 'delimiter')
            break
          }
          if (width === 1 && /(?<!\\)\$/.test(raw.slice(1, -1))) {
            const pairs = [...raw.matchAll(/\$([^$\n]+)\$/g)]
            if (
              pairs.length > 1 &&
              pairs[0].index === 0 &&
              pairs.at(-1)!.index! + pairs.at(-1)![0].length === raw.length &&
              pairs.every((m) => !/[\\]$/.test(m[1]) && !/[{}%]/.test(m[1])) &&
              !/[\\{}%]/.test(raw.replace(/\$([^$\n]+)\$/g, ''))
            ) {
              for (const m of pairs)
                items.push({
                  from: from + m.index!,
                  to: from + m.index! + m[0].length,
                  kind: 'inline',
                  value: m[1],
                  raw: m[0],
                  macros,
                })
              skip = to
              break
            }
          }
          push(block ? 'block' : 'inline', applyDefaults(raw.slice(width, -width))).macros = macros
          break
        }
        case 'math_environment': {
          skip = to
          const env =
            /^\\begin\s*\{(equation|align|gather|multline|eqnarray|alignat)(\*?)\}([\s\S]*)\\end\s*\{\1\2\}$/.exec(
              raw,
            )
          const nested = node.descendantsOfType('latex_include')
          const mountInputs = () => {
            const savedMacros = macros,
              savedDefaults = defaults
            for (const child of nested) includeAt(child.startIndex, child.endIndex, child.text)
            macros = savedMacros
            defaults = savedDefaults
          }
          // The grammar sometimes splits valid underscore keys. Only recover
          // when every explicit error lies within a closed literal label.
          const labelsInMath = node.hasError ? [...raw.matchAll(/\\label\s*\{[^{}\\%\n]{0,512}\}/g)] : []
          const errors = node.hasError ? node.descendantsOfType('ERROR') : []
          const labelRecovery =
            errors.length > 0 &&
            errors.every((e) =>
              labelsInMath.some(
                (m) => e.startIndex >= from + m.index && e.endIndex <= from + m.index + m[0].length,
              ),
            )
          if (!env || (node.hasError && !labelRecovery)) {
            mountInputs()
            flag('保留数学源码 @' + from)
            break
          }
          const [, original, star, content] = env
          const name = original === 'eqnarray' ? 'align' : original
          const multi = name === 'align' || name === 'gather' || name === 'alignat'
          const body = content
            .replace(/(?<!\\)%[^\n]*/g, '')
            .replace(/\\(?:short)?intertext\s*\{([^{}]*)\}/g, '\\text{$1}\\notag\\\\')
          const parts = multi ? rows(body) : [body]
          const pending: string[] = []
          const display = parts.map((part) => {
            const expanded = part.replace(/\\[A-Za-z]+/g, (cmd) => {
              const alias = macros[cmd]
              return alias === '\\nonumber' || alias === '\\notag' ? alias : cmd
            })
            const clean =
              original === 'eqnarray' ? expanded.replace(/(?<!\\)&\s*([^&\n]*)\s*&/, '&$1') : expanded
            const counted = clean.replace(/\\[A-Za-z]+/g, (cmd) =>
              macros[cmd] === '\\addtocounter{equation}{1}\\tag{\\theequation}' ? '' : cmd,
            )
            const tag = /\\tag(\*?)\s*\{/.exec(clean)
            const start = tag ? tag.index + tag[0].length - 1 : -1
            const end = tag && groupEnd(clean, start)
            const manual = end ? clean.slice(start + 1, end - 1) : undefined
            const untagged = tag && end ? clean.slice(0, tag.index) + clean.slice(end) : counted
            const number =
              manual ??
              (counted !== clean
                ? nextEquation()
                : star || /\\(?:notag|nonumber)\b/.test(clean)
                  ? ''
                  : nextEquation())
            for (const match of clean.matchAll(/\\label\s*\{([^}]+)\}/g))
              if (number) define(match[1], number)
              else if (multi && !star) pending.push(match[1])
            if (number) for (const label of pending.splice(0)) define(label, number)
            return (
              untagged.replace(/\\label\s*\{[^{}]*\}|\\(?:nonumber|notag)\b/g, '') +
              (number ? '\\tag' + (tag?.[1] ?? '') + '{' + number + '}' : '')
            )
          })
          const tex =
            original === 'multline' && display[0].includes('\\\\')
              ? '\\begin{gathered}' +
                display[0].replace(/\\tag\*?\{[^{}]*\}$/, '') +
                '\\end{gathered}' +
                (display[0].match(/\\tag\*?\{[^{}]*\}$/)?.[0] ?? '')
              : multi
                ? '\\begin{' + name + '*}' + display.join('\\\\') + '\\end{' + name + '*}'
                : display[0]
          if (nested.length) {
            flag(file + ' 公式含子文件，保留公式源码 @' + from)
            mountInputs()
          } else {
            const block = push('block', applyDefaults(tex))
            block.macros = macros
            block.scope = 'equation'
          }
          break
        }
      }
    }

    sub = initialSub
    unwind(Infinity)
    items.sort((a, b) => a.from - b.from)
    const document = tree.rootNode
      .descendantsOfType('generic_environment')
      .find((n) => n.childForFieldName('begin')?.text === '\\begin{document}')
    if (document) {
      const begin = document.childForFieldName('begin')!,
        end = document.childForFieldName('end')
      const body = items.filter((x) => x.from >= begin.endIndex && (!end || x.to <= end.startIndex))
      body.unshift({ kind: 'meta', from: 0, to: begin.endIndex, value: '展开导言区' })
      if (end && !end.isMissing && end.endIndex > end.startIndex)
        body.push({ kind: 'hidden', from: end.startIndex, to: end.endIndex, value: '' })
      current.items = body
    }
  }
  visit({ file: entry, id: 'root', items: [] }, [entry])
  for (const occurrence of occurrences)
    for (const item of occurrence.items)
      if (item.macros) {
        const first = issues.length
        finishMath(item, labels, issues)
        for (let i=first;i<issues.length;i++) {
          const key=issues[i].replace(/^公式内引用待确认 /,'')
          findings.push({kind:'reference',level:'warning',file:occurrence.file,id:occurrence.id,at:item.from,key})
        }
      }
      else if (item.kind === 'ref' && item.key) {
        const n = labels[item.key]
        if (!n) {
          issues.push('引用待确认 ' + item.key)
          findings.push({kind:'reference',level:'warning',file:occurrence.file,id:occurrence.id,at:item.from,key:item.key})
        }
        else item.target = targets.get(item.key)
        item.value = n ? (item.value === 'eqref' ? '(' + n + ')' : n) : '?? ' + item.key
      }
  const diagnostics=findings.filter(d=> {
    if(d.kind==='duplicate' && repeated.has(d.key))return false
    if(d.kind==='reference' && literals.has(d.key)) {
      if(repeated.has(d.key))return false
      // A label outside a known counter is not proof of an undefined reference.
      d.level='internal'
      d.kind='preview'
      d.key='预览无法确定编号 · '+d.key
    }
    return true
  })
  for(const rows of repeated.values())diagnostics.push(...rows)
  return { items: occurrences[0].items, labels, issues, occurrences, findings:diagnostics }
}
