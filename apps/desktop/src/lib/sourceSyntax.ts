import { StreamLanguage, syntaxHighlighting } from '@codemirror/language'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { stex, stexMath } from '@codemirror/legacy-modes/mode/stex'
import { highlightTree, tagHighlighter, tags } from '@lezer/highlight'

// Use CodeMirror's maintained legacy TeX modes rather than character regexes.
// Markdown math nodes contain the formula body without its outer delimiters.
export const texLanguage = StreamLanguage.define(stex)
const texMathLanguage = StreamLanguage.define(stexMath)
export const markdownSyntax = markdown({
  base: markdownLanguage,
  codeLanguages: (name) => /^(tex|latex|stex)$/i.test(name) ? texLanguage : null,
  extensions: {
    defineNodes: [{ name: 'MathMark', style: tags.meta }, 'Math'],
    parseInline: [{
      name: 'TeXMath',
      before: 'Escape',
      parse(cx, next, pos) {
        const opener = next === 36 ? (cx.char(pos + 1) === 36 ? '$$' : '$')
          : next === 92 && /[([]/.test(cx.slice(pos + 1, pos + 2)) ? cx.slice(pos, pos + 2) : null
        if (!opener) return -1
        const closer = opener === '\\(' ? '\\)' : opener === '\\[' ? '\\]' : opener
        const start = pos + opener.length
        for (let end = start; end < cx.end; end++) {
          if (cx.slice(end, end + closer.length) === closer) {
            if (end === start) return -1
            return cx.addElement(cx.elt('Math', pos, end + closer.length, [
              cx.elt('MathMark', pos, start),
              cx.elt(texMathLanguage.parser.parse(cx.slice(start, end)), start),
              cx.elt('MathMark', end, end + closer.length),
            ]))
          }
          if (cx.char(end) === 92) end++
          if (opener === '$' && cx.char(end) === 10) return -1
        }
        return -1
      },
    }],
  },
})

export const sourceHighlighter = tagHighlighter([
  { tag: tags.heading, class: 'mdtex-syn-heading' },
  { tag: tags.strong, class: 'mdtex-syn-strong' },
  { tag: tags.emphasis, class: 'mdtex-syn-emphasis' },
  { tag: [tags.keyword, tags.macroName, tags.tagName], class: 'mdtex-syn-command' },
  { tag: tags.comment, class: 'mdtex-syn-comment' },
  { tag: [tags.number, tags.bool], class: 'mdtex-syn-number' },
  { tag: [tags.string, tags.monospace], class: 'mdtex-syn-code' },
  { tag: [tags.link, tags.url], class: 'mdtex-syn-link' },
  { tag: [tags.meta, tags.processingInstruction, tags.punctuation], class: 'mdtex-syn-mark' },
  { tag: tags.bracket, class: 'mdtex-syn-bracket' },
  { tag: tags.operator, class: 'mdtex-syn-operator' },
  { tag: tags.invalid, class: 'mdtex-syn-invalid' },
])

export const sourceSyntaxHighlighting = syntaxHighlighting(sourceHighlighter)
export function getLanguageExtension(format: 'tex' | 'markdown') {
  return format === 'tex' ? texLanguage : markdownSyntax
}

export function highlightSource(source: string, format: 'tex' | 'markdown' = 'markdown') {
  const parser = format === 'tex' ? texLanguage.parser : markdownSyntax.language.parser
  const spans: { from: number; to: number; className: string }[] = []
  highlightTree(parser.parse(source), sourceHighlighter, (from, to, className) => {
    spans.push({ from, to, className })
  })
  return spans
}


