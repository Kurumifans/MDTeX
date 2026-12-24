// Independent lexical inventory, not derived from adapter blocks/diagnostics.
// Expected units require a PDF review before they can earn a passing status.
export function inventory(files, entryFile) {
  const units = []
  const reachable = new Set()
  function visit(file, stack = []) {
    if (stack.includes(file) || reachable.has(file) || !files[file]) return
    reachable.add(file)
    const source = files[file]
    const starts = [0]
    for (let i = 0; i < source.length; i++) if (source[i] === '\n') starts.push(i + 1)
    const lineAt = offset => {
      let low = 0, high = starts.length
      while (low < high) { const mid = (low + high) >>> 1; if (starts[mid] <= offset) low = mid + 1; else high = mid }
      return low
    }
    const add = (dimension, construct, start, text) => units.push({ id: `${file}:${start}:${dimension}:${units.length}`, file,
      line: lineAt(start), endLine: lineAt(start + text.length), dimension, construct, source: text,
      status: 'unverified', evidence: null })
    const clean = source.replace(/(?<!\\)%[^\n]*/g, match => ' '.repeat(match.length))
    for (const m of clean.matchAll(/\\(?:input|include)\s*(?:\{([^}]+)\}|([^\s{}]+))/g)) {
      let target = (m[1] ?? m[2]).trim(); if (!/\.[a-z0-9]+$/i.test(target)) target += '.tex'
      if (files[target]) visit(target, [...stack, file])
      else add('resources', 'input', m.index, m[0])
    }
    const begin = clean.indexOf('\\begin{document}')
    const end = clean.indexOf('\\end{document}')
    const start = begin < 0 ? 0 : begin + '\\begin{document}'.length
    const body = clean.slice(start, end < 0 ? undefined : end)
    const groupEnd = opening => {
      let depth = 0
      for (let i = opening; i < body.length; i++) {
        if (body[i] === '\\') { i++; continue }
        if (body[i] === '{') depth++
        if (body[i] === '}' && --depth === 0) return i + 1
      }
      return opening + 1
    }
    const objects = /\\begin\{([^}]+)\}|\\(?:includegraphics|footnote|(?:sub)*section|paragraph|subparagraph|chapter)\*?(?:\[[^\]]*\])?\s*\{|\\(?:eqref|ref|autoref|[cC]ref|[cC]ite\w*)\*?(?:\[[^\]]*\])*\s*\{[^}]+\}/g
    const equations = new Set(['equation', 'equation*', 'align', 'align*', 'gather', 'gather*', 'eqnarray', 'eqnarray*', 'multline', 'multline*', 'displaymath'])
    for (const match of body.matchAll(objects)) {
      const command = /^\\([A-Za-z]+)/.exec(match[0])?.[1] ?? 'unknown'
      const env = match[1]
      const dimension = env ? equations.has(env) ? 'math' : 'structure'
        : command === 'includegraphics' ? 'resources' : /^(?:eqref|ref|autoref|[cC]ref|[cC]ite)/.test(command) ? 'references' : 'text'
      let text = match[0]
      if (!env && text.endsWith('{')) text = body.slice(match.index, groupEnd(match.index + text.length - 1))
      if (env) {
        const marker = /\\(begin|end)\{([^}]+)\}/g
        marker.lastIndex = match.index + match[0].length
        let depth = 1, closing
        while ((closing = marker.exec(body))) {
          if (closing[2] !== env) continue
          depth += closing[1] === 'begin' ? 1 : -1
          if (!depth) { text = body.slice(match.index, marker.lastIndex); break }
        }
      }
      add(dimension, env ?? command, start + match.index, text)
    }
    // A linear scanner avoids exponential backtracking on incomplete dollars.
    for (let i = 0; i < body.length; i++) {
      let opener = body[i] === '$' ? (body[i + 1] === '$' ? '$$' : '$') : body.startsWith('\\(', i) ? '\\(' : body.startsWith('\\[', i) ? '\\[' : null
      if (!opener) { if (body[i] === '\\') i++; continue }
      const closer = opener === '\\(' ? '\\)' : opener === '\\[' ? '\\]' : opener
      let end = i + opener.length
      for (; end < body.length; end++) {
        if (body.startsWith(closer, end)) break
        if (body[end] === '\\') end++
      }
      if (end < body.length) { add('math', 'inline-math', start + i, body.slice(i, end + closer.length)); i = end + closer.length - 1 }
    }
    for (const match of body.matchAll(/[^\n]+(?:\n(?!\s*\n)[^\n]+)*/g)) {
      if (/[A-Za-z\u4e00-\u9fff]{3}/.test(match[0]) && !/^\s*\\(?:begin|end|input|include|bibliography)\b/.test(match[0]))
        add('text', 'paragraph', start + match.index, match[0])
    }
  }
  visit(entryFile)
  return { units, files: [...reachable], inventoryComplete: false,
    limitation: 'Lexical candidate inventory; macro-generated content, conditional branches, paragraphs inside environments, bibliography and PDF correspondence require independent review.' }
}

export const weights = { text: 30, math: 30, structure: 15, references: 15, resources: 10 }
export function score(inventory, reviews = {}) {
  const statuses = ['correct', 'layout-only', 'degraded', 'missing', 'incorrect', 'unverified']
  const units = inventory.units.map(unit => {
    const review = reviews[unit.id]
    if (!review || !statuses.includes(review.status) || !review.evidence) return unit
    return { ...unit, ...review }
  })
  const dimensions = Object.fromEntries(Object.keys(weights).map(dimension => {
    const rows = units.filter(unit => unit.dimension === dimension)
    const success = rows.filter(unit => ['correct', 'layout-only'].includes(unit.status)).length
    const pending = rows.filter(unit => unit.status === 'unverified').length
    return [dimension, { total: rows.length, success, pending, score: rows.length && !pending ? success / rows.length * 100 : null,
      lowerBound: rows.length ? success / rows.length * 100 : null, upperBound: rows.length ? (success + pending) / rows.length * 100 : null }]
  }))
  const applicable = Object.entries(dimensions).filter(([, data]) => data.total)
  const denominator = applicable.reduce((sum, [key]) => sum + weights[key], 0)
  const pending = units.some(unit => unit.status === 'unverified') || !inventory.inventoryComplete
  const composite = !pending && denominator ? applicable.reduce((sum, [key, data]) => sum + weights[key] * data.score, 0) / denominator : null
  const critical = units.some(unit => ['missing', 'incorrect'].includes(unit.status))
  const verdict = critical ? 'insufficient' : pending ? 'unverified'
    : composite >= 98 && applicable.every(([, data]) => data.score >= 95) ? 'sufficient' : 'degraded'
  return { verdict, composite, dimensions, units, inventoryComplete: inventory.inventoryComplete }
}
