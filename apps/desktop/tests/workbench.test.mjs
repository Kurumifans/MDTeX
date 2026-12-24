import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import {createRequire} from 'node:module'
import {EventEmitter} from 'node:events'
const require=createRequire(import.meta.url)
const {displayNames,identity,allowed}=require('../electron/fileIdentity.cjs')
const {describe,registry,types,engine,readerExtension}=require('../electron/formats.cjs')
const {createLibrary,portableName,mapped,theme}=require('../electron/library.cjs')
const {navigation}=require('../electron/navigation.cjs')
const {state,status,changed,taskSummary}=require('../electron/documentState.cjs')
const {diff}=require('../electron/reviewHost.cjs')
const {searchSession}=require('../electron/workbenchSearch.cjs')
const {shortcuts}=require('../electron/shortcuts.cjs')
const {template,macLifecycle}=require('../electron/systemMenu.cjs')
const {pathsFor,executable}=require('../electron/platform.cjs')
const {paths}=require('../electron/tabs.cjs')
const commands=require('../electron/commands.json')
function sample(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mdtex-unit-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const roots=['论文 A','论文 B','Other'].map(name=>path.join(dir,name))
  for(const root of roots) {
    fs.mkdirSync(path.join(root,'章节'),{recursive:true})
    fs.writeFileSync(path.join(root,'章节','hello.md'),'# Sample\n\nUniqueText 例子')
  }
  return {dir,roots,doc:path.join(roots[0],'章节','hello.md')}
}
test('all registered formats follow one dispatch table with unambiguous extensions',()=>{
  const list=require('../electron/formats.json')
  for(const format of list){
    assert.equal(describe(format.sample),format)
    for(const ext of format.extensions){
      const name='混合 空格.'+ext.toUpperCase()
      assert.equal(engine(name),format.engine)
      assert.equal(describe(name).edit,format.edit)
      assert.equal(state({name}).locked,!format.edit)
      assert.equal(readerExtension(name),'.'+ext)
    }
  }
  assert.equal(types.size,list.flatMap(x=>x.extensions).length)
  assert.equal(describe('hello.XHT').id,'xhtml')
  assert.equal(engine('article.md.exe'),undefined)
  assert.throws(()=>registry([...list,{...list[0],id:'another'}]))
  assert.throws(()=>registry([{...list[0],extensions:['../jpg']}]))
  const custom=registry([...list,{id:'experimental',engine:'reader',extensions:['book.preview']}])
  assert.equal(custom.engine('a.book.preview'),'reader')
  assert(!custom.describe('a.book.preview').edit)
  assert.deepEqual(paths(['--foo','xxx.md','xxx.md','黑洞.tex','other.mp3']),['xxx.md','黑洞.tex'].map(s=>path.resolve(s)))
})
test('Windows paths keep historical identity while POSIX spelling and case survive',()=>{
  assert.equal(identity('C:\\TEST\\Paper.MD','win32'),identity('c:/test/paper.md','win32'))
  for(const os of ['darwin','linux'])assert.notEqual(identity('/x/Test.md',os),identity('/x/test.md',os))
  const rows=['A/论文/main.tex','B/论文/main.tex','A/C/文稿.md'].map(file=>({file:path.resolve(file)}))
  assert.deepEqual([...displayNames(rows).values()],['main.tex · A/论文','main.tex · B/论文','文稿.md'])
})
test('review chips do not convert conflicts, staged changes or in-progress saves to clean tabs',()=>{
  const r=state({dirty:false,review:{tasks:[{task:'A',pending:3},{task:'../',pending:14},{task:'B',accepted:10,pending:-7}]}},'main.tex')
  assert.equal(r.pending,3)
  assert.equal(r.tasks.length,2)
  assert.deepEqual(taskSummary([r,r,{pending:0}]),{pending:6,reviewedFiles:2})
  assert.equal(changed(r),true)
  assert.match(status(r),/3/)
  assert.match(status({saving:true}),/正在保存/)
  assert(changed({conflict:true}))
  assert(diff('abc\r\nxyz','abc\nxyz').equal)
  assert.equal(diff('abc\nx','abc\ny').line,2)
  assert(diff('A'.repeat(20000),'ZZ').clipped)
})
test('back and forward restore book chapters and skip closed entries',async()=>{
  const a={key:'a',file:'a.md',position:{top:3}},b={key:'b',file:'b.epub',position:{chapter:3}},c={key:'c',file:'c.tex'}
  const tabs=new Map([a,b,c].map(t=>[t.key,t]))
  let current=b,restored
  const n=navigation({tabs,current:()=>current,activate:async t=>{current=t},restore:async(t,pos)=>{restored=pos},render:()=>{}})
  n.push(a,b);n.push(c,b);tabs.delete('c')
  assert(await n.move())
  assert.equal(current,a)
  assert.equal(restored.top,3)
  assert(await n.move(true))
  assert.equal(restored.chapter,3)
  assert(!n.flags().canForward)
  tabs.set('a',{...a,file:'different'})
  assert(!n.flags().canBack)
})
test('search is scoped and cancellable, never follows a directory link outside the project',async t=>{
  const {doc,roots:[root,,other]}=sample(t)
  fs.symlinkSync(other,path.join(root,'alias'),process.platform==='win32'?'junction':'dir')
  const denied=path.join(root,'alias','章节','hello.md')
  assert(!allowed(root,denied))
  assert(!portableName(root,denied))
  assert(!mapped(root,'alias/章节/hello.md'))
  const s=searchSession()
  const old=s.find('k',root,'hello')
  s.cancel()
  assert.equal((await old).cancelled,true)
  const q=await s.find('k',root,'Uniquetext',true)
  assert.equal(q.items.length,1)
  assert.equal(q.items[0].at,3)
  assert.throws(()=>s.take('other',q.items[0].ticket))
  assert.equal(s.take('k',q.items[0].ticket).file,doc)
  assert.throws(()=>s.take('k',q.items[0].ticket))
  await assert.rejects(s.find('k',path.parse(root).root,'x'))
})
test('portable bookmarks restrict paths, omit credentials and roll back on failed import',t=>{
  const {dir,doc,roots:[root,dest,store]}=sample(t)
  const lib=createLibrary(dir), next=createLibrary(store)
  lib.mark({file:doc,position:{top:100,range:200,chapter:2,locked:true,cursor:91}},'Point')
  const flags={marks:true,keys:true,templates:true,outputs:true,layout:true,theme:true}
  const data=lib.portable(flags,{zoom:120,agentSpeed:'priority',agentModel:'sensitiveModel',apiKey:'SECRET',remember:false},root)
  const serialized=JSON.stringify(data)
  assert(!/SECRET|agentSpeed|agentModel|locked|sensitiveModel|mdtex-unit-/.test(serialized))
  assert.equal(data.marks[0].path,'章节/hello.md')
  for(const bad of ['../doc.md','./hello.md','/host/note.md','D:/foo.md','a\\b.md','a/NUL.md','a.md:alternate','a//b.md','a.md.'])assert(!mapped(dest,bad))
  assert.throws(()=>next.importData(data,flags,dest,()=>{throw Error('write failed')}),/write failed/)
  assert.equal(next.view(doc,{}).marks.length,0)
  assert.equal(next.importData(data,flags,dest,()=>{}).added,1)
  assert.equal(next.importData(data,flags,dest,()=>{}).skipped,1)
  const mark=createLibrary(store).view(doc,{}).marks[0]
  assert.equal(mark.file,path.join(dest,'章节','hello.md'))
  assert.equal(mark.chapter,2)
  assert(!JSON.stringify(theme({schema:1,custom:{'custom-1':{bg:'url(file:///secret)',name:'A'}}})).includes('secret'))
})
test('settings inherit document over workspace over global and reset without changing other scopes',t=>{
  const {dir,doc,roots:[root]}=sample(t)
  const lib=createLibrary(dir)
  lib.setRoot(root)
  const item={file:doc,key:'k'}
  lib.putSpace([item],'k','Work')
  lib.profile('workspace',doc,{zoom:120,space:2})
  lib.profile('document',doc,{zoom:140})
  assert.equal(lib.settings(doc,{zoom:101}).zoom,140)
  assert.deepEqual(lib.patch(doc,{zoom:146,space:1,language:'en'}),{language:'en'})
  const restored=createLibrary(dir)
  assert.equal(restored.settings(doc,{}).zoom,146)
  assert.equal(restored.settings(doc,{}).space,1)
  restored.profile('document',doc,{},true)
  assert.equal(restored.settings(doc,{}).zoom,120)
  restored.profile('workspace',doc,{},true)
  assert.equal(restored.settings(doc,{zoom:101}).zoom,101)
  assert.throws(()=>restored.putSpace([item],'k','Work'))
  assert.throws(()=>restored.putSpace([{key:'untitled'}],'untitled','Lost'))
  assert.throws(()=>restored.savePreset('templates',{name:'test',format:'docx',text:'bad'}))
})
test('portable keys reject collisions, and macOS menu invokes the same command id',()=>{
  const ids=commands.map(x=>x.id)
  assert.equal(new Set(ids).size,ids.length)
  assert.deepEqual(shortcuts({palette:'Mod+Shift+P',quick:'Mod+O',save:'Mod+Z',next:'Mod+Shift+U'}),{})
  const keys=shortcuts({quick:'Mod+Shift+J',library:'Mod+Shift+J'})
  assert.equal(keys.quick,'Mod+Shift+J')
  assert(!keys.library)
  let called
  const sections=template({language:'en',keys},id=>{called=id})
  const quick=sections.flatMap(t=>t.submenu||[]).find(t=>t.label==='Quick open')
  assert.equal(quick.accelerator,'Command+Shift+J');quick.click()
  assert.equal(called,'quick')
  assert.equal(executable('codex','win32'),'codex.exe')
  assert.equal(executable('codex','linux'),'codex')
  if(process.platform!=='win32'){
    assert(pathsFor('/home/u',{},'darwin').includes('/Library/TeX/texbin'))
    assert(pathsFor('/home/u',{},'linux').includes('/opt/calibre'))
  }
})
test('Mac close hides retained tabs, Dock restores them, Cmd+Q serializes confirmation',async()=>{
  const app=new EventEmitter(),win=new EventEmitter()
  let shows=0,hides=0,quits=0,release
  Object.assign(win,{isDestroyed:()=>false,isMinimized:()=>false,hide:()=>hides++,show:()=>shows++,focus:()=>{}})
  const event={preventDefault(){}}
  macLifecycle(app,win,()=>true,()=>false,()=>{quits++;return new Promise(r=>{release=r})})
  win.emit('close',event);app.emit('activate')
  assert.equal(hides,1);assert.equal(shows,1)
  app.emit('before-quit',event);app.emit('before-quit',event)
  assert.equal(quits,1);release()
  await new Promise(r=>setImmediate(r))
  app.emit('before-quit',event);assert.equal(quits,2);release()
})
