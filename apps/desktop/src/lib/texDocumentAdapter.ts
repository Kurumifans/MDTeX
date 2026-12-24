import { TexColors } from './texColors.ts'
import { maskTexCommentEnvironments } from './texComments.ts'
import type {
  CompatibilityDebugBlock,
  MetadataDiagnostic,
  ParsedDocumentSource,
  ParsedPreviewAnchorKind,
} from './documentMetadata'

type LabelKind = 'eq' | 'fig' | 'tbl' | 'sec'

type InternalLabelRecord = {
  kind: LabelKind
  rawLabel: string
  internalLabel: string
  sectionNumber?: string
  headingIndex?: number
}

type ParsedMacroDefinition = {
  name: string
  arity: number
  body: string
  offset?: number
}

type InlineTexContext = {
  labelKinds: Map<string, InternalLabelRecord>
  colors: TexColors
  macros: Map<string, ParsedMacroDefinition>
  bibliographyItems: Map<string, { label: string; target: string }>
  literalTextSymbols?: boolean
}

type TexAdapterContext = InlineTexContext & {
  diagnostics: MetadataDiagnostic[]
  graphicPaths: string[]
  katexMacros: Record<string, string>
  commentedLines: Set<number>
  statementEnvironments: Map<string, string>
  graphics?: Record<string, string>
  anonymousTextFigureCounter?: number
}

type ConvertedPreviewBlock = {
  kind: ParsedPreviewAnchorKind
  sourceLineStart: number
  sourceLineEnd: number
  summary: string
  markdown: string
  unsupported?: boolean
  environment?: string
}

type FigureAlias = {
  internalLabel: string
  referenceSuffix: string | null
}

const EQUATION_ENVIRONMENTS = new Set([
  'equation',
  'equation*',
  'align',
  'align*',
  'gather',
  'gather*',
  'eqnarray',
  'eqnarray*',
  'multline',
  'multline*',
  'displaymath',
])
const WRITING_BLOCK_BOUNDARIES = [
  /^\\section\*?\{/,
  /^\\subsection\*?\{/,
  /^\\subsubsection\*?\{/,
  /^\\(?:sub)?paragraph\*?\{/,
  /^\\begin\{/,
  /^\\bibliography\{/,
  /^\\bibliographystyle\{/,
  /^\\tableofcontents\b/,
  /^\\maketitle\b/,
  /^\\author\{/,
  /^\\affiliation\{/,
  /^\\email\b/,
]
const PASS_THROUGH_TEXT_COMMANDS = new Set([
  'red',
  'blue',
  'textnormal',
  'textrm',
  'mbox',
  'mathrm',
  'text',
  'bibnamefont',
  'bibfnamefont',
  'citenamefont',
  'natexlab',
])
const MARKDOWN_TEXT_COMMANDS = new Map<string, [string, string]>([
  ['textbf', ['**', '**']],
  ['textit', ['*', '*']],
  ['emph', ['*', '*']],
  ['texttt', ['<span class="mdtex-tex-monospace">', '</span>']],
  ['underline', ['<u>', '</u>']],
])

function stripTexComment(line: string) {
  let escaped = false

  for (let index = 0; index < line.length; index += 1) {
    const character = line[index]
    if (character === '%' && !escaped) {
      return line.slice(0, index)
    }

    escaped = character === '\\' && !escaped
    if (character !== '\\') {
      escaped = false
    }
  }

  return line
}

function joinTexLines(lines: readonly string[], firstSourceLine: number, commentedLines: ReadonlySet<number>, separator = '\n') {
  return lines.map((line, index) => line + (index === lines.length - 1 ? ''
    : commentedLines.has(firstSourceLine + index) ? commentTokenBoundary(line) : separator)).join('')
}

function commentTokenBoundary(line: string) {
  // A comment ends a control word token even when it suppresses the newline:
  // \\alpha% + x must remain \\alpha x, never the different macro \\alphax.
  const command = /\\[A-Za-z@]+$/.exec(line)
  return command && !isEscapedAt(line, command.index) ? ' ' : ''
}

function escapeHtml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function buildPreviewAnchorId(index: number, kind: ParsedPreviewAnchorKind, sourceLineStart: number) {
  return `tex-${kind}-${sourceLineStart}-${index + 1}`
}

function buildRawBlockMarkdown(summary: string) {
  return `<mdtex-raw-block>${escapeHtml(summary)}</mdtex-raw-block>`
}

function buildSourceFallback(source: string, environment = 'command') {
  // Keep TeX out of Markdown's line-oriented equation/reference recognizers.
  const literal = escapeHtml(source).replace(/[\\$@\r\n]/g, char => `&#${char.charCodeAt(0)};`)
  return `<details class="mdtex-tex-fallback" open><summary>Untranslated TeX: ${escapeHtml(environment)}</summary><pre><code>${literal}</code></pre></details>`
}

function readBalancedGroup(input: string, openingBraceIndex: number) {
  if (input[openingBraceIndex] !== '{') {
    return null
  }

  let depth = 0
  let escaped = false

  for (let index = openingBraceIndex; index < input.length; index += 1) {
    const character = input[index]
    if (!escaped) {
      if (character === '{') {
        depth += 1
      } else if (character === '}') {
        depth -= 1
        if (depth === 0) {
          return {
            value: input.slice(openingBraceIndex + 1, index),
            endIndex: index,
          }
        }
      }
    }

    if (character === '\\' && !escaped) {
      escaped = true
    } else {
      escaped = false
    }
  }

  return null
}

function normalizeBibliographyTarget(rawTarget: string) {
  const trimmed = rawTarget.trim()
  if (!trimmed) {
    return null
  }

  return /\.[A-Za-z0-9]+$/.test(trimmed) ? trimmed : `${trimmed}.bib`
}

function convertGraphicWidthToCss(rawWidth: string | null) {
  if (!rawWidth) {
    return null
  }

  const normalized = rawWidth.replace(/\s+/g, '')
  const textWidthMatch = normalized.match(/^([0-9]*\.?[0-9]+)?\\(?:textwidth|linewidth)$/)
  if (textWidthMatch) {
    const ratio = Number(textWidthMatch[1] || '1')
    if (Number.isFinite(ratio) && ratio > 0) {
      return `${Math.round(ratio * 1000) / 10}%`
    }
  }

  const percentMatch = normalized.match(/^([0-9]*\.?[0-9]+)%$/)
  if (percentMatch) {
    return `${percentMatch[1]}%`
  }

  return null
}

function formatSubfigureSuffix(index: number) {
  let value = index
  let suffix = ''

  do {
    suffix = String.fromCharCode(97 + (value % 26)) + suffix
    value = Math.floor(value / 26) - 1
  } while (value >= 0)

  return suffix
}

function textBoxLength(raw: string) {
  const relative = convertGraphicWidthToCss(raw)
  if (relative) return relative
  const absolute = /^\s*(\d+(?:\.\d+)?|\.\d+)\s*(pt|px|cm|mm|in|em|ex)\s*$/.exec(raw)
  return absolute ? `${absolute[1]}${absolute[2]}` : null
}

function readTextBox(input: string, index: number, command: string) {
  const options: string[] = []
  let cursor = index
  const skipSpaces = () => { while (/\s/.test(input[cursor] ?? '')) cursor++ }
  skipSpaces()
  while (input[cursor] === '[' && options.length < (command === 'parbox' ? 3 : 2)) {
    const end = input.indexOf(']', cursor + 1)
    if (end < 0) return null
    options.push(input.slice(cursor + 1, end).trim())
    cursor = end + 1
    skipSpaces()
  }
  const styles: string[] = []
  if (command === 'parbox') {
    const width = readBalancedGroup(input, cursor)
    if (!width) return null
    const cssWidth = textBoxLength(width.value)
    if (!cssWidth || (options[0] && !/^[tcb]$/.test(options[0]))) return null
    styles.push(`width:${cssWidth}`, `vertical-align:${options[0] === 't' ? 'top' : options[0] === 'b' ? 'bottom' : 'middle'}`)
    if (options[1]) {
      const height = textBoxLength(options[1])
      if (!height) return null
      // Keep all content visible if it exceeds the requested TeX height.
      styles.push(`min-height:${height}`)
    }
    if (options[2] && !/^[tcbs]$/.test(options[2])) return null
    cursor = width.endIndex + 1
    skipSpaces()
  } else {
    if (options[0]) {
      const width = textBoxLength(options[0])
      if (!width) return null
      styles.push(`width:${width}`)
    }
    if (options[1] && !/^[lrcs]$/.test(options[1])) return null
    styles.push(`text-align:${options[1] === 'l' ? 'left' : options[1] === 'r' ? 'right' : options[1] === 's' ? 'justify' : 'center'}`)
  }
  const body = readBalancedGroup(input, cursor)
  if (!body) return null
  if (command === 'parbox') {
    const alignment = /\\(centering|raggedleft|raggedright)\b/.exec(body.value)?.[1]
    styles.push(`text-align:${alignment === 'centering' ? 'center' : alignment === 'raggedleft' ? 'right' : 'left'}`)
  }
  return { body: body.value, endIndex: body.endIndex, styles, innerPosition: command === 'parbox' && options[1] ? options[2] || options[0] || 'c' : null }
}

function collectGraphicPaths(source: string) {
  const match = source.match(/\\graphicspath\{((?:\{[^}]+\})+)\}/)
  if (!match) {
    return []
  }

  return [...match[1].matchAll(/\{([^}]+)\}/g)]
    .map((entry) => entry[1].trim())
    .filter(Boolean)
}

function extractSingleLineCommandArgument(source: string, command: string) {
  const matcher = new RegExp(`\\\\${command}\\*?\\s*\\{`)
  const match = matcher.exec(source)
  if (!match || typeof match.index !== 'number') {
    return null
  }

  const group = readBalancedGroup(source, match.index + match[0].length - 1)
  return group?.value ?? null
}

function extractCommandArgument(source: string, command: string) {
  const matcher = new RegExp(`\\\\${command}\\*?\\s*\\{`, 'g')
  const match = matcher.exec(source)
  if (!match || typeof match.index !== 'number') {
    return null
  }

  return readBalancedGroup(source, match.index + match[0].length - 1)?.value ?? null
}

function collectMacroDefinitions(source: string, diagnostics: MetadataDiagnostic[] = []) {
  const definitions: ParsedMacroDefinition[] = []
  const macroMatcher = /\\(?:(?:re)?newcommand|providecommand)\*?\s*(?:\{\\([A-Za-z@]+)\}|\\([A-Za-z@]+))\s*(?:\[(\d+)\]\s*)?\{/g

  for (const match of source.matchAll(macroMatcher)) {
    const name = match[1] ?? match[2]
    const arity = Number(match[3] ?? '0')
    const openingBraceIndex = (match.index ?? 0) + match[0].length - 1
    const group = readBalancedGroup(source, openingBraceIndex)
    if (!group) {
      continue
    }

    definitions.push({
      name,
      arity,
      body: group.value.trim(),
      offset: match.index,
    })
  }

  // Only undelimited, sequential arguments can be expanded without a TeX engine.
  const defMatcher = /(?:\\(?:global|long)\s*)*\\(def|gdef|edef|xdef)\b\s*\\([A-Za-z@]+)([^{}]*)\{/g
  for (let match = defMatcher.exec(source); match; match = defMatcher.exec(source)) {
    if (isEscapedAt(source, match.index)) continue
    const group = readBalancedGroup(source, match.index + match[0].length - 1)
    // A definition inside the replacement text is executable code, not a
    // second declaration to install in the document-wide macro table.
    if (group) defMatcher.lastIndex = group.endIndex + 1
    const parameters = match[3].trimStart()
    const arity = parameters.length / 2
    const sequential = Number.isInteger(arity) && arity <= 9 &&
      parameters === Array.from({ length: arity }, (_, i) => `#${i + 1}`).join('')
    if (!group || !sequential || match[1] === 'edef' || match[1] === 'xdef') {
      diagnostics.push({ severity: 'warning', line: source.slice(0, match.index).split('\n').length,
        code: 'TEX_UNSUPPORTED_MACRO_DEFINITION', construct: match[2], fallback: 'source',
        message: `\\${match[2]} has an incomplete, delimited or expansion-time definition; its source is retained and it is not expanded.` })
      continue
    }
    definitions.push({ name: match[2], arity, body: group.value, offset: match.index })
  }
  for (const match of source.matchAll(/\\DeclareMathOperator(\*)?\s*\{\\([A-Za-z@]+)\}\s*\{/g)) {
    const group = readBalancedGroup(source, match.index + match[0].length - 1)
    if (group) definitions.push({ name: match[2], arity: 0, body: `\\operatorname${match[1] ?? ''}{${group.value}}`, offset: match.index })
  }
  const rejected = new Set(definitions.filter(definition => /\\(?:if[A-Za-z@]*|else|fi|csname|endcsname|catcode|mathchar|mathgroup|StrLen|setbox|newcount|newdimen|loop|repeat|def|gdef|edef|xdef|global|long|newcommand|renewcommand)\b/.test(definition.body)).map(definition => definition.name))
  // If a macro depends on executable TeX, do not inject it (or its dependents)
  // into KaTeX and accidentally redefine ordinary symbols with broken code.
  let changed = true
  while (changed) {
    changed = false
    for (const definition of definitions) {
      if (!rejected.has(definition.name) && [...definition.body.matchAll(/\\([A-Za-z@]+)/g)].some(match => rejected.has(match[1]))) {
        rejected.add(definition.name); changed = true
      }
    }
  }
  for (const definition of definitions.filter(definition => rejected.has(definition.name))) diagnostics.push({
    severity: 'warning', line: source.slice(0, definition.offset ?? 0).split('\n').length,
    code: 'TEX_EXECUTABLE_MACRO', construct: definition.name, fallback: 'none',
    message: `\\${definition.name} depends on TeX execution and is not expanded. Native math commands retain their default form; custom commands require source review.`,
  })
  return definitions.filter(definition => !rejected.has(definition.name)).sort((a, b) => (a.offset ?? 0) - (b.offset ?? 0))
}

function buildKatexMacros(definitions: readonly ParsedMacroDefinition[]) {
  const macros: Record<string, string> = { '\\ensuremath': '#1', '\\mbox': '\\text{#1}' }

  for (const definition of definitions) {
    macros[`\\${definition.name}`] = definition.body
  }

  return macros
}

function normalizeInternalLabel(rawLabel: string) {
  const trimmed = rawLabel.trim()
  const normalized = trimmed
    .replace(/\s+/g, '-')
    .replace(/[^A-Za-z0-9:_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[:_-]+|[:_-]+$/g, '')

  if (normalized && /^[A-Za-z0-9]/.test(normalized)) {
    return normalized
  }

  const fallback = trimmed
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')

  return fallback ? `label-${fallback}` : 'label'
}

function ensureUniqueInternalLabel(
  usedInternalLabels: Set<string>,
  preferredLabel: string,
) {
  let candidate = preferredLabel
  let suffix = 2

  while (usedInternalLabels.has(candidate)) {
    candidate = `${preferredLabel}-${suffix}`
    suffix += 1
  }

  usedInternalLabels.add(candidate)
  return candidate
}

function getInternalLabel(
  labelKinds: Map<string, InternalLabelRecord>,
  rawLabel: string,
  fallbackKind: LabelKind,
) {
  const trimmed = rawLabel.trim()
  const existing = labelKinds.get(trimmed)
  if (existing) {
    return existing
  }

  return {
    kind: fallbackKind,
    rawLabel: trimmed,
    internalLabel: normalizeInternalLabel(trimmed),
  }
}

function inferLabelKind(rawLabel: string): LabelKind | null {
  const normalized = rawLabel.trim().toLowerCase()
  if (/^(?:sec|section)[\s:._-]/.test(normalized)) return 'sec'
  if (/^(?:fig|figure)[\s:._-]*/.test(normalized)) {
    return 'fig'
  }
  if (/^(?:tab|table)[\s:._-]*/.test(normalized)) {
    return 'tbl'
  }
  if (/^(?:eq|equation|gamma|mass|lagrangian)[\s:._-]*/.test(normalized)) {
    return 'eq'
  }
  return null
}

function unwrapKnownTextCommand(command: string, value: string) {
  // Revision labels do not imply deletion. Preserve both versions in preview.
  if (command === 'revold' || command === 'revnew') {
    return value
  }

  if (PASS_THROUGH_TEXT_COMMANDS.has(command)) {
    return value
  }

  const markdownMarkers = MARKDOWN_TEXT_COMMANDS.get(command)
  if (markdownMarkers) {
    return `${markdownMarkers[0]}${value}${markdownMarkers[1]}`
  }

  if (command === 'footnote') {
    return ` (footnote: ${value})`
  }

  return `\\${command}{${value}}`
}

function splitCommandArguments(input: string, commandIndex: number) {
  let index = commandIndex + 1
  while (/[A-Za-z@]/.test(input[index] ?? '')) {
    index += 1
  }

  const command = input.slice(commandIndex + 1, index)
  while (/\s/.test(input[index] ?? '')) {
    index += 1
  }

  return {
    command,
    nextIndex: index,
  }
}

function isEscapedAt(input: string, index: number) {
  let slashes = 0
  while (index > 0 && input[--index] === '\\') slashes++
  return slashes % 2 === 1
}

function readMathSpan(input: string, index: number) {
  if (isEscapedAt(input, index)) return null
  const opener = input[index] === '$' ? (input[index + 1] === '$' ? '$$' : '$')
    : input.startsWith('\\(', index) ? '\\('
      : input.startsWith('\\[', index) ? '\\[' : null
  if (!opener) return null
  const closer = opener === '\\(' ? '\\)' : opener === '\\[' ? '\\]' : opener
  for (let end = index + opener.length; end < input.length; end++) {
    if (input.startsWith(closer, end) && !isEscapedAt(input, end)) {
      return { value: input.slice(index, end + closer.length), end: end + closer.length }
    }
  }
  // Keep a formula intact while its closing delimiter is being typed.
  return { value: input.slice(index), end: input.length }
}

function normalizeConvertedText(input: string) {
  const normalize = (text: string) => text
    .replace(/\b(?:Fig(?:s|ures?)?\.?)\s+@fig:/g, '@fig:')
    .replace(/\b(?:Eq(?:s|uations?)?\.?)\s+@eq:/g, '@eq:')
    .replace(/\b(?:Tab(?:les?)?\.?)\s+@tbl:/g, '@tbl:')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
  let output = ''
  let textStart = 0
  for (let index = 0; index < input.length; index++) {
    const math = readMathSpan(input, index)
    if (!math) continue
    output += normalize(input.slice(textStart, index)) + math.value
    textStart = math.end
    index = math.end - 1
  }
  return (output + normalize(input.slice(textStart))).trim()
}

function convertInlineTex(
  input: string,
  context: InlineTexContext,
  depth = 0,
): string {
  if (!input || depth > 8) {
    return input
  }

  const { labelKinds } = context
  let output = ''
  let index = 0
  let colorOpen = false
  let smallOpen = false

  while (index < input.length) {
    // Text commands have different meanings inside math (for example \mathrm
    // and \text). Preserve the complete formula for KaTeX to interpret.
    const math = readMathSpan(input, index)
    if (math) {
      const value = math.value.startsWith('$') && !math.value.startsWith('$$') && math.value.endsWith('$') && math.value.length > 1
        ? `$${math.value.slice(1, -1).trim()}$` : math.value
      output += context.colors.math(value)
      index = math.end
      continue
    }
    if (input.startsWith('\\\\', index)) {
      output += '<br />'
      index += 2
      if (input[index] === '*') index++
      const spacing = /^\[[^\]]*\]/.exec(input.slice(index))
      if (spacing) index += spacing[0].length
      continue
    }
    const character = input[index]
    if (character === '{' && !isEscapedAt(input, index)) {
      const group = readBalancedGroup(input, index)
      if (group) {
        output += convertInlineTex(group.value, context, depth + 1)
        index = group.endIndex + 1
        continue
      }
    }
    if (character !== '\\') {
      output += character === '~' ? ' ' : character
      index += 1
      continue
    }

    const { command, nextIndex } = splitCommandArguments(input, index)
    if (!command) {
      const symbol = input[index + 1]
      if (context.literalTextSymbols && symbol && '_%&${}#'.includes(symbol)) {
        output += `&#${symbol.charCodeAt(0)};`
        index += 2
        continue
      }
      if (symbol === ' ') { output += ' '; index += 2; continue }
      output += character
      index += 1
      continue
    }

    if (command === 'framebox' || command === 'parbox') {
      const box = readTextBox(input, nextIndex, command)
      if (box) {
        const contents = convertInlineTex(command === 'parbox' ? box.body.replace(/\n\s*\n/g, '\\par ') : box.body, { ...context, literalTextSymbols: true }, depth + 1)
        const inner = box.innerPosition ? `<span class="mdtex-tex-parbox-content" style="justify-content:${box.innerPosition === 't' ? 'flex-start' : box.innerPosition === 'b' ? 'flex-end' : 'center'}"><span>${contents}</span></span>` : contents
        output += `<span class="mdtex-tex-${command}" style="${box.styles.join(';')}">${inner}</span>`
        index = box.endIndex + 1
        continue
      }
    }
    if (['centering', 'raggedleft', 'raggedright'].includes(command)) { index = nextIndex; continue }
    if (command === 'small') {
      if (!smallOpen) { output += '<span class="mdtex-tex-small">'; smallOpen = true }
      index = nextIndex
      continue
    }

    if (command === 'color' || command === 'textcolor') {
      const model = /^\[([^\]]+)\]\s*/.exec(input.slice(nextIndex))
      const colorGroup = readBalancedGroup(input, nextIndex + (model?.[0].length ?? 0))
      if (colorGroup) {
        const css = context.colors.css(colorGroup.value, model?.[1])
        if (command === 'color' && css) {
          if (colorOpen) output += '</span>'
          output += `<span style="color:${css}">`
          colorOpen = true
          index = colorGroup.endIndex + 1
          continue
        }
        const contentIndex = colorGroup.endIndex + 1 + (input.slice(colorGroup.endIndex + 1).match(/^\s*/)?.[0].length ?? 0)
        const content = command === 'textcolor' ? readBalancedGroup(input, contentIndex) : null
        if (content && css) {
          output += `<span style="color:${css}">${convertInlineTex(content.value, context, depth + 1)}</span>`
          index = content.endIndex + 1
          continue
        }
      }
    }

    const macro = context.macros.get(command)
    // Expand argument-based text macros locally, with a recursion limit. Keep
    // math untouched above so KaTeX retains its own macro and grouping rules.
    if (macro && macro.arity <= 9) {
      let cursor = nextIndex
      const args: string[] = []
      for (let argument = 0; argument < macro.arity; argument++) {
        cursor += input.slice(cursor).match(/^\s*/)?.[0].length ?? 0
        const group = readBalancedGroup(input, cursor)
        if (group) {
          args.push(group.value)
          cursor = group.endIndex + 1
        } else {
          // An undelimited TeX argument may be one character or one complete
          // control sequence. An unmatched brace is never a single token.
          if (cursor >= input.length || /[{}]/.test(input[cursor])) break
          const token = /^\\(?:[A-Za-z@]+|[^A-Za-z@])|^[\s\S]/u.exec(input.slice(cursor))
          if (!token) break
          args.push(token[0])
          cursor += token[0].length
        }
      }
      if (args.length === macro.arity) {
        const expanded = macro.body.replace(/#([1-9])/g, (token, number: string) => args[Number(number) - 1] ?? token)
        output += convertInlineTex(expanded, context, depth + 1)
        index = cursor
        continue
      }
    }

    if (command === 'label') {
      const group = readBalancedGroup(input, nextIndex)
      if (group) { index = group.endIndex + 1; continue }
    }
    if (['protect', 'relax', 'smallskip', 'medskip', 'bigskip', 'newpage', 'clearpage', 'pagebreak'].includes(command)) {
      index = nextIndex; continue
    }
    if (command === 'vspace' || command === 'hspace') {
      const group = readBalancedGroup(input, input[nextIndex] === '*' ? nextIndex + 1 : nextIndex)
      if (group) { output += ' '; index = group.endIndex + 1; continue }
    }
    if (command === 'par') { output += '<br /><br />'; index = nextIndex; continue }
    if (command === 'citeauthoryear') {
      const args: string[] = []
      let cursor = nextIndex
      for (let i = 0; i < 3; i++) {
        cursor += input.slice(cursor).match(/^\s*/)?.[0].length ?? 0
        const group = readBalancedGroup(input, cursor)
        if (!group) break
        args.push(group.value); cursor = group.endIndex + 1
      }
      if (args.length === 3) { output += `${convertInlineTex(args[1], context, depth + 1)}, ${convertInlineTex(args[2], context, depth + 1)}`; index = cursor; continue }
    }
    if (command === 'bibinfo' || command === 'bibfield') {
      const field = readBalancedGroup(input, nextIndex)
      const start = field ? field.endIndex + 1 + (input.slice(field.endIndex + 1).match(/^\s*/)?.[0].length ?? 0) : -1
      const value = readBalancedGroup(input, start)
      if (value) { output += convertInlineTex(value.value, context, depth + 1); index = value.endIndex + 1; continue }
    }
    if (command === 'BibitemOpen' || command === 'newblock') { index = nextIndex; continue }

    if (command === 'cite' || command === 'citep' || command === 'citet') {
      let cursor = nextIndex
      const notes: string[] = []
      while (input[cursor] === '[' && notes.length < 2) {
        const end = input.indexOf(']', cursor + 1)
        if (end < 0) break
        notes.push(input.slice(cursor + 1, end))
        cursor = end + 1
        while (/\s/.test(input[cursor] ?? '')) cursor++
      }
      const group = readBalancedGroup(input, cursor)
      if (group) {
        const ids = group.value
          .split(',')
          .map((entry) => entry.trim())
          .filter(Boolean)
        const resolved = ids.map(id => context.bibliographyItems.get(id))
        const citation = command === 'citet' && ids.length > 0
          ? `[@${ids.join('; @')}]{.mdtex-citet}`
          : ids.length > 0 && resolved.every(Boolean)
          ? `[${resolved.map(item => `<a href="#${item!.target}">${convertInlineTex(escapeHtml(item!.label), context, depth + 1)}</a>`).join(', ')}]`
          : ids.length > 0 ? `[@${ids.join('; @')}]` : ''
        output += `${notes.length === 2 ? `${convertInlineTex(notes[0], context, depth + 1)} ` : ''}${citation}${notes.length ? `, ${convertInlineTex(notes.at(-1)!, context, depth + 1)}` : ''}`
        index = group.endIndex + 1
        continue
      }
    }

    if (command === 'eqref' || command === 'ref' || command === 'cref' || command === 'Cref' || command === 'autoref') {
      const group = readBalancedGroup(input, nextIndex)
      if (group) {
        if ((command === 'cref' || command === 'Cref') && group.value.includes(',')) {
          output += group.value.split(',').map(label => convertInlineTex(`\\ref{${label.trim()}}`, context, depth + 1)).join(', ')
          index = group.endIndex + 1
          continue
        }
        const label = group.value.trim()
        const inferredKind = inferLabelKind(label)
        const resolvedLabel =
          command === 'eqref'
            ? getInternalLabel(labelKinds, label, 'eq')
            : labelKinds.get(label) ?? (inferredKind ? getInternalLabel(labelKinds, label, inferredKind) : null)

        if (
          resolvedLabel &&
          (resolvedLabel.kind === 'eq' || resolvedLabel.kind === 'fig' || resolvedLabel.kind === 'tbl' || resolvedLabel.kind === 'sec')
        ) {
          output += `@${resolvedLabel.kind}:${resolvedLabel.internalLabel}`
          // TeX braces terminate the key, but Markdown's @ reference syntax
          // also accepts colons, underscores and letters. Keep the following
          // source character outside the generated key without adding a space.
          const following = input[group.endIndex + 1]
          if (following && /[A-Za-z0-9:_-]/.test(following)) {
            output += `&#${following.charCodeAt(0)};`
            index = group.endIndex + 2
            continue
          }
        } else {
          output += `[ref: ${label}]`
        }
        index = group.endIndex + 1
        continue
      }
    }

    if (command === 'url') {
      const group = readBalancedGroup(input, nextIndex)
      if (group) {
        const url = group.value.trim()
        output += `[${url}](${url})`
        index = group.endIndex + 1
        continue
      }
    }

    if (command === 'href') {
      const urlGroup = readBalancedGroup(input, nextIndex)
      if (urlGroup) {
        const textGroup = readBalancedGroup(input, urlGroup.endIndex + 1)
        if (textGroup) {
          const text = convertInlineTex(textGroup.value, context, depth + 1)
          output += `[${text}](${urlGroup.value.trim()})`
          index = textGroup.endIndex + 1
          continue
        }
      }
    }

    if (command === 'noindent') {
      index = nextIndex
      continue
    }

    const group = readBalancedGroup(input, nextIndex)
    if (group) {
      const nestedValue = convertInlineTex(group.value, context, depth + 1)
      output += unwrapKnownTextCommand(command, nestedValue)
      index = group.endIndex + 1
      continue
    }

    output += `\\${command}${/[A-Za-z0-9]/.test(input[nextIndex] ?? '') ? ' ' : ''}`
    index = nextIndex
  }

  return normalizeConvertedText(output + (smallOpen ? '</span>' : '') + (colorOpen ? '</span>' : ''))
}

function normalizeEqnarrayColumns(content: string) {
  let output = ''
  let braces = 0
  let environments = 0
  let column = 0
  for (let index = 0; index < content.length; index++) {
    const character = content[index]
    if (character === '\\') {
      const environment = content.slice(index).match(/^\\(begin|end)\{[^}]+\}/)
      if (environment) {
        environments += environment[1] === 'begin' ? 1 : -1
        environments = Math.max(0, environments)
        output += environment[0]
        index += environment[0].length - 1
        continue
      }
      const next = content[index + 1]
      if (next) {
        if (next === '\\' && braces === 0 && environments === 0) column = 0
        output += character + next
        index++
        continue
      }
    }
    if (character === '{') braces++
    if (character === '}') braces = Math.max(0, braces - 1)
    if (character === '&' && braces === 0 && environments === 0) {
      column++
      // eqnarray is left & operator & right; aligned is left & operator right.
      // Apply the same rule to =, +, -, inequalities and arbitrary operators.
      output += column === 2 ? ' ' : '&'
    } else output += character
  }
  return output
}

function transformMathEnvironment(environmentName: string, rawContent: string) {
  const cleaned = rawContent
    .replace(/\\label\{[^}]+\}/g, '')
    .replace(/\\nonumber\b/g, '')
    .trim()

  if (environmentName === 'eqnarray' || environmentName === 'eqnarray*') {
    const normalizedRows = normalizeEqnarrayColumns(cleaned)
    return `\\begin{aligned}\n${normalizedRows}\n\\end{aligned}`
  }

  if (environmentName === 'align' || environmentName === 'align*') {
    return `\\begin{aligned}\n${cleaned}\n\\end{aligned}`
  }

  if (['gather', 'gather*', 'multline', 'multline*'].includes(environmentName)) {
    return `\\begin{gathered}\n${cleaned}\n\\end{gathered}`
  }

  return cleaned
}

function matchBeginEnvironment(line: string) {
  const match = line.match(/^(\s*)\\begin\{([A-Za-z*]+)\}(.*)$/)
  if (!match) {
    return null
  }

  return {
    name: match[2],
    rest: match[3].trimStart(),
  }
}

function collectEnvironment(lines: string[], startIndex: number, environmentName: string, openingLine = lines[startIndex]) {
  const content: string[] = []
  const startMatch = matchBeginEnvironment(openingLine)
  if (!startMatch) {
    return null
  }

  let depth = 1
  for (let index = startIndex; index < lines.length; index += 1) {
    const line = index === startIndex ? startMatch.rest : lines[index]
    for (const match of line.matchAll(/\\(begin|end)\{([A-Za-z*]+)\}/g)) {
      if (match[2] !== environmentName || isEscapedAt(line, match.index)) continue
      depth += match[1] === 'begin' ? 1 : -1
      if (depth === 0) {
        const before = line.slice(0, match.index).trimStart()
        if (before) content.push(before)
        return {
          content,
          endIndex: index,
          remainder: line.slice(match.index + match[0].length),
        }
      }
    }
    content.push(line)
  }

  return {
    content,
    endIndex: lines.length - 1,
    remainder: '',
  }
}

function readSectionHeading(lines: readonly string[], index: number, firstLine = lines[index]) {
  if (!/^\s*\\(?:section|subsection|subsubsection|paragraph|subparagraph)\b/.test(firstLine)) return null
  let input = firstLine
  for (let endIndex = index; endIndex < lines.length; endIndex++) {
    if (endIndex > index) input += `\n${lines[endIndex]}`
    const match = /^\s*\\(section|subsection|subsubsection|paragraph|subparagraph)(\*)?\s*(?:\[[^\]]*\]\s*)?\{/.exec(input)
    if (!match) continue
    const group = readBalancedGroup(input, match[0].length - 1)
    if (group) return { command: match[1], starred: Boolean(match[2]), title: group.value, endIndex,
      remainder: input.slice(group.endIndex + 1) }
  }
  return null
}

function collectLabelKinds(lines: string[]) {
  const labelKinds = new Map<string, InternalLabelRecord>()
  const usedInternalLabels = new Set<string>()
  const sectionCounters = [0, 0, 0]
  let currentSection: { sectionNumber: string; headingIndex: number } | null = null

  const registerLabel = (rawLabel: string, kind: LabelKind, section?: { sectionNumber: string; headingIndex: number }) => {
    const trimmed = rawLabel.trim()
    if (!trimmed || labelKinds.has(trimmed)) {
      return
    }

    labelKinds.set(trimmed, {
      kind,
      rawLabel: trimmed,
      internalLabel: ensureUniqueInternalLabel(
        usedInternalLabels,
        normalizeInternalLabel(trimmed),
      ),
      ...section,
    })
  }

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim()
    const heading = readSectionHeading(lines, index)
    if (heading) {
      const depth = ['section', 'subsection', 'subsubsection'].indexOf(heading.command)
      currentSection = null
      if (!heading.starred && depth >= 0) {
        sectionCounters[depth]++
        sectionCounters.fill(0, depth + 1)
        currentSection = { sectionNumber: sectionCounters.slice(0, depth + 1).join('.'), headingIndex: index }
        for (const match of heading.remainder.matchAll(/\\label\s*\{([^}]+)\}/g)) registerLabel(match[1], 'sec', currentSection)
      }
      index = heading.endIndex
      continue
    }
    const begin = matchBeginEnvironment(line)
    if (!begin) {
      if (currentSection) for (const match of line.matchAll(/\\label\s*\{([^}]+)\}/g)) registerLabel(match[1], 'sec', currentSection)
      continue
    }

    if (['verbatim', 'verbatim*', 'lstlisting', 'minted'].includes(begin.name)) {
      const environment = collectEnvironment(lines, index, begin.name)
      if (environment) index = environment.endIndex
      continue
    }

    if (EQUATION_ENVIRONMENTS.has(begin.name)) {
      currentSection = null
      const environment = collectEnvironment(lines, index, begin.name)
      if (environment) {
        const content = environment.content.join('\n')
        for (const match of content.matchAll(/\\label\{([^}]+)\}/g)) {
          registerLabel(match[1], 'eq')
        }
        index = environment.endIndex
      }
      continue
    }

    if (/^(?:figure|table)\*?$/.test(begin.name)) {
      currentSection = null
      const environment = collectEnvironment(lines, index, begin.name)
      if (environment) {
        const content = environment.content.join('\n')
        for (const match of content.matchAll(/\\label\{([^}]+)\}/g)) {
          registerLabel(match[1], begin.name.startsWith('figure') ? 'fig' : 'tbl')
        }
        index = environment.endIndex
      }
    }
  }

  return labelKinds
}

function buildListBlock(
  lines: string[],
  startIndex: number,
  environmentName: 'enumerate' | 'itemize',
  context: InlineTexContext,
  openingLine = lines[startIndex],
  firstSourceLine = 1,
  commentedLines: ReadonlySet<number> = new Set(),
) {
  const environment = collectEnvironment(lines, startIndex, environmentName, openingLine)
  if (!environment) {
    return null
  }

  // A flat list serializer cannot preserve nested item ownership or indentation.
  // Keep such source visible as an unsupported block rather than invent a list.
  const hasNestedList = /\\begin\{(?:itemize|enumerate|description)\}/.test(environment.content.join('\n'))
  if (hasNestedList) return { ...environment, markdown: '', unsupported: true }

  const items: string[] = []
  let currentItemLines: string[] = []
  let joinItemLine = false

  for (const [offset, rawLine] of environment.content.entries()) {
    const trimmed = rawLine.trim()
    if (!trimmed) {
      continue
    }

    const itemMatch = rawLine.trimStart().match(/^\\item\b(.*)$/)
    if (itemMatch) {
      if (currentItemLines.length > 0) {
        items.push(currentItemLines.join(''))
      }
      joinItemLine = commentedLines.has(firstSourceLine + offset)
      currentItemLines = [itemMatch[1].trimStart() + (joinItemLine ? commentTokenBoundary(rawLine) : '')]
      continue
    }

    if (currentItemLines.length > 0) {
      const separator = joinItemLine ? '' : ' '
      joinItemLine = commentedLines.has(firstSourceLine + offset)
      currentItemLines.push(`${separator}${rawLine.trimStart()}${joinItemLine ? commentTokenBoundary(rawLine) : ''}`)
    }
  }

  if (currentItemLines.length > 0) {
    items.push(currentItemLines.join(''))
  }

  return {
    markdown: items
      .map((item, index) => {
        const prefix = environmentName === 'enumerate' ? `${index + 1}.` : '-'
        return `${prefix} ${convertInlineTex(item, context)}`
      })
      .join('\n'),
    endIndex: environment.endIndex,
    remainder: environment.remainder,
    unsupported: false,
  }
}

function extractCaptionFromEnvironment(content: string) {
  return extractCommandArgument(content, 'caption')?.trim() ?? null
}

function extractLabelFromEnvironment(content: string) {
  const matches = [...content.matchAll(/\\label\{([^}]+)\}/g)]
  return matches.at(-1)?.[1]?.trim() ?? null
}

function extractLabelsFromEnvironment(content: string) {
  return [...content.matchAll(/\\label\{([^}]+)\}/g)]
    .map((match) => match[1]?.trim())
    .filter((label): label is string => Boolean(label))
}

function extractSubfigureAliases(
  content: string,
  labelKinds: Map<string, InternalLabelRecord>,
  mainRawLabel: string | null,
) {
  const aliases: FigureAlias[] = []
  const seenRawLabels = new Set<string>()

  for (const match of content.matchAll(/\\subfigure\s*\[([\s\S]*?)\]\s*\{/g)) {
    const optionBody = match[1]
    const labelMatch = optionBody.match(/\\label\{([^}]+)\}/)
    const rawLabel = labelMatch?.[1]?.trim()
    if (!rawLabel || rawLabel === mainRawLabel || seenRawLabels.has(rawLabel)) {
      continue
    }
    seenRawLabels.add(rawLabel)

    const internalLabel = getInternalLabel(labelKinds, rawLabel, 'fig').internalLabel
    if (aliases.some((entry) => entry.internalLabel === internalLabel)) {
      continue
    }

    aliases.push({
      internalLabel,
      referenceSuffix: formatSubfigureSuffix(aliases.length),
    })
  }

  for (const rawLabel of extractLabelsFromEnvironment(content)) {
    if (rawLabel === mainRawLabel || seenRawLabels.has(rawLabel)) {
      continue
    }
    seenRawLabels.add(rawLabel)

    const internalLabel = getInternalLabel(labelKinds, rawLabel, 'fig').internalLabel
    if (aliases.some((entry) => entry.internalLabel === internalLabel)) {
      continue
    }

    aliases.push({
      internalLabel,
      referenceSuffix: formatSubfigureSuffix(aliases.length),
    })
  }

  return aliases
}

function resolveGraphicPath(rawPath: string, graphicPaths: readonly string[]) {
  if (!rawPath || /^(?:[A-Za-z]:[\\/]|\/|\.{1,2}[\\/])/.test(rawPath) || rawPath.includes('/')) {
    return rawPath
  }

  const basePath = graphicPaths[0]
  if (!basePath) {
    return rawPath
  }

  return `${basePath.replace(/[\\/]+$/, '')}/${rawPath}`.replace(/\\/g, '/')
}

function buildFigureBlock(content: string, context: TexAdapterContext) {
  const includeMatches = [...content.matchAll(/\\includegraphics(?:\[([^\]]+)])?\{([^}]+)\}/g)]
  const includeMatch = includeMatches[0]
  if (!includeMatch) {
    // A figure may contain typeset text instead of an external image. Strip
    // its metadata using balanced groups, retaining the actual box content.
    let bodySource = content.replace(/^\s*\[[^\]]*\]/, '')
    const metadata = /\\(?:caption(?:\s*\[[^\]]*\])?|label)\s*\{/g
    for (let match = metadata.exec(bodySource); match; match = metadata.exec(bodySource)) {
      const group = readBalancedGroup(bodySource, match.index + match[0].length - 1)
      if (!group) return null
      bodySource = bodySource.slice(0, match.index) + bodySource.slice(group.endIndex + 1)
      metadata.lastIndex = match.index
    }
    const converted = convertInlineTex(bodySource.trim(), { ...context, literalTextSymbols: true })
    if (!/class="mdtex-tex-(?:framebox|parbox)"/.test(converted)) return null
    // Preserve the whole source block if a box or other prose command could
    // not be parsed. Math control sequences belong to KaTeX and are allowed.
    for (let index = 0; index < converted.length; index++) {
      const math = readMathSpan(converted, index)
      if (math) { index = math.end - 1; continue }
      if (converted[index] === '\\' && /[A-Za-z@]/.test(converted[index + 1] ?? '')) return null
    }
    const rawLabel = extractLabelsFromEnvironment(content)[0]
    context.anonymousTextFigureCounter = (context.anonymousTextFigureCounter ?? 0) + 1
    const label = rawLabel ? getInternalLabel(context.labelKinds, rawLabel, 'fig').internalLabel : `mdtex-text-${context.anonymousTextFigureCounter}`
    const caption = convertInlineTex(extractCaptionFromEnvironment(content) ?? 'Figure', { ...context, literalTextSymbols: true })
    const align = /\\centering\b/.test(content) ? 'center' : /\\raggedleft\b/.test(content) ? 'right' : /\\raggedright\b/.test(content) ? 'left' : 'none'
    return `<mdtex-text-figure data-label="fig:${label}" data-align="${align}" data-caption="${encodeURIComponent(caption)}" data-content="${encodeURIComponent(converted)}"></mdtex-text-figure>`
  }

  const caption = extractCaptionFromEnvironment(content) ?? 'Figure'
  const rawLabels = extractLabelsFromEnvironment(content)
  const rawLabel = rawLabels[0] ?? null
  const label = rawLabel ? getInternalLabel(context.labelKinds, rawLabel, 'fig').internalLabel : null
  const aliases = extractSubfigureAliases(content, context.labelKinds, rawLabel)
  const widthMatch = includeMatch[1]?.match(/(?:^|,)\s*width\s*=\s*([^,\]]+)/i)
  const width = convertGraphicWidthToCss(widthMatch?.[1] ?? null)
  const align = /\\centering\b/.test(content)
    ? 'center'
    : /\\raggedleft\b/.test(content)
      ? 'right'
      : /\\raggedright\b/.test(content)
        ? 'left'
        : null
  const src = context.graphics?.[includeMatch[2].trim()] ?? resolveGraphicPath(includeMatch[2].trim(), context.graphicPaths)
  const attributeTail = [
    label ? `#${`fig:${label}`}` : null,
    width ? `width=${width}` : null,
    align ? `align=${align}` : null,
    aliases.length > 0
      ? `aliases=${aliases
          .map((alias) =>
            alias.referenceSuffix
              ? `fig:${alias.internalLabel}@${alias.referenceSuffix}`
              : `fig:${alias.internalLabel}`,
          )
          .join(',')}`
      : null,
  ]
    .filter(Boolean)
    .join(' ')

  const primaryFigure = `![${convertInlineTex(caption, context)}](${src})${
    attributeTail ? `{${attributeTail}}` : ''
  }`

  if (includeMatches.length === 1) {
    return primaryFigure
  }

  const supplementalImages = includeMatches
    .slice(1)
    .map((match) => {
      const extraWidthMatch = match[1]?.match(/(?:^|,)\s*width\s*=\s*([^,\]]+)/i)
      const extraWidth = convertGraphicWidthToCss(extraWidthMatch?.[1] ?? null)
      const extraSrc = context.graphics?.[match[2].trim()] ?? resolveGraphicPath(match[2].trim(), context.graphicPaths)
      const widthAttribute = extraWidth ? ` style="max-width:100%; width:${extraWidth};"` : ''
      return `<p><img src="${extraSrc}" alt=""${widthAttribute}></p>`
    })
    .join('\n')

  return `${primaryFigure}\n${supplementalImages}`
}

function parseTabularRows(tabularContent: string, context: InlineTexContext) {
  // Spans/nested tables need a grid model; never silently flatten them.
  if (/\\(?:multirow|multicolumn)\b/.test(tabularContent) || (tabularContent.match(/\\begin\{tabular\}/g)?.length ?? 0) !== 1) return []
  const opening = /\\begin\{tabular\}\s*(?:\[[^\]]*\]\s*)?\{/.exec(tabularContent)
  if (!opening) return []
  const columns = readBalancedGroup(tabularContent, opening.index + opening[0].length - 1)
  const end = tabularContent.indexOf('\\end{tabular}', columns?.endIndex ?? 0)
  if (!columns || end < 0) return []
  const body = tabularContent.slice(columns.endIndex + 1, end)
    .replace(/\\(?:hline|toprule|midrule|bottomrule)\b(?:\[[^\]]*\])?/g, '')
    .replace(/\\cline\{[^}]*\}/g, '')
  const rows: string[][] = []
  let cells: string[] = [], cell = '', depth = 0
  const finishCell = () => { cells.push(convertInlineTex(cell.trim(), context).replace(/\|/g, '\\|')); cell = '' }
  const finishRow = () => { finishCell(); if (cells.some(Boolean)) rows.push(cells); cells = [] }
  for (let index = 0; index < body.length; index++) {
    const math = readMathSpan(body, index)
    if (math) { cell += math.value; index = math.end - 1; continue }
    if (body[index] === '\\') {
      if (body[index + 1] === '\\' && depth === 0) {
        finishRow(); index++
        const spacing = /^\*?(?:\[[^\]]*\])?/.exec(body.slice(index + 1))
        index += spacing?.[0].length ?? 0
      } else { cell += body[index] + (body[index + 1] ?? ''); index++ }
      continue
    }
    if (body[index] === '{') depth++
    if (body[index] === '}') depth--
    if (body[index] === '&' && depth === 0) finishCell()
    else cell += body[index]
  }
  if (cell.trim() || cells.length) finishRow()
  if (rows.some(row => row.length !== rows[0].length)) return []
  return rows
}

function buildTableBlock(content: string, context: TexAdapterContext) {
  const rows = parseTabularRows(content, context)
  if (rows.length === 0) {
    return null
  }

  const normalizedColumnCount = Math.max(...rows.map((row) => row.length))
  const paddedRows = rows.map((row) => [
    ...row,
    ...Array.from({ length: Math.max(0, normalizedColumnCount - row.length) }, () => ''),
  ])
  const header = paddedRows[0]
  const separator = Array.from({ length: normalizedColumnCount }, () => '---')
  const bodyRows = paddedRows.slice(1)
  const caption = extractCaptionFromEnvironment(content)
  const rawLabel = extractLabelFromEnvironment(content)
  const label = rawLabel ? getInternalLabel(context.labelKinds, rawLabel, 'tbl').internalLabel : null

  const markdownRows = [
    `| ${header.join(' | ')} |`,
    `| ${separator.join(' | ')} |`,
    ...bodyRows.map((row) => `| ${row.join(' | ')} |`),
  ]

  if (caption) {
    markdownRows.push('', `Table: ${convertInlineTex(caption, context)}${label ? ` {#tbl:${label}}` : ''}`)
  }

  return markdownRows.join('\n')
}

function buildParagraphMarkdown(
  paragraphLines: string[],
  context: InlineTexContext,
) {
  if (paragraphLines.length === 0) {
    return null
  }

  const paragraph = convertInlineTex(paragraphLines.join(''), context)
  return paragraph || null
}

function summarizeSourceLines(lines: string[], startIndex: number, endIndex: number) {
  const source = lines
    .slice(startIndex, endIndex + 1)
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' ')
  return source.replace(/\s+/g, ' ').slice(0, 120)
}

function buildRawBlockSummary(
  label: string,
  lines: string[],
  startIndex: number,
  endIndex: number,
  absoluteStartLine: number,
  absoluteEndLine: number,
) {
  const snippet = summarizeSourceLines(lines, startIndex, endIndex)
  return `${label} hidden in preview · lines ${absoluteStartLine}-${absoluteEndLine}${
    snippet ? ` · ${snippet}` : ''
  }`
}

function pushBlock(
  output: ConvertedPreviewBlock[],
  block: Omit<ConvertedPreviewBlock, 'summary'> & { summary?: string },
) {
  output.push({
    ...block,
    summary:
      block.summary ??
      `${block.kind} · lines ${block.sourceLineStart}-${block.sourceLineEnd}`,
  })
}

function convertTexBodyToBlocks(
  lines: string[],
  context: TexAdapterContext,
  title: string | null,
  sourceLineBase: number,
) {
  const output: ConvertedPreviewBlock[] = []
  const paragraphLines: string[] = []
  let paragraphStartIndex = -1
  let pendingLine: string | null = null
  let joinParagraphLine = false

  const flushParagraph = (endIndexExclusive: number) => {
    if (paragraphLines.length === 0 || paragraphStartIndex === -1) {
      paragraphLines.length = 0
      paragraphStartIndex = -1
      joinParagraphLine = false
      return
    }

    const paragraphSource = paragraphLines.join('')
    let bodyDefinition = false
    for (let cursor = 0; cursor < paragraphSource.length; cursor++) {
      const math = readMathSpan(paragraphSource, cursor)
      if (math) { cursor = math.end - 1; continue }
      if (paragraphSource[cursor] === '\\' && !isEscapedAt(paragraphSource, cursor) && /^\\(?:def|gdef|edef|xdef)\b/.test(paragraphSource.slice(cursor))) {
        bodyDefinition = true
        break
      }
    }
    const markdown = bodyDefinition ? buildSourceFallback(paragraphSource, 'macro-definition') : buildParagraphMarkdown(paragraphLines, context)
    if (markdown) {
      const sourceLineStart = sourceLineBase + paragraphStartIndex
      const sourceLineEnd = sourceLineBase + Math.max(paragraphStartIndex, endIndexExclusive - 1)
      pushBlock(output, {
        kind: bodyDefinition ? 'raw' : 'paragraph',
        sourceLineStart,
        sourceLineEnd,
        summary: `Paragraph · lines ${sourceLineStart}-${sourceLineEnd}`,
        markdown,
        ...(bodyDefinition ? { unsupported: true, environment: 'macro-definition' } : {}),
      })
    }
    paragraphLines.length = 0
    paragraphStartIndex = -1
    joinParagraphLine = false
  }

  if (title) {
    pushBlock(output, {
      kind: 'heading',
      sourceLineStart: Math.max(1, sourceLineBase - 1),
      sourceLineEnd: Math.max(1, sourceLineBase - 1),
      summary: 'Document title',
      markdown: `# ${convertInlineTex(title, context)}`,
    })
  }

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = pendingLine ?? lines[index]
    pendingLine = null
    const finishEnvironment = (environment: { endIndex: number; remainder: string }) => {
      index = environment.endIndex
      if (environment.remainder.trim()) {
        pendingLine = environment.remainder
        index--
      }
    }
    const trimmed = rawLine.trim()

    if (!trimmed) {
      if (context.commentedLines.has(sourceLineBase + index)) continue
      const pendingParagraph = paragraphLines.join('')
      if (/\\(?:framebox|parbox)\b/.test(pendingParagraph)) {
        let openGroups = 0
        for (let cursor = 0; cursor < pendingParagraph.length; cursor++) {
          if (isEscapedAt(pendingParagraph, cursor)) continue
          if (pendingParagraph[cursor] === '{') openGroups++
          if (pendingParagraph[cursor] === '}') openGroups--
        }
        if (openGroups > 0) { paragraphLines.push('\n\n'); continue }
      }
      flushParagraph(index)
      continue
    }

    const begin = matchBeginEnvironment(trimmed)
    if (begin) {
      flushParagraph(index)

      if (EQUATION_ENVIRONMENTS.has(begin.name)) {
        const environment = collectEnvironment(lines, index, begin.name, rawLine)
        if (!environment) {
          continue
        }
        const content = joinTexLines(environment.content, sourceLineBase + index, context.commentedLines)
        const rawLabel = extractLabelFromEnvironment(content)
        const label = rawLabel ? getInternalLabel(context.labelKinds, rawLabel, 'eq').internalLabel : null
        const body = context.colors.math(transformMathEnvironment(begin.name, content))
        const sourceLineStart = sourceLineBase + index
        const sourceLineEnd = sourceLineBase + environment.endIndex
        const labels = extractLabelsFromEnvironment(content)
        if (labels.length > 1) context.diagnostics.push({
          severity: 'warning', line: sourceLineStart,
          message: `TeX compatibility: ${begin.name} has multiple labels, but this preview retains only the last label; earlier row references and equation numbers are not faithful to LaTeX.`,
        })
        if (begin.name.endsWith('*') || /\\(?:nonumber|notag|tag)\b/.test(content)) context.diagnostics.push({
          severity: 'warning', line: sourceLineStart,
          message: 'TeX compatibility: starred, suppressed, or custom equation numbering is not fully represented; preview equation numbers may differ from LaTeX.',
        })
        else if (!rawLabel || /^(?:align|gather|eqnarray)$/.test(begin.name)) context.diagnostics.push({
          severity: 'warning', line: sourceLineStart,
          message: 'TeX compatibility: this preview numbers labelled equation blocks only; unlabelled equations and per-row numbering can change this and subsequent numbers compared with LaTeX.',
        })
        pushBlock(output, {
          kind: 'equation',
          sourceLineStart,
          sourceLineEnd,
          summary: `Equation · lines ${sourceLineStart}-${sourceLineEnd}`,
          markdown: ['$$', body, label ? `$$ {#eq:${label}}` : '$$'].join('\n'),
        })
        finishEnvironment(environment)
        continue
      }

      if (begin.name === 'figure' || begin.name === 'figure*') {
        const environment = collectEnvironment(lines, index, begin.name, rawLine)
        if (!environment) {
          continue
        }

        const figureBlock = buildFigureBlock(joinTexLines(environment.content, sourceLineBase + index, context.commentedLines), context)
        const sourceLineStart = sourceLineBase + index
        const sourceLineEnd = sourceLineBase + environment.endIndex
        if (figureBlock) {
          pushBlock(output, {
            kind: 'figure',
            sourceLineStart,
            sourceLineEnd,
            summary: `Figure · lines ${sourceLineStart}-${sourceLineEnd}`,
            markdown: figureBlock,
          })
        } else {
          context.diagnostics.push({
            severity: 'warning',
            line: sourceLineBase + index,
            message: 'A figure needs supported \\includegraphics or fully translatable \\framebox/\\parbox content; original source is retained.',
          })
          pushBlock(output, {
            kind: 'raw',
            sourceLineStart,
            sourceLineEnd,
            summary: buildRawBlockSummary(
              `Figure environment \\begin{${begin.name}}`,
              lines,
              index,
              environment.endIndex,
              sourceLineStart,
              sourceLineEnd,
            ),
            markdown: buildRawBlockMarkdown(
              buildRawBlockSummary(
                `Figure environment \\begin{${begin.name}}`,
                lines,
                index,
                environment.endIndex,
                sourceLineStart,
                sourceLineEnd,
              ),
            ),
            unsupported: true,
            environment: begin.name,
          })
        }
        finishEnvironment(environment)
        continue
      }

      if (begin.name === 'table' || begin.name === 'table*') {
        const environment = collectEnvironment(lines, index, begin.name, rawLine)
        if (!environment) {
          continue
        }

        const tableBlock = buildTableBlock(joinTexLines(environment.content, sourceLineBase + index, context.commentedLines), context)
        const sourceLineStart = sourceLineBase + index
        const sourceLineEnd = sourceLineBase + environment.endIndex
        if (tableBlock) {
          pushBlock(output, {
            kind: 'table',
            sourceLineStart,
            sourceLineEnd,
            summary: `Table · lines ${sourceLineStart}-${sourceLineEnd}`,
            markdown: tableBlock,
          })
        } else {
          context.diagnostics.push({
            severity: 'warning',
            line: sourceLineBase + index,
            message: 'Skipped a table environment because its tabular body could not be translated yet.',
          })
          const summary = buildRawBlockSummary(
            `Table environment \\begin{${begin.name}}`,
            lines,
            index,
            environment.endIndex,
            sourceLineStart,
            sourceLineEnd,
          )
          pushBlock(output, {
            kind: 'raw',
            sourceLineStart,
            sourceLineEnd,
            summary,
            markdown: buildRawBlockMarkdown(summary),
            unsupported: true,
            environment: begin.name,
          })
        }
        finishEnvironment(environment)
        continue
      }

      if (begin.name === 'enumerate' || begin.name === 'itemize') {
        const listBlock = buildListBlock(lines, index, begin.name, context, rawLine, sourceLineBase + index, context.commentedLines)
        if (listBlock) {
          const sourceLineStart = sourceLineBase + index
          const sourceLineEnd = sourceLineBase + listBlock.endIndex
          const summary = `Nested LaTeX list is not translated yet · lines ${sourceLineStart}-${sourceLineEnd}`
          if (listBlock.unsupported) context.diagnostics.push({
            severity: 'warning', line: sourceLineStart,
            message: 'Nested LaTeX lists are not translated yet; this block is shown as raw source instead of a flattened list.',
          })
          pushBlock(output, {
            kind: listBlock.unsupported ? 'raw' : 'list',
            sourceLineStart,
            sourceLineEnd,
            summary: listBlock.unsupported ? summary : `${begin.name} list · lines ${sourceLineStart}-${sourceLineEnd}`,
            markdown: listBlock.unsupported ? buildRawBlockMarkdown(summary) : listBlock.markdown,
            unsupported: listBlock.unsupported,
            environment: begin.name,
          })
          finishEnvironment(listBlock)
        }
        continue
      }

      if (begin.name === 'thebibliography') {
        const environment = collectEnvironment(lines, index, begin.name, rawLine)
        if (!environment) continue
        const content = environment.content.join('\n').replace(/^\s*\{[^}]*\}/, '')
        const matches = [...content.matchAll(/\\bibitem\s*(?:\[([^\]]*)\]\s*)?\{([^}]+)\}/g)]
        const entries = matches.map((match, i) => {
          const item = context.bibliographyItems.get(match[2].trim())
          const text = content.slice(match.index + match[0].length, matches[i + 1]?.index ?? content.length)
            .replace(/\\(?:newblock|bibAnnoteFile|bibAnnote)\b/g, '')
          return `<span id="${item?.target ?? `tex-bib-${i}`}" class="mdtex-tex-bibitem"></span>[${convertInlineTex(escapeHtml(item?.label ?? String(i + 1)), context)}] ${convertInlineTex(text, context)}`
        })
        if (entries.length) pushBlock(output, { kind: 'paragraph', sourceLineStart: sourceLineBase + index,
          sourceLineEnd: sourceLineBase + environment.endIndex, environment: begin.name,
          markdown: `## References\n\n${entries.join('\n\n')}` })
        else pushBlock(output, { kind: 'raw', sourceLineStart: sourceLineBase + index, sourceLineEnd: sourceLineBase + environment.endIndex,
          markdown: '', unsupported: true, environment: begin.name })
        finishEnvironment(environment)
        continue
      }

      if (context.statementEnvironments.has(begin.name) || ['proof', 'subequations', 'center'].includes(begin.name)) {
        const environment = collectEnvironment(lines, index, begin.name, rawLine)
        if (!environment) continue
        const statement = context.statementEnvironments.get(begin.name)
        const content = [...environment.content]
        const option = /^\s*\[([^\]]*)\]/.exec(content[0] ?? '')
        if (option) content[0] = content[0].slice(option[0].length)
        const title = statement ?? (begin.name === 'proof' ? 'Proof' : '')
        const heading = title ? `**${convertInlineTex(title, context)}${option ? ` (${convertInlineTex(option[1], context)})` : ''}.**\n\n` : ''
        const nested = convertTexBodyToBlocks(content, context, null, sourceLineBase + index)
        pushBlock(output, { kind: 'paragraph', sourceLineStart: sourceLineBase + index,
          sourceLineEnd: sourceLineBase + environment.endIndex, environment: begin.name,
          markdown: heading + nested.map(block => block.markdown).join('\n\n') })
        if (statement || begin.name === 'subequations') context.diagnostics.push({ severity: 'warning',
          line: sourceLineBase + index, code: 'TEX_NUMBERING_SIMPLIFIED', construct: begin.name, fallback: 'simplified',
          message: `${begin.name}: content is preserved, but theorem/subequation counter formatting is not reproduced.` })
        finishEnvironment(environment)
        continue
      }

      if (begin.name === 'quote' || begin.name === 'verbatim') {
        const environment = collectEnvironment(lines, index, begin.name, rawLine)
        if (!environment) continue
        const content = environment.content.join('\n').replace(/^\n/, '')
        const markdown = begin.name === 'quote'
          ? convertTexBodyToBlocks(environment.content, context, null, sourceLineBase + index)
            .map(block => block.markdown).join('\n\n').split('\n').map(line => `> ${line}`).join('\n')
          : `<pre><code>${content.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</code></pre>`
        pushBlock(output, {
          kind: 'paragraph', sourceLineStart: sourceLineBase + index,
          sourceLineEnd: sourceLineBase + environment.endIndex,
          summary: `${begin.name} · line ${sourceLineBase + index}`, markdown,
        })
        finishEnvironment(environment)
        continue
      }

      if (begin.name === 'abstract') {
        const environment = collectEnvironment(lines, index, begin.name, rawLine)
        if (!environment) {
          continue
        }
        const abstractText = convertInlineTex(joinTexLines(environment.content, sourceLineBase + index, context.commentedLines, ' '), context)
        const sourceLineStart = sourceLineBase + index
        const sourceLineEnd = sourceLineBase + environment.endIndex
        pushBlock(output, {
          kind: 'abstract',
          sourceLineStart,
          sourceLineEnd,
          summary: `Abstract · lines ${sourceLineStart}-${sourceLineEnd}`,
          markdown: ['## Abstract', '', abstractText].join('\n'),
        })
        finishEnvironment(environment)
        continue
      }

      if (begin.name === 'acknowledgments' || begin.name === 'acknowledgements') {
        const environment = collectEnvironment(lines, index, begin.name, rawLine)
        if (!environment) {
          continue
        }
        const acknowledgementText = convertInlineTex(
          joinTexLines(environment.content, sourceLineBase + index, context.commentedLines, ' '),
          context,
        )
        const sourceLineStart = sourceLineBase + index
        const sourceLineEnd = sourceLineBase + environment.endIndex
        pushBlock(output, {
          kind: 'acknowledgments',
          sourceLineStart,
          sourceLineEnd,
          summary: `Acknowledgments · lines ${sourceLineStart}-${sourceLineEnd}`,
          markdown: ['## Acknowledgments', '', acknowledgementText].join('\n'),
        })
        finishEnvironment(environment)
        continue
      }

      context.diagnostics.push({
        severity: 'warning',
        line: sourceLineBase + index,
        message: `Unsupported LaTeX environment \\begin{${begin.name}} is shown as source in the preview.`,
      })
      const environment = collectEnvironment(lines, index, begin.name, rawLine)
      if (environment) {
        const sourceLineStart = sourceLineBase + index
        const sourceLineEnd = sourceLineBase + environment.endIndex
        const summary = buildRawBlockSummary(
          `Unsupported LaTeX environment \\begin{${begin.name}}`,
          lines,
          index,
          environment.endIndex,
          sourceLineStart,
          sourceLineEnd,
        )
        pushBlock(output, {
          kind: 'raw',
          sourceLineStart,
          sourceLineEnd,
          summary,
          markdown: buildRawBlockMarkdown(summary),
          unsupported: true,
          environment: begin.name,
        })
        finishEnvironment(environment)
      }
      continue
    }

    if (/^\\noindent\s*\\rule\{\\linewidth\}\{0\.4pt\}$/.test(trimmed)) {
      flushParagraph(index)
      pushBlock(output, {
        kind: 'paragraph', sourceLineStart: sourceLineBase + index,
        sourceLineEnd: sourceLineBase + index, summary: 'Horizontal rule', markdown: '***',
      })
      continue
    }

    const headingMatch = readSectionHeading(lines, index, rawLine)
    if (headingMatch) {
      flushParagraph(index)
      const level = ['section', 'subsection', 'subsubsection', 'paragraph', 'subparagraph'].indexOf(headingMatch.command) + 2
      const sourceLineStart = sourceLineBase + index
      const markers = [...context.labelKinds.values()].filter(label => label.kind === 'sec' && label.headingIndex === index)
        .map(label => `<mdtex-section data-label="sec:${label.internalLabel}" data-number="${label.sectionNumber}"></mdtex-section>`).join('\n')
      pushBlock(output, {
        kind: 'heading',
        sourceLineStart,
        sourceLineEnd: sourceLineBase + headingMatch.endIndex,
        summary: `Heading · line ${sourceLineStart}`,
        markdown: `${markers ? `${markers}\n` : ''}${'#'.repeat(level)} ${convertInlineTex(headingMatch.title, context)}`,
      })
      index = headingMatch.endIndex
      const remainder = headingMatch.remainder.replace(/\\label\s*\{[^}]+\}/g, '').trim()
      if (remainder) { pendingLine = remainder; index-- }
      continue
    }

    if (
      /^\s*\\(?:label|maketitle|tableofcontents|title|author|affiliation|email)\b/.test(trimmed) ||
      /^\s*\\bibliographystyle\b/.test(trimmed) ||
      /^\s*\\bibliography\b/.test(trimmed)
    ) {
      flushParagraph(index)
      continue
    }

    if (WRITING_BLOCK_BOUNDARIES.some((matcher) => matcher.test(trimmed))) {
      flushParagraph(index)
      context.diagnostics.push({
        severity: 'warning',
        line: sourceLineBase + index,
        message: `Skipped unsupported LaTeX command \`${trimmed.slice(0, 40)}\` in the rendered preview.`,
      })
      const sourceLine = sourceLineBase + index
      const summary = `Unsupported LaTeX command hidden in preview · line ${sourceLine} · ${trimmed.slice(0, 80)}`
      pushBlock(output, {
        kind: 'raw',
        sourceLineStart: sourceLine,
        sourceLineEnd: sourceLine,
        summary,
        markdown: buildRawBlockMarkdown(summary),
        unsupported: true,
      })
      continue
    }

    if (paragraphStartIndex === -1) {
      paragraphStartIndex = index
    }
    const separator = paragraphLines.length && !joinParagraphLine ? ' ' : ''
    joinParagraphLine = context.commentedLines.has(sourceLineBase + index)
    paragraphLines.push(`${separator}${rawLine.trimStart()}${joinParagraphLine ? commentTokenBoundary(rawLine) : ''}`)
  }

  flushParagraph(lines.length)
  for (const block of output) {
    if (block.unsupported) block.markdown = buildSourceFallback(lines.slice(block.sourceLineStart - sourceLineBase, block.sourceLineEnd - sourceLineBase + 1).join('\n'), block.environment)
  }
  return output
}

function buildAnchoredBody(blocks: readonly CompatibilityDebugBlock[]) {
  return blocks
    .filter(block => block.environment !== 'preamble' && block.environment !== 'trailer')
    .map(
      (block) =>
        `<mdtex-anchor data-source-anchor="${block.id}" data-kind="${block.kind}" data-source-start="${block.sourceLineStart}" data-source-end="${block.sourceLineEnd}"></mdtex-anchor>\n${block.markdown}`,
    )
    .join('\n\n')
    .trim()
}

export function parseTexDocumentSource(source: string, options: { graphics?: Record<string, string> } = {}): ParsedDocumentSource {
  const diagnostics: MetadataDiagnostic[] = []
  const originalLines = source.split(/\r?\n/)
  const comments = maskTexCommentEnvironments(source)
  if (comments.unclosedLine !== null) diagnostics.push({ severity: 'warning', code: 'TEX_UNCLOSED_COMMENT',
    line: comments.unclosedLine, construct: 'comment', message: 'Unclosed comment environment; remaining text is excluded from the preview.' })
  let inVerbatim = false
  const strippedLines = comments.lines.map(line => {
    if (inVerbatim) {
      if (/^\s*\\end\{verbatim\}/.test(line)) inVerbatim = false
      return line
    }
    const stripped = stripTexComment(line)
    if (/^\s*\\begin\{verbatim\}/.test(stripped)) inVerbatim = true
    return stripped
  })
  const commentedLines = new Set(strippedLines.flatMap((line, index) => line.length < originalLines[index].length ? [index + 1] : []))
  const beginDocumentIndex = strippedLines.findIndex((line) => /^\s*\\begin\{document\}/.test(line))
  const endDocumentIndex = strippedLines.findIndex((line) => /^\s*\\end\{document\}/.test(line))
  const preambleLines = beginDocumentIndex === -1 ? [] : strippedLines.slice(0, beginDocumentIndex)
  const rawBodyLines =
    beginDocumentIndex === -1
      ? strippedLines
      : strippedLines.slice(beginDocumentIndex + 1, endDocumentIndex === -1 ? undefined : endDocumentIndex)

  if (beginDocumentIndex === -1) {
    diagnostics.push({
      severity: 'warning',
      line: 1,
      message: 'No \\begin{document} block was found. MDTeX is rendering the full .tex file as body content.',
    })
  }

  const preambleSource = joinTexLines(preambleLines, 1, commentedLines)
  const activeSource = strippedLines.join('\n')
  const macroDefinitions = collectMacroDefinitions(preambleSource, diagnostics)
  const colors = new TexColors(preambleSource)
  const katexMacros = buildKatexMacros(macroDefinitions.map(macro => ({ ...macro, body: colors.math(macro.body, true) })))
  const graphicPaths = collectGraphicPaths(preambleSource)
  const title =
    extractSingleLineCommandArgument(preambleSource, 'title') ??
    extractSingleLineCommandArgument(activeSource, 'title')
  const labelKinds = collectLabelKinds(rawBodyLines)
  const bibliographyItems = new Map<string, { label: string; target: string }>()
  for (const match of rawBodyLines.join('\n').matchAll(/\\bibitem\s*(?:\[([^\]]*)\]\s*)?\{([^}]+)\}/g)) {
    const key = match[2].trim()
    if (!bibliographyItems.has(key)) bibliographyItems.set(key, { label: match[1] ?? String(bibliographyItems.size + 1), target: `tex-bib-${bibliographyItems.size + 1}` })
  }
  const inlineContext: InlineTexContext = { labelKinds, colors, bibliographyItems, macros: new Map(macroDefinitions.map(macro => [macro.name, macro])) }

  const bibliographyMatches = [...activeSource.matchAll(/\\bibliography\s*\{([^}]+)\}/g)]
  const bibliographyTargets = bibliographyMatches.flatMap((match) =>
    match[1]
      .split(',')
      .map((entry) => normalizeBibliographyTarget(entry))
      .filter((entry): entry is string => Boolean(entry)),
  )
  const bibliographyLine =
    bibliographyMatches[0] && typeof bibliographyMatches[0].index === 'number'
      ? activeSource.slice(0, bibliographyMatches[0].index).split(/\r?\n/).length
      : beginDocumentIndex + 1

  const bodySourceLineBase = beginDocumentIndex === -1 ? 1 : beginDocumentIndex + 2
  const statementEnvironments = new Map<string, string>([['theorem', 'Theorem'], ['lemma', 'Lemma'], ['proposition', 'Proposition'],
    ['corollary', 'Corollary'], ['definition', 'Definition'], ['remark', 'Remark'], ['example', 'Example'], ['conjecture', 'Conjecture']])
  for (const match of preambleSource.matchAll(/\\newtheorem\*?\s*\{([^}]+)\}\s*(?:\[[^\]]*\]\s*)?\{([^}]+)\}/g)) {
    statementEnvironments.set(match[1], match[2])
  }
  const convertedBlocks = convertTexBodyToBlocks(rawBodyLines, {
    diagnostics,
    graphicPaths,
    katexMacros,
    ...inlineContext,
    commentedLines,
    statementEnvironments,
    graphics: options.graphics,
  }, title, bodySourceLineBase)

  // The generated title is displayed before the body but belongs to the actual
  // title declaration, which may span lines or live inside the preamble.
  const uncommentedSource = strippedLines.join('\n')
  const titleCommand = /\\title\s*\{/.exec(uncommentedSource)
  if (titleCommand) {
    const opening = titleCommand.index + titleCommand[0].lastIndexOf('{')
    const group = readBalancedGroup(uncommentedSource, opening)
    const titleBlock = convertedBlocks.find(block => block.summary === 'Document title')
    if (group && titleBlock) {
      titleBlock.sourceLineStart = uncommentedSource.slice(0, titleCommand.index).split('\n').length
      titleBlock.sourceLineEnd = uncommentedSource.slice(0, group.endIndex).split('\n').length
    }
  }

  const compatibilityBlocks: CompatibilityDebugBlock[] = []

  if (beginDocumentIndex > 0) {
    const preambleSummary = buildRawBlockSummary(
      'LaTeX preamble',
      strippedLines,
      0,
      beginDocumentIndex,
      1,
      beginDocumentIndex + 1,
    )
    compatibilityBlocks.push({
      id: buildPreviewAnchorId(compatibilityBlocks.length, 'raw', 1),
      kind: 'raw',
      sourceLineStart: 1,
      sourceLineEnd: beginDocumentIndex + 1,
      summary: preambleSummary,
      markdown: buildRawBlockMarkdown(preambleSummary),
      unsupported: true,
      environment: 'preamble',
    })
  }

  for (const block of convertedBlocks) {
    compatibilityBlocks.push({
      id: buildPreviewAnchorId(
        compatibilityBlocks.length,
        block.kind,
        block.sourceLineStart,
      ),
      ...block,
    })
  }

  if (endDocumentIndex !== -1 && endDocumentIndex < strippedLines.length - 1) {
    const trailerSummary = buildRawBlockSummary(
      'TeX content after \\end{document}',
      strippedLines,
      endDocumentIndex + 1,
      strippedLines.length - 1,
      endDocumentIndex + 2,
      strippedLines.length,
    )
    compatibilityBlocks.push({
      id: buildPreviewAnchorId(
        compatibilityBlocks.length,
        'raw',
        endDocumentIndex + 2,
      ),
      kind: 'raw',
      sourceLineStart: endDocumentIndex + 2,
      sourceLineEnd: strippedLines.length,
      summary: trailerSummary,
      markdown: buildRawBlockMarkdown(trailerSummary),
      unsupported: true,
      environment: 'trailer',
    })
  }

  // Keep unsupported body content inspectable in the actual preview. A terse
  // debug summary is not a substitute for the scientific content it contains.
  for (const block of compatibilityBlocks) {
    if (block.unsupported && block.environment !== 'preamble' && block.environment !== 'trailer') {
      const raw = originalLines.slice(block.sourceLineStart - 1, block.sourceLineEnd).join('\n')
      block.markdown = buildSourceFallback(raw, block.environment)
      diagnostics.push({ severity: 'warning', line: block.sourceLineStart, code: 'TEX_UNSUPPORTED_STRUCTURE',
        construct: block.environment ?? 'command', fallback: 'source',
        message: `Untranslated ${block.environment ?? 'command'}; original source is shown in the preview.` })
    }
    if (block.kind === 'paragraph' || block.kind === 'heading' || block.kind === 'abstract') {
      let prose = ''
      for (let i = 0; i < block.markdown.length; i++) {
        const math = readMathSpan(block.markdown, i)
        if (math) { i = math.end - 1; continue }
        prose += block.markdown[i]
      }
      for (const command of new Set([...prose.matchAll(/\\([A-Za-z@]+)/g)].map(match => match[1]))) {
        diagnostics.push({ severity: 'warning', line: block.sourceLineStart, code: 'TEX_UNRESOLVED_COMMAND',
          construct: command, fallback: 'source', message: `Untranslated \\${command} remains in this text block.` })
      }
      if (/\[ref:/.test(prose)) diagnostics.push({ severity: 'warning', line: block.sourceLineStart,
        code: 'TEX_UNRESOLVED_REFERENCE', construct: 'ref', fallback: 'source', message: 'A reference target could not be resolved.' })
    }
  }
  for (const diagnostic of diagnostics) diagnostic.code ??= 'TEX_COMPATIBILITY_WARNING'
  const body = buildAnchoredBody(compatibilityBlocks)

  return {
    body,
    bodyLineOffset: beginDocumentIndex === -1 ? 0 : beginDocumentIndex + 1,
    metadata: {
      bibliography: [...new Set(bibliographyTargets)],
      csl: null,
      citationStyle: null,
      suppressBibliography: false,
      title: title ? convertInlineTex(title, inlineContext) : null,
    },
    diagnostics,
    sourceFormat: 'tex',
    katexMacros,
    previewAnchors: compatibilityBlocks.map((block) => ({
      id: block.id,
      kind: block.kind,
      sourceLineStart: block.sourceLineStart,
      sourceLineEnd: block.sourceLineEnd,
      summary: block.summary,
    })),
    compatibilityDebug: {
      translatedBody: compatibilityBlocks.map((block) => block.markdown).join('\n\n').trim(),
      blocks: compatibilityBlocks,
      macroNames: Object.keys(katexMacros).sort(),
      normalizedLabels: [...labelKinds.values()].map((record) => ({
        kind: record.kind,
        rawLabel: record.rawLabel,
        internalLabel: record.internalLabel,
      })),
    },
    metadataLineHints: {
      bibliography: bibliographyLine || 1,
      csl: 1,
      citationStyle: 1,
    },
  }
}
