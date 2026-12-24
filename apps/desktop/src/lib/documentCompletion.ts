import { acceptCompletion, autocompletion, nextSnippetField, snippetCompletion, startCompletion, type Completion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete'
import { syntaxTree } from '@codemirror/language'
import { EditorState, Prec, type Text } from '@codemirror/state'
import { keymap } from '@codemirror/view'
import data from './completion-data/completions.json' with { type: 'json' }
import environments from './completion-data/latex-environments.json' with { type: 'json' }

type Resources = { documentFormat: 'tex' | 'markdown'; bibliographyFiles: readonly { content: string }[] }
type Index = { labels: string[]; macros: string[]; citations: string[] }
const indexes = new WeakMap<Text, Index>()
const bibIndexes = new WeakMap<Resources['bibliographyFiles'], string[]>()

function documentIndex(doc: Text): Index {
  const cached = indexes.get(doc)
  if (cached) return cached
  const source = doc.toString().replace(/(?<!\\)%[^\n]*/g, '')
  const labels = [...source.matchAll(/\\label\s*\{([^}]+)\}|\{#([^}\s]+)\}/g)].map(m => m[1] ?? m[2])
  const macros = [...source.matchAll(/\\(?:newcommand|renewcommand|providecommand|DeclareMathOperator|def|gdef|edef|xdef)\b\*?\s*\{?\\([A-Za-z@]+)/g)].map(m => '\\' + m[1])
  const citations = [...source.matchAll(/\\bibitem(?:\[[^\]]*\])?\{([^}]+)\}/g)].map(m => m[1])
  const result = { labels: [...new Set(labels)], macros: [...new Set(macros)], citations: [...new Set(citations)] }
  indexes.set(doc, result)
  return result
}
function citationKeys(resources: Resources, doc: Text) {
  let keys = bibIndexes.get(resources.bibliographyFiles)
  if (!keys) {
    keys = [...new Set(resources.bibliographyFiles.flatMap(file => [...file.content.matchAll(/@(?!comment\b|string\b|preamble\b)[A-Za-z]+\s*[{(]\s*([^\s,]+)\s*,/gi)].map(m => m[1])))]
    bibIndexes.set(resources.bibliographyFiles, keys)
  }
  return [...new Set([...keys, ...documentIndex(doc).citations])]
}

const latexOptions: Completion[] = data.latex.map(item => {
  const completion = snippetCompletion(item.template, { label: item.label, detail: item.detail, type: 'function' })
  const apply = completion.apply
  if (item.postAction && typeof apply === 'function') completion.apply = (view, option, from, to) => {
    apply(view, option, from, to)
    startCompletion(view)
  }
  return completion
})
const markdownOptions = data.markdown.map(item => snippetCompletion(item.template, {
  label: item.label, detail: item.detail, type: 'text',
}))

function unmatchedEnvironmentEnds(source: string) {
  const depths = new Map<string, number>()
  const unmatched = new Set<string>()
  const tokens = /\\(begin|end)\s*\{([^{}]+)\}|%/g
  let match: RegExpExecArray | null
  while ((match = tokens.exec(source))) {
    let slashes = 0
    for (let index = match.index - 1; index >= 0 && source[index] === '\\'; index--) slashes++
    if (slashes % 2) continue
    if (match[0] === '%') {
      const nextLine = source.indexOf('\n', tokens.lastIndex)
      if (nextLine < 0) break
      tokens.lastIndex = nextLine + 1
      continue
    }
    const name = match[2]
    const depth = depths.get(name) ?? 0
    if (match[1] === 'begin') depths.set(name, depth + 1)
    else if (depth > 0) depths.set(name, depth - 1)
    else unmatched.add(name)
  }
  return unmatched
}

function markdownContext(context: CompletionContext): 'prose' | 'math' | 'tex' | 'blocked' {
  for (let node = syntaxTree(context.state).resolve(context.pos, -1); node; node = node.parent!) {
    if (/^(InlineCode|CodeBlock|HTMLComment|URL)$/.test(node.name)) return 'blocked'
    if (node.name === 'FencedCode') {
      const info = node.getChild('CodeInfo')
      return info && /^(latex|tex|stex)$/.test(context.state.sliceDoc(info.from, info.to).trim()) ? 'tex' : 'blocked'
    }
    if (node.name === 'Math') return 'math'
  }
  const line = context.state.doc.lineAt(context.pos)
  const prefix = line.text.slice(0, context.pos - line.from).replace(/\\[$\\]/g, '')
  // Also allow completion while an inline formula's closing delimiter is not typed yet.
  if ((prefix.match(/\$/g)?.length ?? 0) % 2 || /\\\([^]*$/.test(prefix) && !prefix.includes('\\)')) return 'math'
  if (/\\[A-Za-z@]*$/.test(prefix)) {
    const text = context.state.sliceDoc(0, context.pos).replace(/\\[$\\]/g, '')
    if ((text.match(/\$\$/g)?.length ?? 0) % 2 || text.lastIndexOf('\\[') > text.lastIndexOf('\\]')) return 'math'
  }
  return 'prose'
}

export function createDocumentCompletionSource(getResources: () => Resources) {
  return (context: CompletionContext): CompletionResult | null => {
    const resources = getResources()
    const { state, pos } = context
    if (context.view?.composing) return null
    const kind = resources.documentFormat === 'tex' ? 'tex' : markdownContext(context)
    if (kind === 'blocked') return null
    const line = state.doc.lineAt(pos)
    const before = line.text.slice(0, pos - line.from)
    if (kind !== 'prose' && /(^|[^\\])(?:\\\\)*%/.test(before)) return null
    const argument = /\\(begin|end|[A-Za-z]*ref|[A-Za-z]*cite[A-Za-z]*)\*?(?:\[[^\]]*\])*\{([^{}]*)$/.exec(before)
    if (argument && kind !== 'prose') {
      const command = argument[1]
      const value = argument[2]
      const from = pos - (value.split(',').at(-1)?.trimStart().length ?? 0)
      if (command === 'begin' || command === 'end') {
        const to = pos + (state.sliceDoc(pos, pos + 1) === '}' ? 1 : 0)
        const existingEnds = command === 'begin' ? unmatchedEnvironmentEnds(state.sliceDoc(to)) : new Set<string>()
        return { from, options: environments.map(env => {
          const paired = command === 'begin' && !existingEnds.has(env.name)
          const args = env.arg?.format ? env.arg.format.replace('{}', '{${1:columns}}') : ''
          const body = env.arg?.snippet?.includes('\\item') ? '\n\t\\item ${1}' : args ? '\n\t${2}' : '\n\t${1}'
          const template = paired ? env.name + '}'+args+body+'\n\\end{'+env.name+'}' : env.name + '}'
          const option = snippetCompletion(template + (paired ? '${999}' : ''), { label: env.name, type: 'class', detail: paired ? 'begin … end' : 'environment' })
          const apply = option.apply
          if (typeof apply === 'function') option.apply = (view, completion, start, end) => {
            const closing = view.state.sliceDoc(end, end + 1) === '}' ? 1 : 0
            apply(view, completion, start, end + closing)
          }
          return option
        }), validFor: /^[\w*]*$/ }
      }
      const keys = command.includes('cite') ? citationKeys(resources, state.doc) : documentIndex(state.doc).labels
      return { from, options: keys.map(label => ({ label, type: 'reference', detail: command.includes('cite') ? 'BibTeX / bibliography' : 'document label' })), validFor: /^[\w:./-]*$/ }
    }
    if (kind !== 'prose') {
      const command = /\\[A-Za-z@]*$/.exec(before)
      if (!command || /\\\\[A-Za-z@]*$/.test(before)) return null
      return { from: pos - command[0].length, options: [...latexOptions, ...documentIndex(state.doc).macros.map(label => ({ label, type: 'function', detail: 'document macro', boost: 10 }))], validFor: /^\\[A-Za-z@]*$/ }
    }
    const reference = /@([\w:./-]*)$/.exec(before)
    if (reference) return { from: pos - reference[1].length, options: [...citationKeys(resources, state.doc), ...documentIndex(state.doc).labels].map(label => ({ label, type: 'reference' })), validFor: /^[\w:./-]*$/ }
    // Prefix-only snippets at the beginning of a line; do not interrupt ordinary prose.
    const prefix = /^\s*\/?([a-z][a-z ]*)?$/.exec(before)
    if (!context.explicit && (!prefix || !prefix[1] || !before.trimStart().startsWith('/'))) return null
    const word = context.matchBefore(/[a-z][a-z ]*$/)
    return { from: prefix ? line.from + before.search(/\S|$/) : word?.from ?? pos,
      options: before.trimStart().startsWith('/') ? markdownOptions.map(option => ({ ...option, label: '/' + option.label })) : markdownOptions, validFor: /^\/?[a-z ]*$/ }
  }
}

export function documentCompletion(getResources: () => Resources) {
  const source = createDocumentCompletionSource(getResources)
  return [
    // Add a source rather than overriding language data, retaining Markdown's HTML completion.
    EditorState.languageData.of(() => [{ autocomplete: source }]),
    autocompletion({ activateOnTyping: true, activateOnTypingDelay: 100, maxRenderedOptions: 12, tooltipClass: () => 'mdtex-completion' }),
    Prec.highest(keymap.of([
      { key: 'Tab', run: view => acceptCompletion(view) || nextSnippetField(view) },
      { key: 'Ctrl-Space', run: startCompletion },
      { key: 'Alt-/', run: startCompletion },
    ])),
  ]
}


