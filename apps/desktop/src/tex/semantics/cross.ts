import type { Item, Occurrence } from './analyze.ts'
import type { Box } from './paper.ts'

type Dest = { id: string; at: number; type: string; number: string; title: string; page?: string }
function compiled(files: Record<string, string>, data?: string): Record<string, string[]> {
  if (!data) return Object.create(null)
  try {
    const { entries, stamps } = JSON.parse(data)
    if (Object.keys(files).length !== Object.keys(stamps).length) return Object.create(null)
    for (const [name, text] of Object.entries(files)) {
      let h = 2166136261
      for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
      if (h >>> 0 !== stamps[name]) return Object.create(null)
    }
    return Object.assign(Object.create(null), entries)
  } catch {
    return Object.create(null)
  }
}
const clean = (s: string) => s.trim().replace(/\s+/g, ' ')
export function crossIndex(
  list: Occurrence[],
  files: Record<string, string>,
  labels: Record<string, string>,
  data?: string,
) {
  const aux = compiled(files, data)
  const destinations = new Map<string, Dest>()
  const locations = new Map<string, Map<number, string[]>>()
  const ambiguous = new Set<string>()
  const source = files[list[0]?.file] ?? ''
  const names: Record<string, string> = {}
  for (const m of source.matchAll(/\\([cC]refname)\{(\w+)\}\{([^{}]+)\}\{([^{}]+)\}/g)) {
    names[m[1] + m[2]] = m[3]
    names[m[1] + m[2] + 's'] = m[4]
  }
  for (const occ of list) {
    const s = files[occ.file]
    const byAt = new Map<number, string[]>()
    locations.set(occ.id, byAt)
    const add = (key: string, it: Item, title: string, type: string, at = it.from) => {
      key = clean(key)
      if (!labels[key] || !Object.hasOwn(labels, key) || ambiguous.has(key)) return
      const prev = destinations.get(key)
      if (prev) {
        if (prev.id !== occ.id || prev.at !== at) {
          ambiguous.add(key)
          destinations.delete(key)
        }
        return
      }
      const [number, page] = aux[key] ?? [labels[key]]
      labels[key] = number
      destinations.set(key, { id: occ.id, at, number, page, title, type })
      const keys = byAt.get(at) ?? []
      keys.push(key)
      byAt.set(at, keys)
    }
    const titles = new Map<Item, string>()
    for (const it of occ.items) {
      if (!it.scope) continue
      const raw = s.slice(it.from, it.to)
      const cap = it.kind === 'caption'
      let title = it.kind === 'heading' ? it.value.replace(/^\S+\s+/, '') : ''
      let end = it.to
      if (cap) {
        let depth = 1
        for (; end < s.length && end - it.to < 32768; end++) {
          if (s[end] === '\\') {
            end++
            continue
          }
          if (s[end] === '%') {
            const nl = s.indexOf('\n', end)
            if (nl < 0) break
            end = nl
            continue
          }
          if (s[end] === '{') depth++
          if (s[end] === '}' && !--depth) {
            end++
            break
          }
        }
        title = clean(s.slice(it.to, end - 1).replace(/\\label\s*\{[^{}]+\}/g, '')).slice(0, 500)
      }
      if (cap) titles.set(it, title)
      const segment =
        (cap ? s.slice(it.from, end) : raw) +
        (it.scope === 'equation'
          ? ''
          : (/^(?:(?:\s|%[^\n]*\n)*\\label\s*\{[^{}]+\})+/.exec(s.slice(end, end + 1024))?.[0] ?? ''))
      for (const m of segment.replace(/(?<!\\)%[^\n]*/g, '').matchAll(/\\label\s*\{([^{}]+)\}/g)) {
        const key = clean(m[1])
        if (!Object.hasOwn(labels, key) && it.number) labels[key] = it.number
        const before = labels[key]
        add(key, it, title, it.scope)
        if (before && before !== labels[key]) {
          if (cap || it.kind === 'heading') it.value = it.value.replace(before, labels[key])
          else if (it.scope === 'equation')
            it.value = it.value.replace('\\tag{' + before + '}', '\\tag{' + labels[key] + '}')
        }
      }
    }
    const subs = occ.items.filter((i) => i.kind === 'caption' && i.range)
    for (const m of s.matchAll(/\\label\s*\{([^{}]+)\}/g)) {
      const key = clean(m[1])
      if (
        destinations.has(key) ||
        s.slice(Math.max(0, s.lastIndexOf('\n', m.index) + 1), m.index).match(/(?<!\\)%/)
      )
        continue
      const parent = subs.find((i) => i.range![0] <= m.index && m.index < i.range![1])
      if (parent && parent.number && parent.range && !Object.hasOwn(labels, key)) {
        const before = s.slice(parent.range[0], m.index)
        const panels = Array.from(before.matchAll(/\\begin\{sub(?:figure|table)\}|\\subfloat\b/g))
        const part = panels.at(-1)
        if (part && panels.length <= 26 && !/\\end\{sub(?:figure|table)\}/.test(before.slice(part.index))) {
          labels[key] = parent.number + String.fromCharCode(96 + panels.length)
        } else if (
          m.index >= parent.to &&
          !/\\(?:begin\{(?:equation|align|subfigure|subtable)|caption\b|refstepcounter\b)/.test(
            s.slice(parent.to, m.index),
          )
        ) {
          labels[key] = parent.number
        }
      }
      if (!labels[key] || !Object.hasOwn(labels, key)) continue
      if (parent && labels[key] === parent.number) {
        add(key, parent, titles.get(parent) ?? '', parent.scope!)
        continue
      }
      const item: Item = { kind: 'hidden', from: m.index, to: m.index + m[0].length, value: '' }
      add(key, item, '', parent?.scope ?? (/^(?:eq|equation):/i.test(key) ? 'equation' : 'section'))
    }
  }
  function reference(cmd: string, input: string, until?: string): Box {
    const keys = (until ? [input, until] : /^[cC]ref/.test(cmd) ? input.split(',') : [input]).map(clean)
    const ds = keys.map((k) => destinations.get(k))
    const visible = keys.filter((_, i) => ds[i])
    const parts: string[] = []
    for (let i = 0; i < keys.length;) {
      const d = ds[i],
        k = keys[i],
        n = d?.number ?? (Object.hasOwn(labels, k) ? labels[k] : '')
      if (!n) {
        parts.push('⟦' + k + '⟧')
        i++
        continue
      }
      const type = d?.type ?? 'section'
      if (/^[cC]ref/.test(cmd)) {
        let j = i + 1
        while (j < keys.length && ds[j]?.type === type) j++
        const many = j - i > 1,
          suffix = many ? 's' : ''
        let name =
          names[cmd[0] + 'refname' + type + suffix] ??
          ({ figure: 'fig', equation: 'eq', section: 'section', table: 'table' }[type] ?? type) +
            suffix +
            (/figure|equation/.test(type) ? '.' : '')
        if (cmd[0] === 'C') name = name[0].toUpperCase() + name.slice(1)
        const numbers = keys.slice(i, j).map((key, u) => ds[i + u]?.number ?? labels[key])
        if (!until && numbers.every((x) => /^\d+$/.test(x))) numbers.sort((a, b) => Number(a) - Number(b))
        const show = (v: string) => (type === 'equation' ? '(' + v + ')' : v)
        const spans: string[] = []
        for (let a = 0; a < numbers.length; a++) {
          let z = a
          if (until) z = numbers.length - 1
          else while (z + 1 < numbers.length && Number(numbers[z + 1]) === Number(numbers[z]) + 1) z++
          if (until || z - a >= 2) {
            spans.push(show(numbers[a]) + '–' + show(numbers[z]))
            a = z
          } else spans.push(show(numbers[a]))
        }
        parts.push(
          name + ' ' + (spans.length > 1 ? spans.slice(0, -1).join(', ') + ' and ' + spans.at(-1) : spans[0]),
        )
        i = j
        continue
      }
      parts.push(
        cmd === 'eqref'
          ? '(' + n + ')'
          : cmd === 'pageref'
            ? (d?.page ?? '??')
            : cmd === 'nameref'
              ? d?.title || n
              : cmd === 'autoref'
                ? type[0].toUpperCase() + type.slice(1) + ' ' + n
                : cmd === 'subref'
                  ? (n.match(/[a-z]$/i)?.[0] ?? n)
                  : n,
      )
      i++
    }
    const text = parts.join(', ')
    return {
      tag: text.includes('⟦') || text === '??' ? 'unresolved' : 'ref',
      text,
      keys: visible.length ? visible : undefined,
    }
  }
  return { reference, destinations, locations }
}
