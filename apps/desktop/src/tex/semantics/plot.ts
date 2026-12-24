// Restricted numeric grammar for PGF coordinates. Expressions cannot access JS objects.
type Fn = (x: number) => number
export function numeric(source: string, macros: Record<string, string> = {}): Fn {
  let expr = source
  for (let k = 0; k < 6 && expr.includes('\\'); k++) {
    if (expr.length > 4096) throw Error('expression length')
    expr = expr.replace(/\\[a-zA-Z]+(?:\{[-\d.]+\})*/g, (raw) => {
      const [name, ...args] = raw.replaceAll('}', '').split('{')
      const value = macros[name]
      if (!value || value.length > 512) throw Error('unknown expression')
      return '(' + value.replace(/#(\d)/g, (_, n) => args[Number(n) - 1] ?? '?') + ')'
    })
  }
  if (expr.length > 4096) throw Error('plot expression limit')
  const tokens = expr.match(/\d*\.?\d+(?:[eE][-+]?\d+)?|[a-z]+|\S/g) ?? []
  let i = 0
  function read(min = 0, depth = 0): Fn {
    if (depth > 48) throw Error('plot expression depth')
    const t = tokens[i++]
    let value: Fn
    if (t === 'x') value = (x) => x
    else if (t === 'pi') value = () => Math.PI
    else if (t === '-' || t === '+') {
      const v = read(3, depth + 1)
      value = (x) => (t === '-' ? -v(x) : v(x))
    } else if (t === '(' || ['sqrt', 'exp', 'ln', 'abs'].includes(t)) {
      if (t !== '(' && tokens[i++] !== '(') throw Error('missing open')
      const v = read(0, depth + 1)
      if (tokens[i++] !== ')') throw Error('missing close')
      const f =
        t === 'exp'
          ? Math.exp
          : t === 'ln'
            ? Math.log
            : t === 'abs'
              ? Math.abs
              : t === 'sqrt'
                ? Math.sqrt
                : null
      value = f ? (x) => f(v(x)) : v
    } else if (Number.isFinite(Number(t))) value = () => Number(t)
    else throw Error('bad expression')
    while (i < tokens.length) {
      const op = tokens[i],
        power = op === '^' ? 3 : op === '*' || op === '/' ? 2 : op === '+' || op === '-' ? 1 : 0
      if (!power || power < min) break
      i++
      const a: Fn = value,
        b = read(power + (op === '^' ? 0 : 1), depth + 1)
      value = (x) =>
        op === '^'
          ? a(x) ** b(x)
          : op === '*'
            ? a(x) * b(x)
            : op === '/'
              ? a(x) / b(x)
              : op === '+'
                ? a(x) + b(x)
                : a(x) - b(x)
    }
    return value
  }
  const f = read()
  if (i !== tokens.length) throw Error('trailing input')
  return f
}
