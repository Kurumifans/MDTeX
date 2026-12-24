import test from 'node:test'
import assert from 'node:assert/strict'
import { EditorState } from '@codemirror/state'
import { history, undo, redo } from '@codemirror/commands'
import { chapters } from '../src/reader/chapters.ts'

const open = doc => EditorState.create({ doc, extensions: [chapters, history()] })
const items = state => state.field(chapters).items
function verify(state) {
  const list = items(state)
  assert.deepEqual(list, items(open(state.doc.toString())))
  const from = []
  state.field(chapters).lines.between(0, state.doc.length, pos => { from.push(pos) })
  assert.deepEqual(from, list.map(c => c.from))
}

test('TXT chapter styling leaves whitespace and plain text unchanged', () => {
  const original = '\t第十章  星系\n\n正文提到第一章。\nChapter IV  Notes\n尾声\n'
  const state = open(original)
  assert.equal(state.doc.toString(), original)
  assert.deepEqual(items(state).map(c => c.label), ['第十章  星系', 'Chapter IV  Notes', '尾声'])
  verify(state)
})
test('TXT outline tracks edits, line joins, heading creation and deletion', () => {
  let state = open('序章\n第一章 星辰\n正文\n第二章\n尾声')
  const edit = changes => {
    state = state.update({ changes }).state
    verify(state)
  }
  edit({ from: 2, to: 3 })
  assert.equal(items(state).length, 3)
  edit({ from: 2, insert: '\n第1节\n' })
  assert.equal(items(state).length, 5)
  edit([{ from: 1, insert: '言' }, { from: 4, insert: '二' }, { from: 6, insert: '星' }])
  edit({ from: 0, to: state.doc.length, insert: '前言\nChapter 1\n第2回\n' })
  edit({ from: 0, to: state.doc.length })
  assert.deepEqual(items(state), [])
})
test('TXT history keeps navigation positions valid in a long manuscript', () => {
  const state = open('第一章\n' + '在夜空中寻找恒星。\n'.repeat(32000) + '第二章\n')
  const edited = state.update({ changes: { from: 4, insert: '第1节\n' }, userEvent: 'input' }).state
  verify(edited)
  let current = edited
  const dispatch = tr => { current = tr.state }
  assert.ok(undo({ state: current, dispatch }))
  assert.deepEqual(items(current), items(state))
  assert.ok(redo({ state: current, dispatch }))
  assert.deepEqual(items(current), items(edited))
})
