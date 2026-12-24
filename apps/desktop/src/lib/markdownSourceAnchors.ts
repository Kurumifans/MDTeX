import MarkdownIt from 'markdown-it'
import texmath from 'markdown-it-texmath'
import { normalizeTexMathDelimiters } from './texMathDelimiters.ts'
import type { ParsedPreviewAnchor, ParsedPreviewAnchorKind } from './documentMetadata.ts'

// Use block token ranges, never split lists, fenced code or equations by regex.
// Parsing runs with document parsing in the worker, not on every caret movement.
const parser = new MarkdownIt({ html: true, breaks: true, linkify: true })
parser.use(texmath, { delimiters: 'dollars' })

export function markdownSourceAnchors(body: string, offset: number): ParsedPreviewAnchor[] {
  const tokens = parser.parse(normalizeTexMathDelimiters(body), {})
  const lines = body.split(/\r?\n/)
  const anchors: ParsedPreviewAnchor[] = []
  for (const token of tokens) {
    if (!token.map || token.level !== 0 || token.nesting === -1) continue
    const start = token.map[0]
    let end = token.map[1]
    while (end > start && !lines[end - 1]?.trim()) end--
    if (end <= start || anchors.at(-1)?.sourceLineStart === start + offset + 1) continue
    const kind: ParsedPreviewAnchorKind = token.type === 'heading_open' ? 'heading'
      : token.type === 'table_open' ? 'table'
        : token.type.includes('list_open') ? 'list'
          : token.type.startsWith('math_block') ? 'equation' : 'paragraph'
    anchors.push({ id: `md-source-${start + offset + 1}`, kind,
      sourceLineStart: start + offset + 1, sourceLineEnd: end + offset, summary: '' })
  }
  return anchors
}
