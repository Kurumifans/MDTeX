// The comment package discards arbitrary lines up to the first standalone end
// marker. Do not interpret commands, braces, percent signs or nested begins in it.
export function maskTexCommentEnvironments(source: string) {
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  let openingLine: number | null = null
  let literal: string | null = null
  const excludedLines = new Set<number>()
  const masked = lines.map((line, index) => {
    if (openingLine !== null) {
      excludedLines.add(index)
      if (/^\s*(?:\\end\s*\{comment\}|\\endcomment)\s*(?:%.*)?$/.test(line)) openingLine = null
      return ''
    }
    if (literal) {
      if (line.trim().startsWith(`\\end{${literal}}`)) literal = null
      return line
    }
    const literalStart = /^\s*\\begin\{(verbatim\*?|lstlisting|minted)\}/.exec(line)
    if (literalStart) { literal = literalStart[1]; return line }
    if (/^\s*(?:\\begin\s*\{comment\}|\\comment)\s*(?:%.*)?$/.test(line)) {
      openingLine = index + 1
      excludedLines.add(index)
      return ''
    }
    return line
  })
  return { lines: masked, unclosedLine: openingLine, excludedLines }
}
