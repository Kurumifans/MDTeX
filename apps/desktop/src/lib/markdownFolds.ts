// Block-level disclosures only. Leave examples and unbalanced tags readable.
// Offsets are UTF-16 in the original document, including its line endings.
export type Disclosure = {
  from: number; body: number; close: number; to: number
  first: number; content: number; last: number
  title: string; key: string; initial: boolean; inline?: string
}

function digest(text: string) {
  let n = 2166136261
  for (let i = 0; i < text.length; i++) n = Math.imul(n ^ text.charCodeAt(i), 16777619)
  return (n >>> 0).toString(36)
}

const opening = /^ {0,3}<details(?=[\s>])((?:[^>"']|"[^"]*"|'[^']*')*)>(.*)$/i
const summary = /^\s*<summary(?:\s[^>]*)?>(.*?)<\/summary\s*>(.*)$/is
export function disclosures(source: string, unmatched?: Set<number>): Disclosure[] {
  if (!/<details[\s>]/i.test(source)) return []
  const lines = source.split(/\r?\n/)
  const offsets = [0]
  for (const m of source.matchAll(/\r?\n/g)) offsets.push(m.index + m[0].length)
  offsets.push(source.length)
  const stack: Disclosure[] = [], result: Disclosure[] = []
  const counts = new Map<string, number>()
  let literal: RegExp | undefined
  for (let i = 0; i < lines.length; i++) {
    const line = i ? lines[i] : lines[i].replace(/^\uFEFF/, '')
    if (literal) {
      if (literal.test(line)) literal = undefined
      continue
    }
    const fence = /^ {0,3}(\x60{3,}|~{3,})/.exec(line)?.[1]
    if (fence) {
      literal = new RegExp('^ {0,3}' + fence[0] + '{' + fence.length + ',}\\s*$')
      continue
    }
    const raw = /^ {0,3}<(pre|script|style|textarea|code)\b/i.exec(line)?.[1]
    if (raw || /^ {0,3}<!--/.test(line)) {
      const stop = raw ? new RegExp('</' + raw + '\\s*>', 'i') : /-->/
      if (!stop.test(line)) literal = stop
      continue
    }
    if (/^ {0,3}<\/details\s*>\s*$/i.test(line)) {
      const prev = stack.pop()
      if (prev) {
        prev.close = offsets[i]
        prev.to = offsets[i + 1]
        prev.last = i
      }
      continue
    }
    const match = opening.exec(line)
    if (!match || match[1].trimEnd().endsWith('/')) continue
    let j = i, rest = match[2].trim()
    if (!rest) {
      let next = i + 1
      while (next < lines.length && !lines[next].trim()) next++
      if (/^ {0,3}<summary[\s>]/i.test(lines[next])) {
        j = next
        rest = lines[j]
      }
    }
    if (/^\s*<summary[\s>]/i.test(rest)) {
      while (!/<\/summary\s*>/i.test(rest) && j + 1 < lines.length && j - i < 32)
        rest += '\n' + lines[++j]
    }
    const label = summary.exec(rest)
    const tail = (label?.[2] ?? rest).trim()
    const compact = /^(.*?)<\/details\s*>$/is.exec(tail)
    if (tail && (!compact || /<\/?details\b/i.test(compact[1]))) continue
    const title = label?.[1].trim() || '详情'
    const id = digest((stack.at(-1)?.key ?? '') + '/' + title.replace(/\s+/g, ' '))
    const order = counts.get(id) ?? 0
    counts.set(id, order + 1)
    const initial = /(?:^|\s)open(?:\s|=|$)/i.test(match[1].replace(/"[^"]*"|'[^']*'/g, ''))
    const item: Disclosure = {
      first: i, content: j + 1, last: compact ? j : -1,
      from: offsets[i], body: offsets[j + 1], close: offsets[j + 1], to: offsets[j + 1],
      title, initial, key: id + '-' + order + (initial ? 'o' : 'c'), inline: compact?.[1],
    }
    result.push(item)
    if (!compact) stack.push(item)
    i = j
  }
  for (const f of stack) unmatched?.add(f.first)
  return result.filter(f => f.last >= 0)
}

// Save explicit overrides only. No path, title, source or rendered body is stored.
const storageKey = 'mdtex.disclosures.v1'
let overrides: Map<string, boolean> | undefined
if (typeof window !== 'undefined') window.addEventListener('storage', e => {
  if (e.key === storageKey || !e.key) overrides = undefined
})
function preferences() {
  if (!overrides) {
    try { overrides = new Map(JSON.parse(localStorage.getItem(storageKey) || '[]')) }
    catch { overrides = new Map() }
  }
  return overrides
}
const identity = (path: string, f: Disclosure) => digest(path.replaceAll('\\', '/')) + '.' + f.key
export function expanded(path: string, f: Disclosure) {
  return preferences().get(identity(path, f)) ?? f.initial
}
export function setExpanded(path: string, f: Disclosure, open: boolean) {
  const values = preferences(), key = identity(path, f)
  values.delete(key)
  if (open !== f.initial) values.set(key, open)
  while (values.size > 512) values.delete(values.keys().next().value!)
  try { localStorage.setItem(storageKey, JSON.stringify([...values])) }
  catch { /* still usable in memory */ }
}
export function revealDisclosures(path: string, folds: Disclosure[], line: number) {
  let changed = false
  for (const f of folds) {
    if (line >= f.first && line <= f.last && !expanded(path, f)) {
      setExpanded(path, f, true)
      changed = true
    }
  }
  return changed
}

