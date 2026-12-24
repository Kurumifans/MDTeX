import MarkdownIt from 'markdown-it'
import texmath from 'markdown-it-texmath'
import { enableLocalImages } from './markdownImages.ts'
import { renderMathCached } from './mathRenderCache'
import { normalizeTexMathDelimiters } from './texMathDelimiters'

export function markdownEngine(macros: Record<string, string> = {}, chat = false) {
  const md = new MarkdownIt({ html: !chat, linkify: true, breaks: !chat })
  if (!chat) md.use(enableLocalImages)
  md.use(texmath, {
    engine: { renderToString: renderMathCached },
    delimiters: 'dollars',
    katexOptions: { output: 'htmlAndMathml', throwOnError: false, strict: 'ignore', macros },
  })
  return md
}

export function renderBlocks(md: MarkdownIt, source: string, env = {}) {
  return md.render(normalizeTexMathDelimiters(source.replace(/^\uFEFF/, '')), env)
}

