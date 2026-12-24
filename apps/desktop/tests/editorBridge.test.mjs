import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import {project, replacements, listen} from '../electron/editorBridge.cjs'
import {createDocumentSaveQueue} from '../src/lib/documentSaveQueue.ts'

function draft(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mdtex-review-'))
  const root=path.join(dir,'project'),file=path.join(root,'open.md'),outside=path.join(dir,'external.md')
  fs.mkdirSync(root)
  for(const f of [file,outside])fs.writeFileSync(f,'disk')
  t.after(()=>{
    for(const f of [file,outside,path.join(root,'escape.md')])fs.rmSync(f,{force:true})
    fs.rmdirSync(root);fs.rmdirSync(dir)
  })
  const model={text:'My draft\nName before\nLast part',locked:false}
  const bridge=project(root,[{file,key:'A'},{file:outside,key:'B'}],async(target,{expected,changes})=>{
    assert.equal(target.file,file)
    if(!changes)return {...model}
    assert.equal(model.text,expected)
    for(const c of changes.reverse())model.text=model.text.slice(0,c.from)+c.insert+model.text.slice(c.to)
    return {count:changes.length}
  })
  const {tab}=bridge.list[0]
  const read=(args={})=>bridge.call('mdtex_read',{tab,...args},()=>true)
  const edit=version=>bridge.call('mdtex_edit',{tab,version,changes:[
    {before:'before',after:'after'},{before:'Last part',after:'End'}
  ]},()=>true)
  return {model,bridge,read,edit,root,file,outside,tab}
}
test('Editor bridge sees a live draft, batches exact changes and never saves',async t=>{
  const {bridge,model,read,edit,file}=draft(t)
  const r=await read({start:2})
  assert.equal(r.text,'Name before\nLast part')
  assert.equal(bridge.list.length,1)
  assert.equal((await edit(r.version)).count,2)
  assert.equal(model.text,'My draft\nName after\nEnd')
  assert.equal(fs.readFileSync(file,'utf8'),'disk')
  await assert.rejects(edit(r.version))
})
test('Expired, stale, locked and out-of-scope requests fail closed',async t=>{
  const {bridge,model,read,edit,tab,root,outside}=draft(t)
  await assert.rejects(read({tab:'../external.md'}))
  await assert.rejects(bridge.call('mdtex_read',{tab},()=>false))
  const r=await read()
  model.text+=' typing'
  await assert.rejects(edit(r.version),/重读/)
  model.locked=true
  await assert.rejects(edit((await read()).version),/锁定/)
  assert(model.text.endsWith(' typing'))
  const link=path.join(root,'escape.md')
  try{fs.symlinkSync(outside,link,'file')}catch(e){if(e.code==='EPERM')return;throw e}
  assert.equal(project(root,[{file:link,key:'escape'}],()=>{}),undefined)
})
test('Read pagination can cross a long line without splitting Unicode',async t=>{
  const {model,read}=draft(t)
  model.text='中'.repeat(23999)+'😀end'
  const r=await read()
  assert(r.more)
  assert.equal((await read({offset:r.nextOffset})).text,'😀end')
})
test('Editor edits reject ambiguous anchors, invalid ranges and overlapping patches',()=>{
  for(const before of ['a','x',''])assert.throws(()=>replacements('aba',[{before,after:'ok'}]))
  assert.throws(()=>replacements('aaa',[{before:'aaa',after:'bb'},{before:'aaa',after:'c'}]))
  assert.deepEqual(replacements('x😀y',[{before:'😀',after:'😃'}]),[{from:1,to:3,insert:'😃'}])
  assert.equal(replacements('aa\nbb',[{before:'aa\r\nbb',after:'aa\r\ncc'}])[0].from,3)
})
test('Local editor tools reject anonymous and cross-origin requests',async t=>{
  const endpoint=await listen({})
  t.after(()=>endpoint.close())
  for(const headers of [{},{origin:'https://example.org',authorization:'Bearer '+endpoint.secret}])
    assert.equal((await fetch(endpoint.url,{method:'POST',headers})).status,403)
})
test('Markdown editor retains Windows line endings on explicit save',async()=>{
  const q=createDocumentSaveQueue()
  const result=await q('test',{format:'markdown',path:'test.md',content:'a\nb\n',expectedContent:'a\r\nc\r\n'},false,{saveDocument:async r=>r})
  assert.equal(result.content,'a\r\nb\r\n')
})
