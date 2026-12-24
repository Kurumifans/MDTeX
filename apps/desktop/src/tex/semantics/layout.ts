export type Column = {
  align: 'left' | 'right' | 'center'
  vertical?: 'top' | 'middle' | 'bottom'
  line?: boolean
  endLine?: boolean
  size?: string
  numeric?: boolean
}
export function length(v: string) {
  const m = /^(-?[\d.]+)\s*(cm|mm|in|pt|bp|px|em|ex)?$/.exec(v.trim())
  if (!m || !Number.isFinite(+m[1]) || Math.abs(+m[1]) > 4096) return
  return m[1] + (!m[2] || m[2] === 'bp' ? 'pt' : m[2])
}
export function columns(spec: string) {
  const cols: Column[] = []
  let rule = false
  const input = spec.replace(/\*\s*\{(\d+)\}\s*\{([^{}]+)\}/g, (_, n, s) => s.repeat(Math.min(100, +n)))
  for (const m of input.matchAll(
    /(?:[<>@!]\s*\{(?:[^{}]|\{[^{}]*\})*\})|(\|)|([lcrXpmbSdD])(?:\s*\[.*?\])?(?:\s*\{([^{}]*)\})?/g,
  )) {
    if (m[1]) {
      rule = true
      continue
    }
    const k = m[2]
    if (!k) continue
    cols.push({
      align: k === 'c' ? 'center' : 'rSdD'.includes(k) ? 'right' : 'left',
      line: rule || undefined,
      numeric: k === 'S' || undefined,
      vertical: k === 'p' ? 'top' : k === 'm' ? 'middle' : k === 'b' ? 'bottom' : undefined,
      size: m[3] ? length(m[3]) : undefined,
    })
    rule = false
  }
  if (rule && cols.length) cols.at(-1)!.endLine = true
  return cols
}
export type Graphic = {
  page?: number
  angle?: number
  width?: string
  height?: string
  scale?: number
  trim?: string[]
  viewport?: boolean
  origin?: string
  keep?: boolean
}
export function graphicOptions(s: string): Graphic | undefined {
  const options: Graphic = {}
  for (const m of s.matchAll(/(?:^|,)\s*(\w+)(?:\s*=\s*([^,]+))?/g)) {
    const k = m[1],
      v = (m[2] ?? '').replace(/[{}]/g, '').trim()
    if (k === 'page' && /^[1-9]\d{0,4}$/.test(v)) options.page = +v
    if (k === 'angle' && Number.isFinite(+v)) options.angle = +v % 360
    if (k === 'scale' && +v > 0 && +v <= 10) options.scale = +v
    if (k === 'origin' && /^[lcrtbB]{1,2}$/.test(v)) options.origin = v
    if (k === 'keepaspectratio') options.keep = v !== 'false'
    if (k === 'height' || k === 'width') options[k] = length(v)
    if (k === 'trim' || k === 'viewport') {
      const a = v.split(/\s+/).map(length)
      if (a.length === 4 && a.every(Boolean)) {
        options.trim = a as string[]
        options.viewport = k === 'viewport'
      }
    }
  }
  return Object.values(options).some(Boolean) ? options : undefined
}
