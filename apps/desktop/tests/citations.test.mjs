import test from 'node:test'
import assert from 'node:assert/strict'
import {Text} from '@codemirror/state'
import {locate} from '../electron/citation.mjs'
import {agentLink,preview} from '../electron/agentLinks.cjs'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

test('label tracks insertions and excludes commented and literal examples',()=>{
  const text=String.raw`% \label{eq:a}
\begin{verbatim}
\label{eq:a}
\end{verbatim}
\label {eq:a}`
  const label={kind:'label',value:'eq:a'}
  assert.equal(locate(text,label).line,5)
  assert.equal(locate(Text.of(('\n\n'+text).split('\n')),label).line,7)
  assert.throws(()=>locate(text+'\n'+text,label),/多个/)
  assert.throws(()=>locate(text,{...label,value:'eq:b'}),/未找到/)
})
test('quote and line checks against the live buffer',()=>{
  const query={kind:'text',value:'原文'}
  assert.equal(locate(Text.of(['一','二','引述原文']),query).line,3)
  assert.throws(()=>locate('原文 原文',query),/多个/)
  assert.throws(()=>locate('two\nlines',{line:3}),/范围/)
})
test('links decode relative filenames and restrict the locator to its intended reader',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'mdtex-nav-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const file=path.join(root,'论文 #1.tex')
  fs.writeFileSync(file,'abc\r\n\\label{eq:x}')
  for(const ext of ['docx','md','txt','cbz','epub'])fs.writeFileSync(path.join(root,'a.'+ext),'abc')
  const parse=u=>agentLink(root,file,u)
  assert.equal((await preview(await parse('论文%20%231.tex#label=eq:x'))).line,2)
  for(const u of ['a.md#text=abc','a.txt#L1'])assert.equal((await preview(await parse(u))).parts[0],'abc')
  for(const u of ['a.docx#text=abc','a.cbz#page=1','a.epub#chapter=2'])assert.ok((await parse(u)).kind)
  for(const u of ['a.md#label=x','a.cbz#chapter=2','a.epub#page=1','a.txt#L0','a.docx#text=%00','a.epub#chapter=0','../a.txt#text=abc'])await assert.rejects(parse(u))
})
test('compound ranges and long TeX anchors remain bounded',()=>{
 const phrase='unique evidence '+ 'b'.repeat(156)
 const doc=Text.of(['a','x'.repeat(600)+phrase,'c','d'])
 assert.ok(locate(doc,{kind:'text',value:phrase}).parts[1].includes(phrase))
 assert.equal(locate(doc,{line:2,endLine:4}).endLine,4)
 assert.throws(()=>locate(doc,{line:3,endLine:2}))
 assert.throws(()=>locate(doc,{line:1,endLine:5}))
})
