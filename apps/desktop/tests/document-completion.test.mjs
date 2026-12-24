import assert from 'node:assert/strict'
import test from 'node:test'
import { EditorState } from '@codemirror/state'
import { CompletionContext, snippet, nextSnippetField } from '@codemirror/autocomplete'
import { createDocumentCompletionSource } from '../src/lib/documentCompletion.ts'
import { getLanguageExtension } from '../src/lib/sourceSyntax.ts'
import data from '../src/lib/completion-data/completions.json' with {type:'json'}

function complete(text, format='tex', explicit=false, bib=[]) {
 const pos=text.indexOf('|')
 const doc=pos<0?text:text.replace('|','')
 const state=EditorState.create({doc,extensions:[getLanguageExtension(format)]})
 return createDocumentCompletionSource(()=>({documentFormat:format,bibliographyFiles:bib}))(new CompletionContext(state,pos<0?doc.length:pos,explicit))
}
function apply(template) {
 const editor={state:EditorState.create(),dispatch(tr){editor.state=tr.state}}
 snippet(template)(editor,null,0,0)
 return editor
}

test('command completion includes upstream commands and local macros but ignores comments and prose',()=>{
 assert.ok(complete('\\fra').options.some(o=>o.label==='\\frac{}{}'))
 assert.ok(complete('\\newcommand{\\myfield}{x}\n\\my').options.some(o=>o.label==='\\myfield'))
 for (const definition of ['def', 'gdef', 'edef', 'xdef']) {
  assert.ok(complete(`\\${definition}\\myfield#1{#1}\n\\my`).options.some(o=>o.label==='\\myfield'))
 }
 assert.equal(complete('KM3NeT 2025'),null)
 assert.equal(complete('% \\fra'),null)
 assert.equal(complete('\\\\fra'),null)
})
test('labels and loaded BibTeX keys are context-sensitive and update with document/resources',()=>{
 assert.deepEqual(complete('\\label{eq:one}\n\\ref{eq:').options.map(o=>o.label),['eq:one'])
 const bib=[{content:'@article{KM3NeT:2025npi, title={Test}}\n@string{ignored="value"}'}]
 assert.deepEqual(complete('\\cite{KM', 'tex',false,bib).options.map(o=>o.label),['KM3NeT:2025npi'])
 assert.deepEqual(complete('[@KM', 'markdown',false,bib).options.map(o=>o.label),['KM3NeT:2025npi'])
 assert.deepEqual(complete('\\label{eq:new}\n\\eqref{').options.map(o=>o.label),['eq:new'])
})
test('Markdown templates work with slash prefixes, math commands work in formulas, code stays quiet',()=>{
 assert.ok(complete('/lin','markdown').options.some(o=>o.label==='/link'))
 assert.ok(complete('$\\fra','markdown').options.some(o=>o.label==='\\frac{}{}'))
 assert.ok(complete('$$\n\\fra','markdown').options.some(o=>o.label==='\\frac{}{}'))
 assert.ok(complete('```latex\n\\fra\n```'.replace('\\fra','\\fra|'),'markdown').options.length)
 assert.equal(complete('`\\fra|`','markdown'),null)
 assert.equal(complete('```js\n\\fra|\n```','markdown'),null)
 assert.equal(complete('This is ordinary prose','markdown'),null)
})

test('Markdown automatic templates require slash prefixes while explicit completion accepts plain words',()=>{
 for (const word of ['code','image','quote','link']) {
  assert.equal(complete(word,'markdown'),null,word)
  assert.ok(complete('/'+word,'markdown').options.some(option=>option.label==='/'+word))
  assert.ok(complete(word,'markdown',true).options.some(option=>option.label===word))
 }
})
test('environment completion consumes an existing closing brace and pairs begin/end',()=>{
 const result=complete('\\begin{equ|}')
 assert.equal(result.to,undefined) // Do not include the auto-closed brace in candidate filtering.
 assert.ok(result.options.some(o=>o.label==='equation'))
})
test('upstream snippet conversion preserves TeX braces and supports Tab through fraction fields',()=>{
 const editor=apply(data.latex.find(o=>o.label==='\\frac{}{}').template)
 assert.equal(editor.state.doc.toString(),'\\frac{}{}')
 assert.equal(editor.state.selection.main.from,6)
 assert.ok(nextSnippetField(editor))
 assert.equal(editor.state.selection.main.from,8)
 assert.ok(nextSnippetField(editor))
 assert.equal(editor.state.selection.main.from,9)
 const left=apply(data.latex.find(o=>o.label==='\\left{').template)
 assert.equal(left.state.doc.toString(),'\\left\\{\\right\\}')
})
test('all vendored snippets expand without leaking TextMate variables or tab-stop syntax',()=>{
 for(const item of [...data.latex,...data.markdown]) {
  const text=apply(item.template).state.doc.toString()
  assert.ok(!/\$\{(?:\d|TM_)|\$[0-9]|TM_SELECTED_TEXT/.test(text), item.label+': '+text)
 }
})


test('environment apply consumes auto-brace once and avoids duplicating an existing end',()=>{
 for(const suffix of ['}', '}\n\\end{equation}']) {
  const doc='\\begin{equ'+suffix
  const result=complete('\\begin{equ|'+suffix)
  const option=result.options.find(o=>o.label==='equation')
  const editor={state:EditorState.create({doc}),dispatch(tr){editor.state=tr.state}}
  option.apply(editor,option,result.from,'\\begin{equ'.length)
  const text=editor.state.doc.toString()
  assert.ok(text.startsWith('\\begin{equation}'))
  assert.equal((text.match(/\\end\{equation\}/g)||[]).length,1)
  assert.ok(!text.includes('}}'))
 }
})

test('environment completion pairs its own begin rather than stealing a later complete environment',()=>{
 const cases = [
  {tail:'\n\n\\begin{equation}\nB\n\\end{equation}',expectedEnds:2},
  {tail:'\n% \\end{equation}\nB',expectedEnds:2},
  {tail:'\n\\begin{equation}\nB\n\\end{equation}\n\\end{equation}',expectedEnds:2},
 ]
 for(const {tail,expectedEnds} of cases) {
  const result=complete('\\begin{equ|}'+tail)
  const option=result.options.find(o=>o.label==='equation')
  const editor={state:EditorState.create({doc:'\\begin{equ}'+tail}),dispatch(tr){editor.state=tr.state}}
  option.apply(editor,option,result.from,'\\begin{equ'.length)
  assert.equal((editor.state.doc.toString().match(/\\end\{equation\}/g)||[]).length,expectedEnds)
 }
})
