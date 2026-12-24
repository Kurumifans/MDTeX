import assert from 'node:assert/strict'
import {test} from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import {createRequire} from 'node:module'
import {EventEmitter} from 'node:events'
import {PassThrough} from 'node:stream'
import vm from 'node:vm'
import os from 'node:os'
const req=createRequire(import.meta.url)
const code=fs.readFileSync(new URL('../electron/codexAgent.cjs',import.meta.url),'utf8')
function mock(t,reuse,options={}){
  const root=reuse||fs.mkdtempSync(path.join(os.tmpdir(),'mdtex-codex-'))
  if(!reuse)t.after(()=>fs.rmSync(root,{force:true,recursive:true}))
  const file=path.join(root,'paper.tex')
  fs.cpSync(new URL('../electron/skills/mdtex-citations/',import.meta.url),path.join(root,'skills/mdtex-citations'),{recursive:true})
  fs.writeFileSync(file,'first')
  const bin=path.join(root,'Programs','OpenAI','Codex','bin')
  fs.mkdirSync(bin,{recursive:true})
  fs.writeFileSync(path.join(bin,'codex.exe'),'fixture')
  fs.writeFileSync(path.join(bin,'codex'),'fixture',{mode:0o755})
  const calls=[],module={}
  function spawn(exe,args,opts){
    const child=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough()})
    const call={exe,args,opts,child,text:'',requests:[]}
    calls.push(call)
    child.stdin.on('data',b=>{
      call.text+=b
      const {method,params,id}=JSON.parse(String(b))
      call.requests.push({method,params})
      if(id==null)return
      if(options.fail?.(method))return child.stdout.write(JSON.stringify({id,error:{message:options.reason}})+'\n')
      const result=method==='account/read'?{account:options.signedOut?null:{type:'chatgpt'}}:method==='thread/turns/list'?{data:options.turns||[],nextCursor:null}:
        ['thread/start','thread/resume','thread/fork'].includes(method)?{thread:{id:method==='thread/fork'?'forked':params.threadId||options.created||'sample',ephemeral:false},cwd:opts.cwd,approvalPolicy:'never',sandbox:{type:'workspaceWrite',writableRoots:[],excludeTmpdirEnvVar:true,excludeSlashTmp:true,networkAccess:args.includes('sandbox_workspace_write.network_access=true'),...options.scope}}:{}
      child.stdout.write(JSON.stringify({id,result})+'\n')
    })
    child.stdin.on('finish',()=>child.emit('close',0))
    return child
  }
  fs.writeFileSync(path.join(root,'models_cache.json'),JSON.stringify({models:['test-a','test-b'].map((slug,i)=>({
    slug,visibility:'list',service_tiers:i?[]:[{id:'priority',name:'Fast',description:'2x speed'}],default_reasoning_level:'low',supported_reasoning_levels:(i?['low']:['low','high']).map(effort=>({effort}))
  }))}))
  const app=Object.assign(new EventEmitter(),{getPath:()=>root})
  const safeStorage={encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()}
  const transport={}
  const env={module,process:{env:{CODEX_HOME:root,LOCALAPPDATA:root,CODEX_INSTALL_DIR:bin,CODEX_THREAD_ID:'parent'},platform:options.platform||'win32'},
    __dirname:root,Buffer,setTimeout:options.setTimeout||setTimeout,clearTimeout:options.clearTimeout||clearTimeout,
    require:name=>name==='node:os'&&options.os?options.os:name==='electron'?{app,safeStorage}:name==='node:child_process'?{spawn}:name==='./codexTransport.cjs'?transport.exports:req(name.startsWith('./')?'../electron/'+name:name)}
  vm.runInNewContext(fs.readFileSync(new URL('../electron/codexTransport.cjs',import.meta.url),'utf8'),{...env,module:transport})
  vm.runInNewContext(code,env)
  const agent=module.exports
  return {agent,s:agent.session(file),calls,file,root}
}
test('project selection is limited to containing directories and resets context',t=>{
  const {agent,s,root,file}=mock(t)
  assert.throws(()=>agent.choose(s,root+'-sibling'))
  assert.throws(()=>agent.choose(s,path.parse(root).root))
  s.messages.push({role:'user',text:'old'})
  assert.equal(agent.session(file).messages.length,1)
  assert.equal(agent.session(file+'2').messages.length,0)
  agent.choose(s,path.dirname(root))
  assert.equal(s.messages.length,0)
})
test('project write sandbox, non-shell input, change detection and session isolation',async t=>{
  const {agent,s,root,file,calls}=mock(t)
  const prompt='修改 & "文稿"'
  const pending=agent.run(s,prompt,[file],async files=>{assert.equal(files[0],file);return 'refreshed'})
  assert.throws(()=>agent.run(s,'repeat',[],()=>{}))
  while(!calls.length)await new Promise(resolve=>setImmediate(resolve))
  const c=calls[0]
  assert.equal(c.opts.cwd,root)
  assert.equal(c.opts.shell,false)
  assert.equal(c.opts.env.CODEX_THREAD_ID,undefined)
  assert.equal(c.args[0],'app-server')
  assert(c.args.includes('web_search="live"'))
  assert(c.args.includes('sandbox_workspace_write.network_access=true'))
  const init=c.requests.find(r=>r.method==='thread/start').params
  assert.equal(init.sandbox,'workspace-write')
  assert.equal(init.approvalPolicy,'never')
  assert.equal(init.ephemeral,false)
  assert(!c.args.join(' ').includes(prompt))
  assert(c.requests.find(r=>r.method==='turn/start').params.input[0].text.includes(prompt))
  fs.writeFileSync(file,'updated text')
  c.child.stdout.write('{"method":"item/completed","params":{"threadId":"sample","item":{"type":"agentMessage","text":"完成"}}}\n{"method":"turn/completed","params":{"threadId":"sample","turn":{"status":"completed"}}}\n')
  await pending
  assert(!agent.view(s).busy)
  assert.match(agent.view(s).messages.at(-1).text,/完成.*\n\nrefreshed/)
})
test('cancel during setup does not leave a running job',async t=>{
  const {agent,s,file,calls}=mock(t)
  const job=agent.run(s,'edit',[file],()=>{})
  agent.stop(s)
  await job
  assert.equal(calls.length,0)
  assert.equal(agent.active(),null)
  assert.match(s.messages.at(-1).text,/停止/)
})

test('history survives restart, switching, eviction and clearing one document',t=>{
  const {agent,s,root,file}=mock(t)
  s.messages.push(...Array.from({length:60},(_,i)=>({role:'user',text:'first-'+i})))
  const original=s.id
  agent.update(s,'new')
  const other=agent.session(path.join(root,'other',path.basename(file)))
  other.messages.push({role:'user',text:'independent'})
  agent.update(other,'new')
  s.messages.push({role:'user',text:'second'})
  agent.update(s,'switch',original)
  const restored=mock(t,root).s
  assert.equal(restored.messages.length,60)
  assert.equal(restored.past[0].messages[0].text,'second')
  for(let i=0;i<40;i++)agent.session(file+i)
  assert.equal(agent.session(file).messages.length,60)
  agent.update(agent.session(file),'clear')
  const fresh=mock(t,root)
  assert.equal(fresh.agent.view(fresh.s).threads.length,0)
  assert.equal(fresh.agent.view(fresh.agent.session(other.file)).threads[0].title,'independent')
})
test('validated model and reasoning sent as separate CLI args, interrupted request restored',async t=>{
  const {agent,s,file,root,calls}=mock(t)
  agent.update(s,'model','test-a')
  agent.update(s,'effort','high')
  assert.throws(()=>agent.update(s,'model','--help'))
  assert.throws(()=>agent.update(s,'effort','unknown'))
  const job=agent.run(s,'question',[file],()=>{})
  assert.throws(()=>agent.update(s,'new'))
  assert.match(mock(t,root).s.messages.at(-1).text,/中断/)
  while(!calls.length)await new Promise(resolve=>setImmediate(resolve))
  const {requests,child}=calls[0]
  const init=requests.find(r=>r.method==='thread/start').params
  assert.equal(init.model,'test-a')
  assert.equal(requests.find(r=>r.method==='turn/start').params.effort,'high')
  assert(init.developerInstructions.includes('LaTeX'))
  child.emit('close',1)
  await job
  agent.update(s,'model','test-b')
  assert.equal(agent.view(s).effort,'low')
  assert.throws(()=>agent.update(s,'effort','high'))
})
test('corrupt history is retained on failed load',t=>{
  const {agent,s,root}=mock(t)
  agent.update(s,'new')
  const dir=path.join(root,'CodexHistory')
  const storage=path.join(dir,fs.readdirSync(dir)[0])
  fs.writeFileSync(storage,'bad')
  assert.throws(()=>mock(t,root),/保留原记录/)
  assert.equal(fs.readFileSync(storage,'utf8'),'bad')
})

test('inherited model follows defaults, document overrides persist and reset independently',t=>{
  const {agent,s,root,file}=mock(t)
  agent.setDefaults({agentModel:'test-a',agentEffort:'high'})
  assert.equal(agent.view(s).effort,'high')
  assert.equal(agent.view(s).inherited,true)
  agent.update(s,'effort','low')
  const other=agent.session(file+'.txt')
  assert.equal(agent.view(other).effort,'high')
  const fresh=mock(t,root)
  fresh.agent.setDefaults({agentModel:'test-b',agentEffort:'high'})
  assert.equal(fresh.agent.view(fresh.s).model,'test-a')
  assert.equal(fresh.agent.view(fresh.s).effort,'low')
  fresh.agent.update(fresh.s,'model','')
  assert.equal(fresh.agent.view(fresh.s).model,'test-b')
  assert.equal(fresh.agent.view(fresh.s).effort,'low')
  fresh.agent.setDefaults({agentModel:'missing',agentEffort:'persistent'})
  assert.equal(fresh.agent.view(fresh.s).model,'')
  assert.equal(fresh.agent.view(fresh.s).effort,'')
})
test('persistent is only passed for a model advertising it; deltas never enter history twice',async t=>{
  const {agent,s,root,file,calls}=mock(t)
  const target=path.join(root,'models_cache.json')
  const cache=JSON.parse(fs.readFileSync(target))
  cache.models[0].supported_reasoning_levels.push({effort:'persistent'})
  fs.writeFileSync(target,JSON.stringify(cache))
  agent.setDefaults({agentModel:'test-a',agentEffort:'persistent'})
  const parts=[]
  const pending=agent.run(s,'check',[file],()=>{},[],()=>parts.push(s.stream))
  while(!calls.length)await new Promise(resolve=>setImmediate(resolve))
  const c=calls[0]
  assert.equal(c.requests.find(x=>x.method==='turn/start').params.effort,'persistent')
  const emit=(method,p)=>c.child.stdout.write(JSON.stringify({method,params:{threadId:'sample',...p}})+'\n')
  emit('item/agentMessage/delta',{threadId:'other',itemId:'x',delta:'bad'})
  emit('item/agentMessage/delta',{itemId:'i',delta:'ab'})
  emit('item/agentMessage/delta',{itemId:'i',delta:'cd'})
  emit('item/completed',{item:{type:'agentMessage',text:'abcd'}})
  emit('turn/completed',{turn:{status:'completed'}})
  await pending
  assert.equal(parts.includes('bad'),false)
  assert(parts.includes('ab')&&parts.includes('abcd'))
  assert.equal(agent.view(s).stream,'')
  assert.equal(s.messages.length,2)
  assert.equal(s.messages[1].text,'abcd')
  agent.update(s,'model','test-b')
  assert.throws(()=>agent.update(s,'effort','persistent'))
})

async function finishTurn(m,expected='sample',revision,text='next'){
  const task=m.agent.run(m.s,text,[m.file],async()=>{},[],()=>{},revision)
  const until=Date.now()+3000
  while((!m.s.child||m.calls.at(-1)?.requests.at(-1)?.method!=='turn/start')&&Date.now()<until)await new Promise(resolve=>setImmediate(resolve))
  const c=m.calls.at(-1)
  assert.equal(c.requests.at(-1).method,'turn/start')
  const event=(method,p)=>c.child.stdout.write(JSON.stringify({method,params:{threadId:expected,...p}})+'\n')
  event('item/completed',{item:{type:'agentMessage',text:'answer'}})
  event('turn/completed',{turn:{id:'turn-'+m.s.messages.length,status:'completed'}})
  await task
  assert.equal(m.s.messages.at(-1).text,'answer')
  return c
}
test('native conversation resumes without duplicated history, survives switches and clears owned IDs',async t=>{
  const a=mock(t)
  const one=await finishTurn(a)
  assert.equal(one.opts.env.CODEX_HOME,path.join(a.root,'CodexRuntime'))
  assert.equal(one.opts.env.CODEX_SQLITE_HOME,one.opts.env.CODEX_HOME)
  assert.equal(a.agent.view(a.s).nativeId,undefined)
  const b=mock(t,a.root,{created:'second'})
  const c=await finishTurn(b)
  assert.equal(c.requests.find(r=>r.method==='thread/resume').params.threadId,'sample')
  assert(!c.requests.some(r=>['thread/start','thread/inject_items'].includes(r.method)))
  const id=b.s.id
  b.agent.update(b.s,'new')
  await finishTurn(b,'second')
  b.agent.update(b.s,'switch',id)
  assert.equal(b.s.nativeId,'sample')
  assert.equal(b.s.past[0].nativeId,'second')
  await b.agent.update(b.s,'clear')
  assert.deepEqual(b.calls.at(-1).requests.filter(r=>r.method==='thread/delete').map(r=>r.params.threadId),['sample','second'])
  assert.equal(mock(t,a.root).s.nativeId,undefined)
})
test('migration imports legacy turns only once and retains local history on a transient resume or delete error',async t=>{
  const a=mock(t)
  a.s.messages.push({role:'user',text:'legacy'})
  const first=await finishTurn(a)
  assert.equal(first.requests.filter(r=>r.method==='thread/inject_items').length,1)
  const b=mock(t,a.root,{fail:k=>['thread/resume','thread/delete'].includes(k),reason:'io failure'})
  await b.agent.run(b.s,'send',[],()=>{})
  assert(!b.calls[0].requests.some(x=>x.method==='thread/start'))
  assert.equal(b.s.nativeId,'sample')
  await assert.rejects(b.agent.update(b.s,'clear'),/保留本地/)
  assert.equal(mock(t,a.root).s.messages[0].text,'legacy')
  assert(!b.s.busy)
})
test('idle timer is 30 minutes and pressure check cannot stop an active turn',async t=>{
  const timers=new Set()
  let free=10*1024**3
  const a=mock(t,null,{os:{totalmem:()=>32*1024**3,freemem:()=>free},
    setTimeout:(cb,ms)=>{const timer={cb,ms,unref(){}};timers.add(timer);return timer},clearTimeout:v=>timers.delete(v)})
  const first=await finishTurn(a)
  const fire=ms=>{const x=[...timers].find(t=>t.ms===ms);assert(x);timers.delete(x);x.cb()}
  fire(15000)
  assert(!first.child.stdin.writableEnded)
  free=200*1024**2
  const stale=[...timers].filter(t=>t.ms===15000||t.ms===1800000)
  assert.equal(stale.length,2)
  const next=finishTurn(a)
  await new Promise(resolve=>setImmediate(resolve))
  stale.forEach(t=>t.cb())
  assert(!first.child.stdin.writableEnded)
  await next
  fire(15000)
  assert(first.child.stdin.writableEnded)
  const resumed=await finishTurn(a)
  assert.equal(resumed.requests[2].method,'thread/resume')
  fire(1800000)
  assert(resumed.child.stdin.writableEnded)
})



test('speed only affects the next turn tier, keeping reasoning, native thread and warm process',async t=>{
  const {agent,s,file,calls,root}=mock(t)
  agent.setDefaults({agentModel:'test-a',agentEffort:'high',agentSpeed:'priority'})
  assert.equal(agent.view(s).speed,'priority')
  assert.throws(()=>agent.update(s,'speed','ultrafast'))
  for(const [i,tier] of ['default','priority','default'].entries()){
    agent.update(s,'speed',tier)
    const pending=agent.run(s,'ok',[file],async()=>{})
    for(let n=0;n<100&&(!calls.length||calls[0].requests.filter(r=>r.method==='turn/start').length<=i);n++)
      await new Promise(resolve=>setTimeout(resolve,3))
    assert.equal(calls.length,1)
    const turn=calls[0].requests.filter(r=>r.method==='turn/start')[i].params
    assert.equal(turn.serviceTierForTurn,tier)
    assert.equal(turn.effort,'high')
    assert.equal(turn.threadId,'sample')
    calls[0].child.stdout.write('{"method":"item/completed","params":{"threadId":"sample","item":{"type":"agentMessage","text":"OK"}}}\n{"method":"turn/completed","params":{"threadId":"sample","turn":{"status":"completed"}}}\n')
    await pending
  }
  const fresh=mock(t,root)
  fresh.agent.setDefaults({agentModel:'test-a',agentEffort:'high',agentSpeed:'priority'})
  assert.equal(fresh.agent.view(fresh.s).speed,'default')
  assert.equal(fresh.agent.view(fresh.s).effort,'high')
  fresh.agent.update(fresh.s,'model','')
  assert.equal(fresh.agent.view(fresh.s).speed,'priority')
  fresh.agent.update(fresh.s,'model','test-b')
  assert.throws(()=>fresh.agent.update(fresh.s,'speed','priority'))
  assert.equal(fresh.agent.view(fresh.s).speed,'default')
})

test('edit forks at preceding completed turn, routes followups and reloads both versions',async t=>{
  const m=mock(t),{s,agent}=m
  await finishTurn(m)
  await finishTurn(m,'sample',undefined,'old')
  await finishTurn(m,'sample',undefined,'later')
  const original=s.id
  const c=await finishTurn(m,'forked',{action:'edit',at:2,length:6},'replacement')
  const fork=c.requests.find(r=>r.method==='thread/fork').params
  assert.equal(fork.threadId,'sample')
  assert.equal(fork.lastTurnId,'turn-1')
  assert.equal(fork.sandbox,'workspace-write')
  assert(!c.requests.some(r=>r.method==='thread/inject_items'||r.method==='thread/resume'))
  assert.equal(s.messages.length,4)
  assert.equal(s.messages[2].text,'replacement')
  const fresh=mock(t,m.root),view=()=>fresh.agent.view(fresh.s)
  assert.equal(view().versions[2].number,2)
  assert.equal(view().threads.length,1)
  assert.equal(view().messages[0].turnId,undefined)
  assert.equal(view().versions[2].prev,original)
  fresh.agent.update(fresh.s,'switch',original)
  assert.equal(fresh.s.messages[4].text,'later')
  assert.equal(view().versions[2].next,s.id)
  assert.equal(view().versions[2].number,1)
  assert.equal(agent.view(s).versions[2].total,2)
})
test('regeneration uses stored prompt, rejects stale, assistant and invalid edits',async t=>{
  const m=mock(t),{s,agent}=m
  await finishTurn(m,'sample',undefined,'original input')
  for(const [at,length] of [[1,2],[0,4],[-2,2],[2,2],['0',2]])
    assert.throws(()=>agent.run(s,'bad',[],()=>{},[],()=>{},{action:'edit',at,length}))
  const c=await finishTurn(m,'sample',{action:'regenerate',at:0,length:2},'injected')
  assert(c.requests.some(r=>r.method==='thread/start'))
  assert(c.requests.find(r=>r.method==='turn/start').params.input[0].text.endsWith('original input'))
  assert.equal(s.messages[0].text,'original input')
  assert.equal(agent.view(s).versions[0].total,2)
  assert.equal(s.past[0].messages.length,2)
})
test('version count waits for completed regeneration and excludes failures',async t=>{
  const m=mock(t),{s,agent}=m
  await finishTurn(m,'sample',undefined,'original input')
  await finishTurn(m,'sample',{action:'regenerate',at:0,length:2},'second input')
  assert.equal(agent.view(s).versions[0].total,2)

  // Mirror the state immediately after a third regeneration starts. The
  // current branch has only a user turn, while the archived branches remain
  // completed answers.
  s.past.unshift({...s,messages:s.messages.map(m=>({...m}))})
  s.messages=s.messages.slice(0,1)
  s.lineage=[{at:0,v:3}]
  s.busy=true
  assert.equal(agent.view(s).versions[0].total,2)
  s.messages.push({role:'assistant',text:'third answer'})
  s.busy=false
  assert.equal(agent.view(s).versions[0].total,3)
})
test('failed regeneration does not become a selectable version',async t=>{
  let fail=false
  const m=mock(t,null,{fail:()=>fail,reason:'fixture failure'}),{s,agent}=m
  await finishTurn(m,'sample',undefined,'original input')
  await finishTurn(m,'sample',{action:'regenerate',at:0,length:2},'second input')
  assert.equal(agent.view(s).versions[0].total,2)
  fail=true
  await agent.run(s,'ignored',[m.file],()=>{},[],()=>{},
    {action:'regenerate',at:0,length:2})
  assert.equal(s.messages.at(-1).failed,true)
  assert.equal(agent.view(s).versions[0].total,2)
})
test('legacy mismatch imports only the prefix, never resumes a later turn',async t=>{
  const m=mock(t,null,{turns:[{id:'wrong',status:'completed',items:[{type:'userMessage',content:[{type:'text',text:'unrelated'}]}]}]})
  const {s}=m
  s.nativeId='legacy'
  s.messages=[{role:'user',text:'first'},{role:'assistant',text:'one'},{role:'user',text:'old'},{role:'assistant',text:'two'}]
  const task=m.agent.run(s,'revised',[],()=>{},[],()=>{},{action:'edit',at:2,length:4})
  await new Promise(r=>setImmediate(r))
  const c=m.calls.at(-1)
  assert(!c.requests.some(r=>['thread/fork','thread/resume'].includes(r.method)))
  assert.deepEqual(c.requests.find(r=>r.method==='thread/inject_items').params.items.map(i=>i.content[0].text),['first','one'])
  c.child.stdout.write(JSON.stringify({method:'turn/completed',params:{threadId:'sample',turn:{status:'failed'}}})+'\n')
  await task
  assert.match(s.messages.at(-1).text,/对话文字恢复/)
  assert.equal(s.past[0].nativeId,'legacy')
})
test('transient fork errors do not send a prompt or change the original history',async t=>{
  const m=mock(t,null,{fail:k=>k==='thread/fork',reason:'temporary error'})
  await finishTurn(m)
  await finishTurn(m)
  const before=m.s.id
  await m.agent.run(m.s,'new',[],()=>{},[],()=>{},{action:'edit',at:2,length:4})
  assert(!m.calls.at(-1).requests.some(r=>['thread/start','turn/start','thread/resume'].includes(r.method)))
  m.agent.update(m.s,'switch',before)
  assert.equal(m.s.messages.length,4)
  assert.equal(m.s.nativeId,'sample')
})

test('clear processes native children before their ancestors even on the original version',async t=>{
  const {s,agent,calls}=mock(t)
  s.nativeId='root'
  s.past=[{id:'early',nativeId:'first',lineage:[{at:2,v:1}]},
    {id:'later',nativeId:'second',lineage:[{at:2,v:2}]}]
  await agent.update(s,'clear')
  assert.deepEqual(calls.at(-1).requests.filter(r=>r.method==='thread/delete').map(r=>r.params.threadId),['second','first','root'])
  assert.equal(s.past.length,0)
})
test('network preference persists independently of documents and disabled search is explicit',async t=>{
  const a=mock(t)
  assert.equal(a.agent.view(a.s).online,true)
  a.agent.setNetworking(false)
  const {agent,s,file,calls}=mock(t,a.root)
  assert.equal(agent.view(s).online,false)
  const job=agent.run(s,'local',[file],()=>{})
  assert.throws(()=>agent.setNetworking(true))
  while(!calls.length)await new Promise(resolve=>setImmediate(resolve))
  assert(calls[0].args.includes('web_search="disabled"'))
  assert(calls[0].args.includes('sandbox_workspace_write.network_access=false'))
  assert(calls[0].args.includes('sandbox_mode="workspace-write"'))
  calls[0].child.stdout.write('{"method":"item/completed","params":{"threadId":"sample","item":{"type":"agentMessage","text":"ok"}}}\n{"method":"turn/completed","params":{"threadId":"sample","turn":{"status":"completed"}}}\n')
  await job
  assert.equal(s.messages.at(-1).text,'ok')
})
test('unexpected permissions stop the turn before sending text',async t=>{
  for(const scope of [{networkAccess:false},{writableRoots:['outside']},{type:'dangerFullAccess'},{excludeTmpdirEnvVar:false}]){
    const {agent,s,calls,file}=mock(t,null,{scope})
    await agent.run(s,'private',[file],()=>{})
    assert(!calls[0].requests.some(r=>r.method==='turn/start'))
    assert.match(s.messages.at(-1).text,/边界/)
  }
})
