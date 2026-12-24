import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {Language,Parser} from 'web-tree-sitter'
import {SyntaxBuffer} from '../src/tex/syntax/buffer.ts'
import {analyzeProject} from '../src/tex/semantics/analyze.ts'
import {previewFindings,buildError,groups} from '../src/tex/semantics/diagnostics.ts'
import {proofFindings} from '../electron/texProof.cjs'
await Parser.init()
const parser=new Parser()
parser.setLanguage(await Language.load(readFileSync(new URL(import.meta.resolve('@lumis-sh/wasm-latex/tree-sitter-latex.wasm')))))
function report(b){
  return analyzeProject('main.tex',new Map([['main.tex',{source:b.source,tree:b.tree}]]),()=>undefined)
}
function scan(source){
  const b=new SyntaxBuffer(parser)
  b.update({full:source,version:1,epoch:1})
  try{return report(b)}finally{b.close()}
}
test('literal label spelling is preserved and hyphens remain distinct',()=>{
  const source=String.raw`\section{A}\label{a_b}
\section{B}\label{a-b}
See \ref{a_b} and \ref{a-b}
\begin{equation}x_i=y\label{eq:my_x}\end{equation}
\begin{figure}\caption{See \eqref{eq:my_x}}\label{fig:x_y}\end{figure}
See \ref{fig:x_y}`
  const r=scan(source)
  assert.deepEqual(r.findings,[])
  assert.equal(r.labels.a_b,'1')
  assert.equal(r.labels['a-b'],'2')
  assert.equal(r.labels['eq:my_x'],'1')
  assert.ok(r.items.some(i=>i.value.includes('x_i')))
})
test('incremental braces, renamed labels and ordinary edits match full parses',()=>{
  const b=new SyntaxBuffer(parser)
  b.update({epoch:1,version:1,full:'\\section{A}\\label{foo_bar}\nSee \\ref{foo_bar}'})
  for(const [search,insert] of [['bar}','bar'],['bar\n','bar}\n'],['foo_bar','foo-bar'],['\\ref','\\text'],['\\text','\\ref'],['See','正文']]){
    const from=b.source.indexOf(search)
    assert.ok(from>=0)
    b.update({epoch:1,version:b.version+1,base:b.version,changes:[{from,to:from+search.length,insert}]})
    assert.deepEqual(report(b),scan(b.source))
  }
  b.close()
})
test('missing braces are distinct from a parser limitation and ignore comments and verbatim',()=>{
  const text=String.raw`% } {
\verb|{|
\begin{verbatim}
{
\end{verbatim}
\ref{my_key`
  const braces=scan(text).findings.filter(d=>d.kind==='brace')
  assert.deepEqual(braces.map(d=>d.at),[text.lastIndexOf('{')])
})
test('duplicate tokens and repeated undefined targets retain each source position',()=>{
  const t='\\section{A}\\label{a_b}\n\\section{B}\\label{a_b}\n\\ref{x_y} and \\ref{x_y}'
  const r=scan(t)
  const grouped=groups(previewFindings(r.findings,r.occurrences))
  assert.deepEqual(grouped.map(x=>x.length),[2,2])
  assert.deepEqual(grouped[0].map(d=>d.at),[t.indexOf('\\label'),t.lastIndexOf('\\label')])
  assert.equal(grouped[1][1].at,t.lastIndexOf('\\ref'))
})
test('images match only unresolved local resources and the final catalogue wins',()=>{
  const r=scan('\\includegraphics{gone.png}\n\\includegraphics{ok.png}\n\\cite{present}')
  const out=previewFindings(r.findings,r.occurrences,'["gone.png"]',new Map(),new Map([['present',1]]))
  assert.deepEqual(out.map(d=>d.key),['gone.png'])
})
test('final TeX messages keep file and line and separate layout from warnings',()=>{
  const results=proofFindings('(./main.tex\n(./child.tex\nUnderfull \\hbox (badness 1200) in paragraph at lines 3--4\n)\nLaTeX Warning: Reference \u0060xx\u0027 on page 1 undefined on input line 9.\nLaTeX Warning: There were undefined references.','main.tex',{'child.tex':'','main.tex':''})
  assert.deepEqual(results.map(d=>[d.level,d.file,d.line]),[['layout','child.tex',3],['warning','main.tex',9]])
  const err=buildError("Error invoking remote method 'native:proof': Error: ./part.tex:11: Undefined control sequence.",'main.tex')
  assert.equal(err.file,'part.tex')
  assert.equal(err.line,11)
  assert.equal(err.level,'error')
})

test('preview and compiler findings for the same key group without hiding either source',()=>{
  const rows=proofFindings("LaTeX Warning: Reference `tab:id' on page 1 undefined on input line 6.",'main.tex',{})
  rows.push({kind:'reference',file:'main.tex',at:9,level:'warning',key:'tab:id'})
  assert.equal(groups(rows).length,1)
  assert.equal(groups(rows)[0].length,2)
})
