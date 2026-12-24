import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
const require=createRequire(import.meta.url)
const {connections,clean,endpoint,provider}=require('../electron/agentConnections.cjs')
const {spec,events,execute,history}=require('../electron/cliAdapter.cjs')

function tmp(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mdtex-provider-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  return dir
}
const keyStore={
  isEncryptionAvailable:()=>true,
  getSelectedStorageBackend:()=>'test',
  encryptString:t=>Buffer.from(t.split('').reverse().join('')),
  decryptString:b=>Buffer.from(b).toString().split('').reverse().join('')
}
test('API profiles must explicitly bind credentials to a valid endpoint',()=>{
  for(const v of ['ftp://bad/','http://not-local.example/','https://user:pw@example.org','https://example.org?api_key=x','file:///root','https://example.org/#token',{}])
    assert.throws(()=>endpoint(v))
  assert.equal(endpoint('https://example.org/v1/'),'https://example.org/v1')
  assert.equal(endpoint('http://[::1]:8080'),'http://[::1]:8080')
  assert.throws(()=>provider('constructor'))
  assert.throws(()=>clean('pi',{url:'https://example.org/v1'}))
  assert.throws(()=>clean('pi',{models:'--command'}))
  assert.throws(()=>clean('claude',{models:'x/../y'}))
  assert.deepEqual(clean('pi',{models:'x,\ny,x'}).models,['x','y'])
})
test('separate provider histories, no renderer key roundtrip, changes to endpoint require new key',t=>{
  const dir=tmp(t)
  const p=connections(dir,keyStore),a=path.join(dir,'a.md'),b=path.join(dir,'b.md')
  assert.equal(p.selected(a),'codex')
  const cfg={id:'pi',default:'pi',url:'https://example.org/v1',models:'beta'}
  const secret='fixture-secret-v1'
  const data=p.save({...cfg,key:secret})
  assert(!JSON.stringify(data).includes(secret))
  assert(!fs.readFileSync(path.join(dir,'agent-connections.json'),'utf8').includes(secret))
  const scope=p.scope('pi')
  p.select(a,'codex')
  assert.equal(p.selected(a),'codex')
  assert.equal(p.selected(b),'pi')
  assert.throws(()=>p.save({...cfg,url:'https://other.example.org'}))
  assert.throws(()=>p.save({...cfg,api:'anthropic-messages'}))
  assert.equal(p.runtime('pi').key,secret)
  const again=connections(dir,keyStore)
  assert.equal(again.scope('pi'),scope)
  assert.equal(again.runtime('pi').key,secret)
  again.save({...cfg,remove:true})
  assert.equal(again.settings('pi').hasKey,false)
  assert.throws(()=>again.runtime('pi'))
  again.save({...cfg,url:'https://other.example.org',key:'second-fixture'})
  assert.notEqual(again.scope('pi'),scope)
  assert.equal(again.selected(a),'codex')
  again.select(a,'default')
  assert.equal(again.selected(a),'pi')
})
test('no plaintext fallback for API keys when credential storage is unavailable',t=>{
  const dir=tmp(t),p=connections(dir,{isEncryptionAvailable:()=>false})
  assert.throws(()=>p.save({id:'claude',default:'codex',key:'token'}))
  assert.equal(fs.readdirSync(dir).length,0)
  p.save({default:'codex',id:'pi',url:'http://127.0.0.1:11434/v1',models:'local-model'})
  assert.equal(p.runtime('pi').hasKey,false)
  assert.equal(p.list().secure,false)
  fs.writeFileSync(path.join(dir,'agent-connections.json'),'{invalid')
  assert.throws(()=>connections(dir,keyStore).list())
  assert.equal(fs.readFileSync(path.join(dir,'agent-connections.json'),'utf8'),'{invalid')
})
test('alternative agents receive no native tool grant and no credentials in arguments',t=>{
  const d=tmp(t)
  const opts={url:'https://example.org/v1',key:'fixture-secret-003',models:['alpha'],api:'openai-completions'}
  const pi=spec('pi',{model:'alpha'},opts,d)
  assert(pi.args.includes('--no-tools')&&pi.args.includes('--no-extensions'))
  assert(!pi.args.includes('--no-mcp')&&!pi.args.includes('--no-approve'))
  const models=fs.readFileSync(path.join(d,'api/models.json'),'utf8')
  assert(!models.includes(opts.key))
  assert(models.includes('"apiKey":"MDTEX_PI_TOKEN"'))
  assert(!models.includes('"apiKey":"$MDTEX_PI_TOKEN"'))
  assert.equal(pi.env.MDTEX_PI_TOKEN,opts.key)
  assert(!pi.args.join().includes(opts.key))
  const claude=spec('claude',{},opts,d)
  assert(claude.args.includes('--bare')&&claude.args.includes('--strict-mcp-config'))
  assert.equal(claude.args[claude.args.indexOf('--tools')+1],'')
  assert(!claude.args.join().includes(opts.key))
  assert.equal(claude.env.ANTHROPIC_API_KEY,opts.key)
  const agy=spec('agy',{}, {},d)
  assert(agy.args.includes('--sandbox'))
  assert.equal(JSON.parse(agy.args[agy.args.indexOf('--settings')+1]).allowNonWorkspaceAccess,false)
})
test('stream decoders render text deltas only and require successful completion',()=>{
  for(const [id,delta,finish] of [
    ['pi',{type:'message_update',assistantMessageEvent:{type:'text_delta',delta:'A'}},{type:'message_end',message:{role:'assistant',content:[{type:'thinking',text:'not for UI'},{type:'text',text:'AB'}]}}],
    ['claude',{type:'stream_event',event:{delta:{type:'text_delta',text:'A'}}},{type:'result',subtype:'success',result:'AB'}],
    ['agy',{event:'step_update',step_update:{step_type:'agent_response',text_delta:'A'}},{event:'result',result:{status:'SUCCESS',response:'AB'}}]
  ]){
    const a=[],parser=events(id,v=>a.push(v))
    parser.receive(delta)
    assert.equal(parser.value(),'')
    parser.receive(finish)
    assert.equal(parser.value(),'AB')
    assert.deepEqual(a,['A'])
  }
  const bad=events('agy',()=>{})
  bad.receive({event:'init',init:{permission_mode:'incorrect'}})
  bad.receive({event:'result',result:{status:'SUCCESS',response:'ignored'}})
  assert.equal(bad.value(),'')
})
test('editor access requires host token, read-before-edit, explicit write enable and live task',async()=>{
  const calls=[]
  const s={busy:true,provider:'pi',buffers:{call:async(name,req,alive)=>{
    assert(alive())
    calls.push(name)
    return name==='mdtex_read'?{version:'v1',text:'original'}:{changes:1}
  }}}
  const simulate=(...actions)=>async(id,state,cfg,opts,prompt,stream)=>{
    const token=prompt.match(/MDTEX_ACTION_\w+/)[0]
    const action=actions.shift()
    if(action==='answer')return 'OK'
    const raw=token+' '+JSON.stringify({tool:action,tab:'a',version:'v1'})
    stream(raw.slice(0,9));stream(raw)
    assert.equal(state.stream,'')
    return raw
  }
  const run=(edit,...sequence)=>execute(s,{edit},'Current request',[],{},simulate(...sequence))
  await assert.rejects(run(false,'mdtex_edit'),/只读/)
  await assert.rejects(run(true,'mdtex_edit'),/先读取/)
  await assert.rejects(run(true,'other_tool'),/不支持/)
  assert(!calls.length)
  assert.equal(await run(true,'mdtex_read','mdtex_edit','answer'),'OK')
  assert.deepEqual(calls,['mdtex_read','mdtex_edit'])
  assert.equal(await execute(s,{edit:true},'q',[],{},async()=> 'MDTEX_ACTION_fake {}'),'MDTEX_ACTION_fake {}')
  assert.equal(calls.length,2)
  s.cancelled=true
  assert.equal(await run(true,'mdtex_read'),'')
  assert.equal(calls.length,2)
  const old={role:'assistant',text:'x'.repeat(36000)},last={role:'user',text:'latest'}
  assert.deepEqual(history([old,last]),[last])
})
