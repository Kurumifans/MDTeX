import {test} from 'node:test'
import {strict as assert} from 'node:assert'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs/promises'
import {setTimeout as wait} from 'node:timers/promises'
import {monitor} from '../electron/documentWatch.cjs'
import {saveDocumentAtomically} from '../electron/documentStorage.cjs'
async function until(ok){
  for(let n=0;n<100;n++){
    if(ok())return
    await wait(50)
  }
  assert.fail('watch deadline')
}
test('watch parent across replace, delete gaps, self save, dependency bursts and close',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mdtex-watch-'))
  const file=path.join(dir,'paper.tex'),part=path.join(dir,'part.tex')
  const events=[]
  const watcher=monitor(files=>events.push(files))
  t.after(async()=>{watcher.dispose();await fs.rm(dir,{recursive:true,force:true})})
  await fs.writeFile(file,'A')
  await fs.writeFile(part,'B')
  watcher.sync([{pane:{},file,sources:[file,part]}])
  await wait(200)
  await saveDocumentAtomically(file,'C','A')
  await wait(700)
  assert.equal(events.length,0)
  await fs.rename(file,file+'.old')
  await wait(420)
  assert.equal(events.length,0)
  await fs.writeFile(file,'D')
  await until(()=>events.length>0)
  assert.deepEqual(events,[[file]])
  for(let n=0;n<5;n++)await fs.writeFile(part,String(n))
  await until(()=>events.length>1)
  assert.deepEqual(events,[[file],[file]])
  watcher.sync([])
  await fs.writeFile(file,'E')
  await wait(500)
  assert.equal(events.length,2)
})


test('stable snapshot rejects unconfirmed bytes and retains the latest save while rendering',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mdtex-live-'))
  const file=path.join(dir,'note.md')
  await fs.writeFile(file,'before')
  let unblock
  const gate=new Promise(resolve=>{unblock=resolve})
  const updates=[]
  const watcher=monitor(async()=>{
    updates.push(await fs.readFile(file,'utf8'))
    if(updates.length===1)await gate
  })
  t.after(async()=>{unblock();watcher.dispose();await fs.rm(dir,{recursive:true,force:true})})
  watcher.sync([{pane:{},file}])
  await wait(150)
  await fs.writeFile(file,'partial')
  const {stableBytes}=await import('../electron/documentWatch.cjs')
  assert.equal(await stableBytes(file,100,watcher.confirmed),false)
  await wait(45)
  await fs.appendFile(file,'-complete')
  await until(()=>updates.length===1)
  assert.equal(updates[0],'partial-complete')
  const current=watcher.guard(file)
  for(let i=0;i<8;i++){
    await fs.writeFile(file+'.tmp','version-'+i)
    await fs.rename(file+'.tmp',file)
  }
  await wait(380)
  assert.equal(current(),false)
  assert.equal(updates.length,1)
  unblock()
  await until(()=>updates.length===2)
  assert.equal(updates.at(-1),'version-7')
  assert.equal((await stableBytes(file,100,watcher.confirmed)).toString(),'version-7')
})
