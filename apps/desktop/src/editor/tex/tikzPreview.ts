import { numeric } from '../../tex/semantics/plot'
import { graphic, trackAsset } from './media'
import katex from 'katex'
import { group } from '../../tex/semantics/paper'
const ns = 'http://www.w3.org/2000/svg'
function element(tag: string, attrs: Record<string, string | number>) {
  const n = document.createElementNS(ns, tag)
  for (const [key, value] of Object.entries(attrs)) n.setAttribute(key, String(value))
  return n
}
function color(style: string) {
  const c = /(?:color\s*=\s*|^|,)\s*(redviolet|emerald|red|blue|green|purple|orange|gray|black)\b/i
    .exec(style)?.[1]
    .toLowerCase()
  return c === 'black' || !c
    ? 'currentColor'
    : c === 'redviolet'
      ? '#be579e'
      : c === 'emerald'
        ? '#29966c'
        : c === 'blue'
          ? '#508cd9'
          : c
}
type Point = [number, number]
function point(str: string): Point | undefined {
  const n = str.split(',').map((v) => Number(v.trim().replace(/cm$/, '')))
  if (n.length === 2 && n.every((x) => Number.isFinite(x) && Math.abs(x) < 1e6)) return [n[0], n[1]]
}
export function drawTikz(body: string, macros: Record<string, string> = {}) {
  const host = document.createElement('div')
  const source = document.createElement('details')
  source.className = 'paper-unsupported'
  const summary = document.createElement('summary')
  summary.textContent = 'TikZ · 查看绘图源码'
  const code = document.createElement('pre')
  code.textContent = body
  source.append(summary, code)
  host.append(source)
  const s = body.replace(/(?<!\\)%[^\n]*/g, '').trim()
  const svg = element('svg', { class: 'paper-drawing', role: 'img', 'aria-label': 'TikZ 近似预览' })
  function finish() {
    if (!svg.childElementCount) return
    summary.textContent = '近似绘图 · TikZ'
    host.prepend(svg)
  }
  // Data only. Never run TeX, evaluate user expressions or resolve arbitrary files.
  if (s.includes('\\begin{axis}')) {
    const axis = /\\begin\{axis\}\s*\[/.exec(s)
    if (!axis) return host
    const options = group(s, axis.index + axis[0].length - 1, '[', ']')
    if (!options) return host
    const plots = Array.from(
      s.matchAll(
        /\\addplot\s*\+?\s*(?:\[([^\]]*)\])?\s*(?:table\s*(?:\[([^\]]*)\])?\s*\{([^{}]+)\}|(?:plot\s*)?coordinates\s*\{([^{}]+)\}|\{((?:[^{}]|\{[^{}]*\})+)\})\s*;/g,
      ),
    )
    if (
      !plots.length ||
      plots.length !== (s.match(/\\addplot/g) ?? []).length ||
      plots.length > 16 ||
      /\\(?:draw|fill|node|foreach)\b/.test(s)
    )
      return host
    const api = (
      window as unknown as {
        nativeTex?: { image: (key: string) => Promise<{ bytes: Uint8Array; type: string } | null> }
      }
    ).nativeTex
    trackAsset(Promise.all(
      plots.map(async (p) => {
        let data: Point[] = []
        const errors: number[] = []
        if (p[5]) {
          const fn = numeric(p[5], macros)
          const domain = /domain\s*=\s*([-\d.]+):([-\d.]+)/.exec((p[1] ?? '') + ',' + options.value)
          const lo = Number(domain?.[1] ?? -5),
            hi = Number(domain?.[2] ?? 5)
          for (let i = 0; i <= 160; i++) {
            const x = lo + ((hi - lo) * i) / 160
            data.push([x, fn(x)])
          }
        } else if (p[3] && !p[3].trim().endsWith('.csv')) {
          const [head, ...lines] = p[3].trim().split(/\s*\n\s*/)
          const cols = head.split(/\s+/)
          const index = (key: string) =>
            cols.indexOf(new RegExp(key + '\\s*=\\s*([\\w-]+)').exec(p[2] ?? '')?.[1] ?? key)
          for (const line of lines) {
            const row = line.split(/\s+/).map(Number)
            data.push([row[index('x')], row[index('y')]])
            if (index('y error') >= 0) errors.push(row[index('y error')])
          }
        } else if (p[3]) {
          const a = await api?.image('@points:' + p[3])
          if (!a || a.type !== 'text/csv') throw Error()
          const x = Number(/x index\s*=\s*(\d+)/.exec(p[2] ?? '')?.[1] ?? 0),
            y = Number(/y index\s*=\s*(\d+)/.exec(p[2] ?? '')?.[1] ?? 1)
          for (const line of new TextDecoder().decode(a.bytes).trim().split(/\r?\n/)) {
            const values = line.split(',')
            const v = point(values[x] + ',' + values[y])
            if (v) data.push(v)
            else if (data.length) throw Error()
          }
        } else
          data = Array.from(
            p[4].matchAll(/\(([^()]+)\)/g),
            (m) => m[1].split(',').map((t) => numeric(t)(0)) as Point,
          )
        if (
          !data.length ||
          data.length > 20000 ||
          data.some((v) => !v || v.length !== 2 || !v.every(Number.isFinite)) ||
          !errors.every(Number.isFinite)
        )
          throw Error()
        return { data, errors, style: p[1] ?? '' }
      }),
    )
      .then((series) => {
        const points = series.flatMap((p) =>
          p.data.flatMap(([x, y], i) => [
            [x, y - (p.errors[i] ?? 0)],
            [x, y + (p.errors[i] ?? 0)],
          ]),
        )
        const limit = (key: string, k: 0 | 1, sign: number) =>
          Number(
            new RegExp(key + '\\s*=\\s*([-+.\\d]+)').exec(options.value)?.[1] ??
              points.reduce((m, p) => Math.max(m, p[k] * sign), -Infinity) * sign,
          )
        const left = limit('xmin', 0, -1),
          right = limit('xmax', 0, 1),
          bottom = limit('ymin', 1, -1),
          top = limit('ymax', 1, 1)
        if (!(right > left && top > bottom)) return
        svg.setAttribute('viewBox', '0 0 440 290')
        svg.append(
          element('rect', { x: 48, y: 10, width: 360, height: 246, stroke: 'currentColor', fill: 'none' }),
        )
        for (let i = 0; i <= 4; i++)
          for (const horizontal of [true, false]) {
            const text = element('text', {
              x: horizontal ? 48 + 90 * i : 42,
              y: horizontal ? 276 : 260 - 61.5 * i,
              'text-anchor': horizontal ? 'middle' : 'end',
              fill: 'currentColor',
              'font-size': 12,
            })
            text.textContent = String(
              Number(
                (horizontal
                  ? left + ((right - left) * i) / 4
                  : bottom + ((top - bottom) * i) / 4
                ).toPrecision(4),
              ),
            )
            svg.append(text)
          }
        for (const { data, style, errors } of series) {
          const dots = style.includes('only marks')
          if (errors.length)
            for (const [i, err] of errors.entries()) {
              const [x, y] = data[i],
                a = 48 + (360 * (x - left)) / (right - left),
                b = 256 - (246 * (y - bottom)) / (top - bottom),
                dy = (err * 246) / (top - bottom)
              svg.append(
                element('path', {
                  d: 'M' + a + ' ' + (b - dy) + 'v' + 2 * dy + 'm-4 0h8m0 ' + -2 * dy + 'h-8',
                  stroke: color(style),
                  fill: 'none',
                }),
              )
            }
          const d = data
            .map(([x, y], i) => {
              const a = 48 + (360 * (x - left)) / (right - left),
                b = 256 - (246 * (y - bottom)) / (top - bottom)
              if (dots && (a < 48 || a > 408 || b < 10 || b > 256)) return ''
              if (style.includes('ycomb'))
                return 'M' + a + ' ' + (256 + (246 * bottom) / (top - bottom)) + 'V' + b
              return (dots || !i ? 'M' : 'L') + a.toFixed(2) + ' ' + b.toFixed(2) + (dots ? 'h.1' : '')
            })
            .join(' ')
          svg.append(
            element('path', {
              d,
              stroke: color(style),
              'stroke-dasharray': style.includes('dashed') ? '5 4' : 'none',
              'stroke-linecap': 'round',
              'stroke-width': dots ? 2 : 1.5,
              fill: 'none',
            }),
          )
        }
        finish()
      })
      .catch(() => {
        summary.textContent = '图表数据不完整 · 查看源码'
      }))
    return host
  }
  const eps = /\\includegraphics(?:\[[^\]]*\])?\{([^{}]+\.eps)\}/.exec(s)
  if (eps) {
    const figure = document.createElement('span')
    figure.className = 'image'
    graphic(figure, eps[1])
    host.prepend(figure)
    const axes = Array.from(s.matchAll(/\\node\s+at\s*\([^)]+\)\s*\[[^\]]+\]\s*\{([^{}]+)\}/g), (m) => m[1])
    if (axes.length) figure.append(document.createElement('br'), axes.join(' · '))
    summary.textContent = 'EPS 图层 · 查看 TikZ 源码'
    return host
  }

  if (/\\(?:vertex|node)\s*(?:\[[^\]]*\])?\s*\([\w-]+\)/.test(s)) {
    const coords = new Map<string, Point>()
    const labels: SVGElement[] = []
    for (const m of s.matchAll(/\\(?:vertex|node)\s*(?:\[([^\]]*)\])?\s*\(([\w-]+)\)\s*([^;]*);/g)) {
      if (coords.size > 500) return host
      const dir =
        /(above right|above left|below left|below right|left|right|above|below)\s*=\s*(?:([\d.]+)(?:cm)?\s*(?:and\s*([\d.]+)(?:cm)?\s*)?)?of\s+([\w-]+)/.exec(
          m[1] ?? '',
        )
      const base: Point | undefined = dir ? coords.get(dir[4]) : [0, 0]
      if (!base || (!dir && coords.size)) return host
      const axis = dir?.[1] ?? ''
      const x =
        base[0] +
        (axis.includes('left') ? -1 : axis.includes('right') ? 1 : 0) *
          Number(dir?.[3] ?? dir?.[2] ?? 1) *
          100
      const y =
        base[1] +
        (axis.includes('above') ? -1 : axis.includes('below') ? 1 : 0) * Number(dir?.[2] ?? 1) * 100
      if (!Number.isFinite(x + y)) return host
      coords.set(m[2], [x, y])
      const title = group(m[3], 0)
        ?.value.replace(/\\resizebox\{[^}]+\}\{[^}]+\}/g, '')
        .replace(/[{}$]/g, '')
        .trim()
      if (title) {
        const text = element('text', {
          x,
          y: y + 4,
          fill: 'currentColor',
          'font-size': 13,
          'text-anchor': 'middle',
        })
        text.textContent = title.replace(/_(\d)/g, (_, n) => String.fromCharCode(8320 + Number(n)))
        labels.push(text)
      }
    }
    for (const m of s.matchAll(
      /\(([\w-]+)\)\s*(?:--|edge)\s*(?:\[([^\]]*)\])?\s*(?:node\s*\{([^;()]*?)\}\s*)?\(([\w-]+)\)/g,
    )) {
      const a = coords.get(m[1]),
        b = coords.get(m[4])
      if (!a || !b) return host
      const [x, y] = a,
        [u, v] = b,
        style = m[2] ?? '',
        stroke = color(style)
      svg.append(element('line', { x1: x, y1: y, x2: u, y2: v, stroke, 'stroke-width': 2 }))
      if (style.includes('->'))
        svg.append(
          element('path', {
            d: 'M6 0L-6 -5L-6 5Z',
            transform:
              'translate(' +
              (x + u) / 2 +
              ' ' +
              (y + v) / 2 +
              ') rotate(' +
              (Math.atan2(v - y, u - x) * 180) / Math.PI +
              ')',
            fill: stroke,
          }),
        )
      if (m[3]) {
        const text = element('text', {
          x: (x + u) / 2,
          y: (y + v) / 2 - 8,
          fill: stroke,
          'text-anchor': 'middle',
        })
        text.textContent = m[3].replace(/\\textcolor\{[^}]*\}|[{}$]/g, '')
        labels.push(text)
      }
    }
    if (!svg.childElementCount) return host
    for (const m of s.matchAll(/\(([\w-]+)\)\s*circle/g)) {
      const pos = coords.get(m[1])
      if (pos) svg.append(element('circle', { cx: pos[0], cy: pos[1], r: 4, fill: 'currentColor' }))
    }
    svg.append(...labels)
    const xs = Array.from(coords.values(), (p) => p[0]),
      ys = Array.from(coords.values(), (p) => p[1])
    const margin = s.includes('\\vertex') ? 25 : 100
    const x = Math.min(...xs) - margin,
      y = Math.min(...ys) - 25
    svg.setAttribute('viewBox', [x, y, Math.max(...xs) - x + margin, Math.max(...ys) - y + 25].join(' '))
    finish()
    return host
  }
  const bounds: Point[] = []
  for (const cmd of s
    .split(';')
    .map((t) => t.trim())
    .filter(Boolean)) {
    const m =
      /^\\(draw|fill|filldraw|node|path)\s*(?:\[([^\]]*)\])?\s*(?:at\s*)?\(([^()]+)\)([\s\S]*)$/.exec(cmd)
    if (!m) return host
    const p = point(m[3])
    if (!p) return host
    const style = m[2] ?? '',
      stroke = color(style),
      x = p[0] * 100,
      y = -p[1] * 100
    bounds.push([x, y])
    const opt = {
      stroke,
      fill: m[1].includes('fill') ? stroke : 'none',
      'stroke-width': style.includes('thick') ? 2.5 : 1.5,
      'stroke-dasharray': style.includes('dashed') ? '6 4' : 'none',
    }
    const node = /\bnode\s*(?:\[([^\]]*)\])?\s*\{/.exec(m[4])
    const label = group(m[4], node ? node.index + node[0].length - 1 : 0)
    const tail = label ? m[4].slice(0, node?.index ?? 0) + m[4].slice(label.end) : m[4]
    const points = Array.from(tail.matchAll(/\(([^()]+)\)/g), (t) => point(t[1]))
    let a = x,
      b = y
    if (points.length) {
      let d = 'M' + x + ' ' + y
      for (const q of points) {
        if (!q) return host
        a = q[0] * 100
        b = -q[1] * 100
        bounds.push([a, b])
        d += ' L' + a + ' ' + b
      }
      if (tail.includes('rectangle'))
        svg.append(
          element('rect', {
            ...opt,
            x: Math.min(x, a),
            y: Math.min(y, b),
            width: Math.abs(a - x),
            height: Math.abs(b - y),
            rx: style.includes('rounded') ? 6 : 0,
          }),
        )
      else if (tail.includes('--')) {
        svg.append(element('path', { ...opt, d: d + (tail.includes('cycle') ? ' Z' : '') }))
        if (style.includes('->'))
          svg.append(
            element('path', {
              d: 'M0 0L-10 -5L-10 5Z',
              transform:
                'translate(' + a + ' ' + b + ') rotate(' + (Math.atan2(b - y, a - x) * 180) / Math.PI + ')',
              fill: stroke,
            }),
          )
      } else return host
    } else if (!label) {
      const radius = /circle\s*\[radius=([\d.]+)cm\]/.exec(tail)
      if (!radius) return host
      const r = Number(radius[1]) * 100
      bounds.push([x - r, y - r], [x + r, y + r])
      svg.append(element('circle', { ...opt, cx: x, cy: y, r }))
    }
    if (label) {
      const el = element('text', {
        x: (x + a) / 2,
        y: (y + b) / 2 + (node?.[1] === 'above' ? -12 : 6),
        'text-anchor': 'middle',
        fill: stroke,
        'font-size': 18,
      })
      el.textContent = label.value.replace(/\$([^$]+)\$/g, (_, expr) => {
        const span = document.createElement('span')
        try {
          span.innerHTML = katex.renderToString(expr, {
            macros: { ...macros, '\\ensuremath': '#1' },
            trust: false,
            maxExpand: 300,
            maxSize: 30,
          })
          return span.querySelector('.katex-html')?.textContent ?? expr
        } catch {
          return expr
        }
      })
      svg.append(el)
    }
  }
  if (!bounds.length || bounds.length > 5000) return host
  const xs = bounds.map((q) => q[0]),
    ys = bounds.map((q) => q[1])
  const left = Math.min(...xs) - 18,
    top = Math.min(...ys) - 32
  svg.setAttribute(
    'viewBox',
    [left, top, Math.max(...xs) - left + 18, Math.max(...ys) - top + 18].join(' '),
  )
  finish()
  return host
}
