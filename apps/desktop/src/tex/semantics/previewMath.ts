import type { Item } from './analyze.ts'

// Layout equivalents only. Every substitution with a visibly different typeface
// or layout is disclosed on the widget and excluded from exact coverage.
export const previewMacros: Record<string, string> = {
  '\\mbox': '\\text{#1}',
  '\\mathds': '\\mathbb{#1}',
  '\\mathbbm': '\\mathbb{#1}',
  '\\mathbcal': '\\boldsymbol{\\mathcal{#1}}',
  '\\pazocal': '\\mathcal{#1}',
  '\\EuScript': '\\mathscr{#1}',
  '\\sfrac': '{}^{#1}\\! / \\!{}_{#2}',
  '\\Tilde': '\\tilde{#1}',
  '\\bigtimes': '\\mathop{\\Large\\times}',
  '\\textsc': '\\text{#1}',
  '\\erf': '\\operatorname{erf}',
}
const substitute = new Set(Object.keys(previewMacros).filter((k) => !['\\Tilde', '\\erf'].includes(k)))

// Trace dependencies through aliases; don't warn for a user-defined alternative.
const aliasWarnings = new WeakMap<Record<string, string>, Map<string, boolean>>()
export function finishMath(item: Item, labels: Record<string, string>, issues: string[]) {
  const macros = item.macros!
  let approximate = false
  const cache = aliasWarnings.get(macros) ?? new Map<string, boolean>()
  aliasWarnings.set(macros, cache)
  function isApproximate(name: string, depth = 0): boolean {
    if (cache.has(name)) return cache.get(name)!
    const body = macros[name]
    if (body === undefined) return false
    if (depth > 12) return true
    cache.set(name, false)
    const result =
      (substitute.has(name) && body === previewMacros[name]) ||
      (body.match(/\\[a-zA-Z]+/g) ?? []).some((x) => isApproximate(x, depth + 1))
    cache.set(name, result)
    return result
  }
  let tex = item.value
  if (tex.includes('\\')) {
    for (const m of tex.matchAll(/\\[a-zA-Z]+/g))
      if (isApproximate(m[0])) {
        approximate = true
        break
      }
    tex = tex.replace(/\\(eqref|ref)\s*\{([^{}]+)\}/g, (raw, kind, key) => {
      const n = labels[key.trim().replace(/\s+/g, ' ')]
      if (!n || !/^[a-zA-Z0-9.:-]+$/.test(n)) {
        issues.push('公式内引用待确认 ' + key)
        return raw
      }
      return kind === 'eqref' ? '(' + n + ')' : '{' + n + '}'
    })
    if (item.kind === 'block') tex = tex.replace(/\\allowdisplaybreaks\b(?:\[\d\])?/g, '')
    if (item.kind === 'block') tex = tex.replace(/\\eqno\s*\{\s*\(([^{}()]+)\)\s*\}\s*$/, '\\tag{$1}')
    tex = tex
      .replace(/\\(begin|end)\{psmallmatrix\}/g, (_, command) => {
        approximate = true
        return command === 'begin' ? '\\left(\\begin{smallmatrix}' : '\\end{smallmatrix}\\right)'
      })
      .replace(
        /^(\s*)\\resizebox\{[\d.]+(?:cm|mm|em|pt)\}\{!\}\{\$([^$]+)\$\}\s*$/,
        (_, space, body) => {
          approximate = true
          return space + body
        },
      )
      .replace(/\\(left|right)\s*\\(llbracket|rrbracket)\b/g, (raw, side, symbol) => {
        if (macros['\\' + symbol]) return raw
        approximate = true
        return side === 'left' && symbol === 'llbracket'
          ? '\\mathopen{[\\![}'
          : side === 'right' && symbol === 'rrbracket'
            ? '\\mathclose{]\\!]}'
            : raw
      })
      .replace(
        /\\textcolor\[rgb\]\{([01]),([01]),([01])\}/g,
        (_, r, g, b) => '\\textcolor{#' + [r, g, b].map((x) => (x === '1' ? 'ff' : '00')).join('') + '}',
      )
      .replace(/\\protect\s*(?=\\)/g, '')
      .replace(/\\vspace\*?\{\s*[+-]?[\d.]+\s*(?:cm|mm|em|ex|pt)\s*\}/g, () => {
        approximate = true
        return ' '
      })
    tex = tex.replace(/([_^])\s*(\\[A-Za-z]+)(?![A-Za-z{])/g, (raw, prefix, cmd) => {
      const body = macros[cmd]
      if ((body && !body.includes('#')) || cmd === '\\max' || cmd === '\\min')
        return prefix + '{' + cmd + '}'
      return raw
    })
  }
  if (approximate) item.detail = '近似显示 · 字体或间距以 LaTeX 为准'
  item.value = tex
}

export function roman(n: number) {
  if (n < 1 || n > 3999) return String(n)
  const digits = ['', 'i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix']
  return (
    'm'.repeat(Math.floor(n / 1000)) +
    digits[Math.floor(n / 100) % 10].replace(/[ivx]/g, (c) =>
      c === 'i' ? 'c' : c === 'v' ? 'd' : 'm',
    ) +
    digits[Math.floor(n / 10) % 10].replace(/[ivx]/g, (c) => (c === 'i' ? 'x' : c === 'v' ? 'l' : 'c')) +
    digits[n % 10]
  )
}
