import { StateField, type Text, type Transaction } from '@codemirror/state'
export function decode(raw: string) {
  const bom = raw.startsWith('\uFEFF') ? '\uFEFF' : ''
  const body = raw.slice(bom.length)
  return {
    bom,
    text: body.replace(/\r\n?/g, '\n'),
    endings: body.match(/\r\n?|\n/g) ?? ([] as string[]),
  }
}

// Keep line separators in the transaction state, including the deleted ones on undo.
import { StateEffect } from '@codemirror/state'
import { invertedEffects } from '@codemirror/commands'
function changesLines(tr: Transaction) {
  let structural = false
  tr.changes.iterChanges((a, b, _c, _d, insert) => {
    if (insert.lines > 1 || tr.startState.doc.lineAt(a).number !== tr.startState.doc.lineAt(b).number)
      structural = true
  })
  return structural
}
export const restore = StateEffect.define<readonly string[]>()
export const endings = StateField.define<readonly string[]>({
  create(state) {
    return Array(state.doc.lines - 1).fill('\n')
  },
  update(old, tr) {
    for (const effect of tr.effects) if (effect.is(restore)) return effect.value
    if (!tr.docChanged) return old
    const structural = changesLines(tr)
    if (!structural) return old
    const next: string[] = []
    let last = 0
    tr.changes.iterChanges((a, b, _c, _d, value) => {
      const line = tr.startState.doc.lineAt(a).number - 1
      const end = tr.startState.doc.lineAt(b).number - 1
      for (; last < line; last++) next.push(old[last])
      for (let i = 0; i < value.lines - 1; i++)
        next.push(old[Math.min(line + i, end)] ?? old[line - 1] ?? '\n')
      last = end
    })
    for (; last < old.length; last++) next.push(old[last])
    return next
  },
})
export function lineHistory(initial: readonly string[]) {
  return [
    endings.init(() => initial),
    invertedEffects.of((tr) => {
      if (!tr.docChanged) return []
      const structural = changesLines(tr)
      if (!structural) return []
      return [restore.of(tr.startState.field(endings))]
    }),
  ]
}
export function serialize(doc: Text, separators: readonly string[], bom: string) {
  if (doc.lines !== separators.length + 1) throw Error('换行映射已失效，已取消保存')
  let i = 0
  return bom + doc.toString().replace(/\n/g, () => separators[i++])
}

export class FileSession {
  revision = 0
  saved = 0
  private tail = Promise.resolve()
  baseline: string
  constructor(raw: string) {
    this.baseline = raw
  }
  save(raw: string, write: (text: string, expected: string) => Promise<void>) {
    const at = this.revision
    const pending = this.tail.then(async () => {
      if (raw !== this.baseline) await write(raw, this.baseline)
      this.baseline = raw
      this.saved = at
    })
    this.tail = pending.catch(() => {})
    return pending
  }
}
