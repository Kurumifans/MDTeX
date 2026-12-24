const p=require('node:path')
const {dir,project,mod,app,dialog,fs,path,assert,record,wait,until,host,js,call,pane,waitFor,send,invoke,key,click,snap,tab,samples,start,view,choose,win}=require('./runner.cjs')
const {setup,server,secret}=require('./cli-server.cjs')
const state=()=>js("document.querySelector('#agent-panel [data-action=provider] strong')?.textContent")
const sendIt=async text=>{
  await call(t=>{const v=document.querySelector('.ag-compose textarea');v.value=t;v.dispatchEvent(new Event('input'));document.querySelector('#agent-panel [data-action=send]').click()},text)
  await wait(400)
  for(let i=0;i<570;i++){
    if(await js("!document.querySelector('#agent-panel [data-action=provider]').disabled"))return
    await wait(100)
  }
  throw Error('send timeout')
}
const agent=async name=>{
  await click('#agent-panel [data-action=provider]')
  await waitFor('#agent-provider-menu button')
  await call(n=>[...document.querySelectorAll('#agent-provider-menu button')].find(b=>b.innerText.trim().startsWith(n))?.click(),name)
  await wait(470)
  if(await state()!==name)record(await js('document.querySelector("#agent-provider-menu")?.innerText||document.querySelector(".ag-notice").textContent'))
  await until(async()=>await state()===name,'agent switch '+name)
}
async function run(){
 const files=samples()
 start(files.slice(0,1))
 await until(()=>win()&&js("!!document.querySelector('.cm-content')").catch(()=>false),'ready')
 await wait(650)
 const file=files[0],origin=fs.readFileSync(file,'utf8')
 const module=require(p.join(mod,'codexAgent.cjs'))
 setup(require(p.join(mod,'platform.cjs')),p.join(dir,'MDTeX'))
 const prior=module.session(file).id
 let who='pi'
 const svc=await server(prompt=>{
   const token=prompt.match(/MDTEX_ACTION_\w+/)?.[0]
   const tab=prompt.match(/"tab":"(t\d+_[a-z0-9]+)"/)?.[1]
   const version=prompt.split('Host results').at(-1).match(/"version":"([^"]+)"/)?.[1]
   if(!token||!tab)return 'missing tab'
   if(!version)return token+' '+JSON.stringify({tool:'mdtex_read',tab})
   if(!prompt.includes('User draft '))return 'missing draft'
   if(!prompt.includes('applied to editor'))return token+' '+JSON.stringify({tool:'mdtex_edit',tab,version,changes:[{before:'User draft '+who,after:'Revised '+who}]})
   return '**Editor review** '+who+' response'
 })
 await call(()=>{const v=document.querySelector('.cm-content').cmTile.root.view;v.dispatch({changes:{from:0,insert:'User draft pi · User draft claude\n\n'},userEvent:'input.type'})})
 await click('#agent-toggle')
 await until(()=>js("document.querySelector('#agent-panel [data-action=provider]')?.disabled===false"))
 const draft=()=>js("document.querySelector('.ag-compose textarea').value")
 const setDraft=t=>call(s=>{const v=document.querySelector('.ag-compose textarea');v.value=s;v.dispatchEvent(new Event('input'))},t)
 await setDraft('codex-local-draft')
 for(const id of ['pi','claude']){
   const info=await invoke({op:'providers',data:{id,default:'codex',url:svc.url+(id==='pi'?'/v1':''),key:secret,models:id==='pi'?'fixture-model-01':'claude-sonnet-4-6'}})
   if(info.error)throw Error(info.error)
   assert(!JSON.stringify(info).includes(secret))
   assert(!fs.readFileSync(p.join(dir,'MDTeX/agent-connections.json'),'utf8').includes(secret))
   who=id
   await agent(id==='pi'?'Pi':'Claude Code')
   assert.equal(await js('document.querySelector(".ag-chat").textContent.trim()'),'')
   assert.equal(await js('document.querySelector("[data-action=editMode]").textContent'),'只读')
   assert.equal(await draft(),'')
   if(id==='pi'){
     await sendIt('Only read')
     const last=module.session(file).messages.at(-1)?.text
     record(['readonly',last,svc.records.length])
     assert.match(last,/只读/)
   }
   await click('[data-action=editMode]')
   await wait(300)
   await sendIt('Read and change current draft for '+id)
   const last=module.session(file).messages.at(-1)?.text
   record([id,last,svc.records.length])
   assert(last.includes(id+' response'))
   await snap('sidebar-'+id)
   await setDraft('draft-'+id)
   assert((await js('document.querySelector(".cm-content").cmTile.root.view.state.doc.toString()')).includes('Revised '+id))
   assert.equal(origin,fs.readFileSync(file,'utf8'))
 }
 await agent('Codex')
 assert.equal(await draft(),'codex-local-draft')
 assert.equal(module.session(file).id,prior)
 assert.equal(module.session(file).messages.length,0)
 await agent('Pi')
 assert.equal(await draft(),'draft-pi')
 assert(module.session(file).messages.at(-1).text.includes('pi response'))
 await invoke({op:'providers',data:{id:'pi',default:'codex',url:svc.url+'/alternate',models:'fixture-model-01'}})
 await until(async()=>!(await draft()),'draft isolated')
 assert.equal(module.session(file).messages.length,0)
 assert.equal(await js('document.querySelector("[data-action=editMode]").textContent'),'只读')
 await invoke({op:'providers',data:{id:'pi',default:'codex',url:svc.url+'/v1',key:secret,models:'fixture-model-01'}})
 await until(async()=>await draft()==='draft-pi','restored draft')
 assert(module.session(file).messages.at(-1).text.includes('pi response'))
 assert(svc.records.length===8&&svc.records.every(x=>x.tools===0&&x.auth&&x.stream))
 record(['protocol',svc.records.map(x=>x.model)])
 svc.close()
 await send('dependencies')
 await waitFor('.wb .wb-section')
 await wait(3000)
 record(['dependencies',await js("document.querySelector('.wb').innerText.slice(0,280)")])
 await snap('tools')
 await click('.wb .wb-foot button')
 await waitFor('.wb input[type=password]')
 await wait(320)
 await snap('connections')
 record(['OK','Actual Pi and Claude, local mock HTTP, editor read + review, provider isolation'])
 app.exit()
}
run().catch(e=>{record(e.stack);app.exit(1)})
