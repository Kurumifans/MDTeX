import type MarkdownIt from 'markdown-it'

const drive = /^[a-z]:[\\/]/i
const scheme = /^[a-z][\w+.-]*:/i

// markdown-it encodes destinations, whereas the Electron bridge expects a filesystem
// path. Decode only once, including when a real filename contains a literal percent.
export function localImagePath(value: string): string | null {
  let path = value.trim()
  if (/^file:/i.test(path)) {
    try {
      const url = new URL(path)
      if (url.hostname && url.hostname !== 'localhost') return null
      path = url.pathname
    } catch {
      return null
    }
  }
  path = path
    .replace(/(?:%[\da-f]{2})+/gi, (part) => {
      try {
        return decodeURIComponent(part)
      } catch {
        return part
      }
    })
    .replace(/\\/g, '/')
    .replace(/^\/(?=[a-z]:\/)/i, '')
  if (!path || path.includes('\0') || path.startsWith('//') || (!drive.test(path) && scheme.test(path)))
    return null
  return path
}

export function imageDestination(raw: string) {
  const value = raw.trim()
  const title = value.match(/\s+(?:"([^"]*)"|'([^']*)'|\(([^()]*)\))$/)
  const path = title ? value.slice(0, title.index) : value
  return {
    path: path.replace(/^<(.*)>$/, '$1').replace(/\\([() ])/g, '$1'),
    title: title?.[1] ?? title?.[2] ?? title?.[3] ?? '',
  }
}

// Read a single inline destination. Do not consume the next paragraph or the
// text after an image. Bare spaces occur frequently in Windows/Typora documents.
export function readImageDestination(source: string, start: number, end = source.length) {
  let level = 0
  let delimiter = ''
  for (let pos = start; pos < end; pos++) {
    const c = source[pos]
    if (c === '\n' || c === '\r') return null
    if (c === '\\' && /[()]/.test(source[pos + 1])) {
      pos++
      continue
    }
    if (delimiter) {
      if (c === delimiter) delimiter = ''
    } else if (c === '<' && !source.slice(start, pos).trim()) delimiter = '>'
    else if ((c === '"' || c === "'") && /\s/.test(source[pos - 1])) delimiter = c
    else if (c === '(') level++
    else if (c === ')' && level-- === 0)
      return { ...imageDestination(source.slice(start, pos)), end: pos + 1 }
  }
  return null
}

export function enableLocalImages(md: MarkdownIt) {
  md.inline.ruler.before('text', 'image-width', (state, silent) => {
    const prev = state.tokens.at(-1)
    if (state.src[state.pos] !== '{' || state.pending || prev?.type !== 'image') return false
    const match = /^\{width=(\d+(?:%|px))\}/i.exec(state.src.slice(state.pos))
    if (!match) return false
    if (!silent) prev.attrSet('width', match[1].replace(/px$/i, ''))
    state.pos += match[0].length
    return true
  })
  // Standard images, remote URLs, references and code spans keep markdown-it's rules.
  // Only extend failed image matches. Never enable file: for ordinary links.
  md.inline.ruler.after('image', 'local-image', (state, silent) => {
    if (!state.src.startsWith('![', state.pos)) return false
    const label = state.md.helpers.parseLinkLabel(state, state.pos + 1, false)
    if (label < 0 || state.src[label + 1] !== '(') return false
    const target = readImageDestination(state.src, label + 2, state.posMax)
    if (!target || !localImagePath(target.path)) return false
    if (!silent) {
      const text = state.src.slice(state.pos + 2, label)
      const token = state.push('image', 'img', 0)
      token.attrs = [
        ['src', md.normalizeLink(target.path)],
        ['alt', ''],
      ]
      token.content = text
      token.children = []
      md.inline.parse(text, md, state.env, token.children)
      if (target.title) token.attrSet('title', target.title)
    }
    state.pos = target.end
    return true
  })
}

// Writing mode renders each block independently. Collect definitions just once
// per document snapshot, using markdown-it to exclude code and multiline literals.
export function imageReferences(md: MarkdownIt, source: string) {
  if (!source.includes('[') || !/^ {0,3}\[.+?\]:/m.test(source)) return undefined
  const env: { references?: Record<string, { href: string; title: string }> } = {}
  md.block.parse(source, md, env, [])
  if (env.references) return { references: env.references, key: JSON.stringify(env.references) }
}
