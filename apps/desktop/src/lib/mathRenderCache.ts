import katex, { type KatexOptions } from 'katex'

// Bound both count and text size: large manuscripts must not grow this forever.
export function createCachedMathRenderer(render: typeof katex.renderToString, maxCharacters = 3_000_000) {
  const cache = new Map<string, string>()
  let characters = 0
  function trim(limit: number) {
    while (cache.size && (cache.size >= 1024 || characters > limit)) {
      const oldest = cache.keys().next().value!
      characters -= oldest.length + cache.get(oldest)!.length
      cache.delete(oldest)
    }
  }
  const draw = (tex: string, options: KatexOptions = {}) => {
    // Function-valued options cannot safely be represented by a JSON key.
    const serializable = !Object.values(options).some(value => typeof value === 'function') &&
      Object.values(options.macros ?? {}).every(value => typeof value === 'string')
    const key = serializable ? JSON.stringify([tex, options]) : null
    const hit = key === null ? undefined : cache.get(key)
    if (hit !== undefined) {
      cache.delete(key!)
      cache.set(key!, hit)
      return hit
    }
    mathMetrics.renders++
    const html = render(tex, options)
    // KaTeX can mutate macros through gdef/global definitions. Never skip those side effects.
    if (key !== null && Object.values(options.macros ?? {}).every(value => typeof value === 'string') && key === JSON.stringify([tex, options]) && key.length + html.length <= maxCharacters) {
      trim(maxCharacters - key.length - html.length)
      cache.set(key, html)
      characters += key.length + html.length
    }
    return html
  }
  return Object.assign(draw, { trim })
}

export const mathMetrics={renders:0}
export const renderMathCached = createCachedMathRenderer(katex.renderToString)


if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) renderMathCached.trim(350_000)
  })
}
