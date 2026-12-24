// Conservative tikz-cd subset. No options are evaluated or copied into markup.
type Point = { row: number; col: number }
export type Diagram = {
  cells: string[][]
  edges: { from: Point; to: Point; style: string; bend: number; label: string; below: boolean }[]
  tail: string
}
function rows(body: string) {
  const result = [['']]
  let level = 0
  for (let i = 0; i < body.length; i++) {
    const r = result.at(-1)!
    const c = body[i]
    if (c === '\\') {
      const next = body[++i]
      if (next === '\\' && !level) {
        result.push([''])
        continue
      }
      r[r.length - 1] += c + next
    } else if (c === '&' && !level) r.push('')
    else {
      if (c === '{') level++
      if (c === '}') level--
      if (level < 0) throw Error('diagram group')
      r[r.length - 1] += c
    }
  }
  if (level) throw Error('diagram group')
  if (result.at(-1)!.every((x) => !x.trim())) result.pop()
  return result
}
function argument(source: string, open: number) {
  let level = 1
  for (let i = open + 1; i < source.length; i++) {
    if (source[i] === '\\') {
      i++
      continue
    }
    if (source[i] === '{') level++
    if (source[i] === '}' && !--level) return { text: source.slice(open + 1, i), end: i + 1 }
  }
  throw Error('diagram argument')
}
export function diagrams(value: string, render: (tex: string) => string) {
  if (!value.includes('\\begin{tikzcd}')) return null
  if (value.length > 24000) throw Error('diagram size')
  const pieces = value
    .replace(/^\s*\\hspace\{[-.\d]+pt\}\s*/, '')
    .split(/(?<=\\end\{tikzcd\})(?:\s|\\ |\\qquad\b|\\quad\b)+(?=\\begin\{tikzcd\})/)
  if (pieces.length > 6) throw Error('diagram count')
  return pieces.map((part) => {
    const parsed = diagram(part, render)
    if (!parsed) throw Error('diagram context')
    return parsed
  })
}
export function diagram(value: string, render: (tex: string) => string): Diagram | null {
  if (!value.includes('\\begin{tikzcd}')) return null
  if (value.length > 24000) throw Error('diagram size')
  const m =
    /^\s*\\begin\{tikzcd\}(?:\[(?:(?:column|row) sep\s*=\s*[-.\w]+[,\s]*)+\])?([\s\S]*?)\\end\{tikzcd\}\s*([.,;:]?)\s*(?:\\tag\{([\w.:-]+)\})?\s*$/.exec(
      value,
    )
  if (!m || m[1].includes('\\begin{tikzcd}')) throw Error('unsupported diagram context')
  const grid = rows(m[1].replace(/(?<!\\)%[^\n]*/g, ''))
  if (!grid.length || grid.length > 16 || grid.some((r) => r.length > 16)) throw Error('diagram bounds')
  const edges: Diagram['edges'] = []
  const cells = grid.map((r, row) =>
    r.map((cell, col) => {
      let tex = '',
        cursor = 0
      const arrow = /\\(?:arrow|ar)\b\s*(?:\[([^\]]*)\])?\s*(?:\{([lrud]+)\})?/g
      for (let a = arrow.exec(cell); a; a = arrow.exec(cell)) {
        tex += cell.slice(cursor, a.index)
        cursor = arrow.lastIndex
        const opts = (a[1] ?? '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
        let dir = a[2],
          bend = 0,
          style = 'solid',
          label = '',
          below = false
        let from = { row, col },
          to: Point | undefined
        for (const opt of opts) {
          const pos = /^(from|to)=(\d+)-(\d+)$/.exec(opt)
          if (pos) {
            const point = { row: Number(pos[2]) - 1, col: Number(pos[3]) - 1 }
            if (pos[1] === 'from') from = point
            else to = point
          } else if (/^[lrud]+$/.test(opt)) dir = opt
          else if (/^".*"'?$/.test(opt)) {
            label = opt.slice(1, opt.lastIndexOf('"'))
            below = opt.endsWith("'")
          } else if (['phantom', 'dashed', 'hook', 'hookrightarrow', 'two heads', '|->'].includes(opt))
            style = opt
          else if (opt === 'swap') below = true
          else if (/^bend (left|right)=15$/.test(opt)) bend = opt.includes('left') ? -1 : 1
          else if (!['at start', 'pos=0.5'].includes(opt)) throw Error('diagram option')
        }
        if (!to) {
          if (!dir) throw Error('missing direction')
          to = { ...from }
          for (const step of dir) {
            to.row += step === 'd' ? 1 : step === 'u' ? -1 : 0
            to.col += step === 'r' ? 1 : step === 'l' ? -1 : 0
          }
        }
        if (!label && a[2]) {
          const gap = /^\s*/.exec(cell.slice(cursor))![0].length
          if (cell[cursor + gap] === '{') {
            const arg = argument(cell, cursor + gap)
            label = arg.text
            cursor = arrow.lastIndex = arg.end
          }
        }
        if (
          edges.length > 128 ||
          grid[from.row]?.[from.col] === undefined ||
          grid[to.row]?.[to.col] === undefined ||
          (from.row === to.row && from.col === to.col)
        )
          throw Error('diagram endpoint')
        if (opts.includes('at start')) style = 'corner'
        edges.push({ from, to, style, bend, label: label ? render(label) : '', below })
      }
      tex += cell.slice(cursor)
      return tex.trim() ? render(tex.trim()) : ''
    }),
  )
  return { cells, edges, tail: (m[2] ?? '') + (m[3] ? ' (' + m[3] + ')' : '') }
}
