const FENCE_RE = /^\s*(```|~~~)/
const BRACKET_BLOCK_OPEN_RE = /^(\s*)\\\[\s*$/
const BRACKET_BLOCK_CLOSE_RE =
  /^(\s*)\\\]\s*(\{#(?:eq:[A-Za-z0-9][A-Za-z0-9:_-]*)\})?\s*$/
const SINGLE_LINE_BRACKET_BLOCK_RE =
  /^(\s*)\\\[\s*(.+?)\s*\\\]\s*(\{#(?:eq:[A-Za-z0-9][A-Za-z0-9:_-]*)\})?\s*$/

function splitInlineCodeSegments(line: string) {
  return line.split(/(`[^`]*`)/g)
}

function isEscaped(value: string, index: number) {
  let slashCount = 0

  for (let cursor = index - 1; cursor >= 0 && value[cursor] === '\\'; cursor -= 1) {
    slashCount += 1
  }

  return slashCount % 2 === 1
}

export function normalizeInlineTexMathDelimiters(line: string) {
  const segments = splitInlineCodeSegments(line)

  return segments
    .map((segment) => {
      const isCode = segment.startsWith('`') && segment.endsWith('`')
      if (isCode) {
        return segment
      }

      let output = ''
      let cursor = 0

      while (cursor < segment.length) {
        if (
          segment[cursor] === '\\' &&
          segment[cursor + 1] === '(' &&
          !isEscaped(segment, cursor)
        ) {
          let closing = cursor + 2

          while (closing < segment.length - 1) {
            if (
              segment[closing] === '\\' &&
              segment[closing + 1] === ')' &&
              !isEscaped(segment, closing)
            ) {
              output += `$${segment.slice(cursor + 2, closing)}$`
              cursor = closing + 2
              break
            }

            closing += 1
          }

          if (closing < segment.length - 1) {
            continue
          }
        }

        output += segment[cursor]
        cursor += 1
      }

      return output
    })
    .join('')
}

type SourceLine = {
  text: string
  breakText: string
}

function splitSourceWithLineBreaks(source: string) {
  const lines: SourceLine[] = []
  let cursor = 0

  for (const match of source.matchAll(/\r?\n/g)) {
    const end = match.index ?? cursor
    lines.push({
      text: source.slice(cursor, end),
      breakText: match[0],
    })
    cursor = end + match[0].length
  }

  lines.push({
    text: source.slice(cursor),
    breakText: '',
  })

  return lines
}

export function normalizeTexMathDelimiters(source: string) {
  const lines = splitSourceWithLineBreaks(source)
  let inFence = false

  return lines
    .map(({ text, breakText }) => {
      if (FENCE_RE.test(text)) {
        inFence = !inFence
        return `${text}${breakText}`
      }

      if (inFence) {
        return `${text}${breakText}`
      }

      const singleLineMatch = text.match(SINGLE_LINE_BRACKET_BLOCK_RE)
      if (singleLineMatch) {
        const [, indent, content, label = ''] = singleLineMatch
        const labelSuffix = label ? ` ${label}` : ''
        return `${indent}$$ ${content.trim()} $$${labelSuffix}${breakText}`
      }

      const blockOpenMatch = text.match(BRACKET_BLOCK_OPEN_RE)
      if (blockOpenMatch) {
        return `${blockOpenMatch[1]}$$${breakText}`
      }

      const blockCloseMatch = text.match(BRACKET_BLOCK_CLOSE_RE)
      if (blockCloseMatch) {
        const labelSuffix = blockCloseMatch[2] ? ` ${blockCloseMatch[2]}` : ''
        return `${blockCloseMatch[1]}$$${labelSuffix}${breakText}`
      }

      return `${normalizeInlineTexMathDelimiters(text)}${breakText}`
    })
    .join('')
}
