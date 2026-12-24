import { Edit } from 'web-tree-sitter'
import type { Parser, Tree } from 'web-tree-sitter'
export type Patch = { from: number; to: number; insert: string }
export type Request =
  | { epoch: number; version: number; full: string }
  | { epoch: number; version: number; base: number; changes: Patch[] }
function point(text: string, i: number) {
  const prefix = text.slice(0, i)
  return { row: prefix.split('\n').length - 1, column: i - prefix.lastIndexOf('\n') - 1 }
}
// The grammar treats "_" in a literal label as a math subscript. Only the
// parser sees this equally long spelling. Source slices remain authoritative.
function grammarText(text: string) {
  return text.includes('_') ? text.replace(/\\(?:label|(?:eq|auto|page|name|[cC])?ref)\*?\s*\{[^{}\\%\r\n]*\}/g, arg => arg.replaceAll('_','-')) : text
}
export class SyntaxBuffer {
  parser: Parser
  tree: Tree | null = null
  version = -1
  epoch = -1
  source = ''
  private parsed = ''
  constructor(parser: Parser) {
    this.parser = parser
  }
  close() {
    this.tree?.delete()
    this.tree = null
    this.parsed = ''
  }
  update(r: Request) {
    if (r.epoch < this.epoch || (r.epoch === this.epoch && r.version < this.version)) return null
    let text = this.source, edited = this.parsed
    if ('full' in r) {
      this.close()
      text = r.full
    } else {
      if (!this.tree || r.epoch !== this.epoch || r.base !== this.version || r.version <= r.base)
        return null
      let limit = text.length
      for (const { from, to, insert } of [...r.changes].reverse()) {
        if (from < 0 || to < from || to > limit) {
          this.close()
          return null
        }
        const next = text.slice(0, from) + insert + text.slice(to)
        this.tree.edit(
          new Edit({
            startIndex: from,
            oldEndIndex: to,
            newEndIndex: from + insert.length,
            startPosition: point(text, from),
            oldEndPosition: point(text, to),
            newEndPosition: point(next, from + insert.length),
          }),
        )
        edited = edited === text ? next : edited.slice(0, from) + insert + edited.slice(to)
        text = next
        limit = from
      }
    }
    const input = grammarText(text)
    // Changing a delimiter can reclassify underscores outside the edit.
    // Invalidate the affected span before reusing the incremental tree.
    if (this.tree && edited !== input) {
      let from = 0, end = text.length
      while (edited[from] === input[from] && from < end) from++
      while (end > from && edited[end - 1] === input[end - 1]) end--
      const pos = point(text, end)
      this.tree.edit(new Edit({startIndex:from, oldEndIndex:end, newEndIndex:end,
        startPosition:point(text,from), oldEndPosition:pos, newEndPosition:pos}))
    }
    const tree = this.parser.parse(input, this.tree)
    this.close()
    if (!tree) throw Error('语法解析中止')
    this.tree = tree
    this.parsed = input
    this.source = text
    this.version = r.version
    this.epoch = r.epoch
    return tree
  }
}
