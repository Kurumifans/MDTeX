// Keep one warm CLI. The durable thread belongs to one encrypted document conversation.
const os=require('node:os')
const fs=require('node:fs')
const path=require('node:path')
const {spawn}=require('node:child_process')
const {createInterface}=require('node:readline')
const {app}=require('electron')
const {sameRoot,identity}=require('./fileIdentity.cjs')
let resident
const idleMs=30*60*1000
const pressureInterval=15000
function disarm(r){
  clearTimeout(r.timer)
  clearTimeout(r.pressure)
}
function idle(r){
  const check=()=>{
    if(resident!==r||r.turn||r.session.busy)return
    const low=Math.min(4*1024**3,Math.max(1024**3,os.totalmem()*0.1))
    if(os.freemem()<low){release(r.session);return}
    r.pressure=setTimeout(check,pressureInterval)
    r.pressure.unref()
  }
  r.timer=setTimeout(()=>{if(resident===r&&!r.turn&&!r.session.busy)release(r.session)},idleMs)
  r.timer.unref()
  r.pressure=setTimeout(check,pressureInterval)
  r.pressure.unref()
}
function release(s){
  if(resident&&(!s||resident.session===s))return close(resident)
}
function close(r){
  if(resident===r)resident=null
  if(r.closed)return r.closed
  disarm(r)
  r.editor?.close()
  r.closed=new Promise(resolve=>{
    if(r.child.exitCode!=null||r.ended)resolve()
    else r.child.once('close',resolve)
  })
  r.child.stdin.end()
  const timer=setTimeout(()=>{if(r.child.exitCode===null)r.child.kill()},4000)
  timer.unref()
  r.child.once('close',()=>clearTimeout(timer))
  return r.closed
}
app.on('will-quit',()=>release())

// Never put an MDTeX rollout in the desktop client's recent list. Only the CLI
// follows these links; MDTeX doesn't parse or copy credentials or provider secrets.
function runtimeHome(){
  const shared=process.env.CODEX_HOME||path.join(app.getPath('home'),'.codex')
  const home=path.join(app.getPath('userData'),'CodexRuntime')
  fs.mkdirSync(home,{recursive:true,mode:0o700})
  if(fs.lstatSync(home).isSymbolicLink()||identity(path.resolve(shared))===identity(path.resolve(home))||sameRoot(shared,home))
    throw Error('Codex 独立会话目录不可用')
  // POSIX uses the signed-in CLI's home (including macOS Keychain). Keep the
  // MDTeX thread index and logs separate without exporting login credentials.
  if(process.platform!=='win32')return home
  const links=['auth.json','config.toml','AGENTS.md']
  // Resolve existing local skill bundles without sharing state DBs, thread logs,
  // user memories, remote download staging, or the CLI-managed .system directory.
  for(const group of ['skills','plugins/cache','.tmp/bundled-marketplaces']){
    const dir=path.join(shared,group)
    if(!fs.existsSync(dir))continue
    for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
      if(entry.name.startsWith('.')||entry.name.includes('.staging-')||entry.name.endsWith('-remote'))continue
      if(group==='.tmp/bundled-marketplaces'&&entry.name!=='openai-bundled')continue
      if(entry.isDirectory()||entry.isSymbolicLink())links.push(path.join(group,entry.name))
    }
  }
  for(const name of links){
    const source=path.join(shared,name),dest=path.join(home,name)
    if(!fs.existsSync(source))continue
    const stat=fs.lstatSync(dest,{throwIfNoEntry:false})
    if(stat){
      if(stat.isSymbolicLink()&&path.resolve(home,fs.readlinkSync(dest)).toLowerCase()!==path.resolve(source).toLowerCase())
        throw Error('Codex 登录或配置目录已改变，请检查独立配置')
      continue
    }
    fs.mkdirSync(path.dirname(dest),{recursive:true})
    try{fs.symlinkSync(source,dest,fs.statSync(source).isDirectory()?'dir':'file')}
    catch{throw Error('无法关联 Codex 登录或配置，请为 MDTeX 独立目录配置 CLI。')}
  }
  return home
}
function connect(exe,s,config,maintenance=false,editor){
  const env={...process.env}
  for(const k in env)if(/^CODEX_/i.test(k)&&k!=='CODEX_HOME')delete env[k]
  // Store execution aliases fail CreateProcessAsUserW with access denied
  // under the Windows restricted token. Use Codex's packaged pwsh here only.
  if(process.platform==='win32' && env.ProgramFiles){
    const packages=path.join(env.ProgramFiles,'WindowsApps')
    try{
      const names=fs.readdirSync(packages).filter(n=>n.startsWith('OpenAI.CodexPrimaryRuntime.')&&n.endsWith('__3k8sg7r9htsxt'))
      for(const name of names.sort((a,b)=>b.localeCompare(a,'en',{numeric:true}))){
        const dir=path.join(packages,name,'dependencies','native','powershell')
        if(!fs.existsSync(path.join(dir,'pwsh.exe')))continue
        const key=Object.keys(env).find(k=>k.toLowerCase()==='path')||'Path'
        env[key]=dir+';'+(env[key]||'')
        break
      }
    }catch{ /* Keep the CLI's normal shell resolution on other systems. */ }
  }
  env.CODEX_SQLITE_HOME=runtimeHome()
  if(process.platform==='win32')env.CODEX_HOME=env.CODEX_SQLITE_HOME
  const args=['app-server',...(process.platform==='win32'?['--stdio','-c','windows.sandbox="unelevated"']:[]),'-c','approval_policy="never"','-c','sandbox_mode="workspace-write"']
  if(editor){
    env.MDTEX_EDITOR_TOKEN=editor.secret
    args.push('-c','mcp_servers.mdtex_editor.url='+JSON.stringify(editor.url),
      '-c','mcp_servers.mdtex_editor.bearer_token_env_var="MDTEX_EDITOR_TOKEN"',
      '-c','mcp_servers.mdtex_editor.required=true',
      '-c','mcp_servers.mdtex_editor.tools.mdtex_read.approval_mode="approve"',
      '-c','mcp_servers.mdtex_editor.tools.mdtex_edit.approval_mode="approve"')
  }
  // Scope live search and command networking to this app-server only.
  const online=!maintenance && config.online===true
  args.push('-c',online?'web_search="live"':'web_search="disabled"','-c','sandbox_workspace_write.network_access='+online,
    '-c','sandbox_workspace_write.exclude_tmpdir_env_var=true','-c','sandbox_workspace_write.exclude_slash_tmp=true')
  // The unelevated Windows sandbox alone does not block all HTTP clients.
  // Limit proxy overrides to tool subprocesses, never the model connection.
  if(!online)for(const key of ['HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','NO_PROXY']){
    args.push('-c','shell_environment_policy.set.'+key+'='+JSON.stringify(key==='NO_PROXY'?'':'http://127.0.0.1:9'))
  }
  args.push('-c','sqlite_home='+JSON.stringify(env.CODEX_SQLITE_HOME),'-c','log_dir='+JSON.stringify(path.join(env.CODEX_SQLITE_HOME,'log')))
  if(config.window){
    args.push('-c','model_context_window='+config.window)
    args.push('-c','model_auto_compact_token_limit='+Math.floor(config.capacity*0.82))
  }
  const child=spawn(exe,args,{env,cwd:s.root,windowsHide:true,shell:false,stdio:['pipe','pipe','pipe']})
  const r={session:s,id:s.id,signature:JSON.stringify(config),editor,child,serial:0,steps:0}
  if(!maintenance)resident=r
  const pending=new Map()
  function fail(error){
    close(r)
    for(const op of pending.values())op.reject(error)
    pending.clear()
    r.turn?.reject(error)
  }
  const send=obj=>child.stdin.write(JSON.stringify(obj)+'\n')
  r.rpc=(method,params)=>new Promise((resolve,reject)=>{
    if(r.closed)return reject(Error('Codex 连接已关闭'))
    const id=++r.serial
    const timer=setTimeout(()=>{pending.delete(id);reject(Error('Codex 请求超时，请检查连接'))},60000)
    pending.set(id,{resolve:v=>{clearTimeout(timer);resolve(v)},reject:e=>{clearTimeout(timer);reject(e)}})
    send({id,method,params})
  })
  child.stderr.resume()
  child.once('error',fail)
  child.stdin.on('error',fail)
  child.once('close',()=>{r.ended=true;fail(Error('Codex 连接已关闭，请检查登录与网络。'))})
  createInterface({input:child.stdout,crlfDelay:Infinity}).on('line',line=>{
    if(r.closed)return
    let msg
    try{msg=JSON.parse(line)}catch{return}
    const {id,method,params:p,result,error}=msg
    if(id!=null&&method){
      // Never approve a request to escalate permissions.
      send({id,error:{code:-32601,message:'Unsupported client request'}})
      return
    }
    if(id!=null){
      const op=pending.get(id)
      pending.delete(id)
      if(error)op?.reject(Error(String(error.message).slice(0,500)))
      else op?.resolve(result)
      return
    }
    if(!r.tid||p?.threadId!==r.tid||s.cancelled)return
    const item=p.item
    if(method==='thread/tokenUsage/updated')r.capacity=p.tokenUsage?.modelContextWindow
    if(!r.turn)return
    const previous=s.status
    if(method==='item/agentMessage/delta'&&typeof p.delta==='string'){
      if(r.streamId!==p.itemId){s.stream='';r.streamId=p.itemId}
      s.stream+=p.delta
      s.notify?.()
    }
    if(method==='turn/started'){
      s.status='正在处理…'
      r.turn.id=p.turn?.id
    }
    if(method==='item/started'){
      if(item.type==='agentMessage'){s.stream='';r.streamId=item.id;s.notify?.()}
      if(item.type==='mcpToolCall'&&item.server==='mdtex_editor')s.status=item.tool==='mdtex_edit'?'正在修改编辑器草稿…':'正在读取编辑器草稿…'
      if(item.type==='commandExecution')s.status='正在执行 · '+ ++r.steps
      if(item.type==='fileChange')s.status='正在修改文件…'
      if(item.type==='contextCompaction')s.status='正在压缩上下文…'
    }
    if(method==='item/completed'&&item.type==='agentMessage'&&item.text){
      r.answer=item.text
      s.stream=item.text
      s.status=''
      s.notify?.()
    }
    if(method==='item/completed'&&item.type==='contextCompaction')r.compactions=(r.compactions||0)+1
    if(method==='item/completed'&&item.type==='fileChange'&&item.status==='completed')s.written?.(item.changes)
    if(previous!==s.status)s.notify?.()
    if(method==='turn/completed'&&r.turn){
      const op=r.turn
      r.turn=null
      if(p.turn.status==='completed'){
        r.completedTurn=p.turn.id||op.id
        op.resolve(r.answer)
      }
      else op.reject(Error(p.turn.error?.message?.slice(0,500)||'任务未完成'))
    }
  })
  r.initialize=async fork=>{
    await r.rpc('initialize',{clientInfo:{name:'mdtex',title:'MDTeX',version:require('../package.json').version},capabilities:{experimentalApi:true}})
    send({method:'initialized',params:{}})
    if(maintenance)return
    if(process.platform!=='win32'){
      const login=await r.rpc('account/read',{refreshToken:false})
      if(!login?.account&&login?.requiresOpenaiAuth!==false)throw Error('请在终端登录 Codex CLI 后重试。')
    }
    const options={cwd:s.root,model:config.model||null,approvalPolicy:'never',
      sandbox:'workspace-write',developerInstructions:config.instructions}
    let init
    if(fork){
      let lastTurnId
      try{
        if(fork.threadId)lastTurnId=await boundary(r,fork)
        if(lastTurnId){
          init=await r.rpc('thread/fork',{...options,threadId:fork.threadId,lastTurnId,ephemeral:false,excludeTurns:true})
          if(init.thread.id===fork.threadId)throw Error('未建立独立分支，已停止')
          r.resumed=true
        }
      }catch(e){
        if(!fork.threadId||(!missing(e,fork.threadId)&&e.message!=='thread not loaded: '+fork.threadId))throw e
      }
      if(!init)fork.textOnly=true
    }else if(s.nativeId){
      try{
        init=await r.rpc('thread/resume',{...options,threadId:s.nativeId,excludeTurns:true})
        if(init.thread.id!==s.nativeId)throw Error('Codex 返回的对话不匹配')
        r.resumed=true
      }catch(e){
        // Never turn a transport or permission failure into a new conversation.
        if(!missing(e,s.nativeId))throw e
        r.missing=true
      }
    }
    init??=await r.rpc('thread/start',{...options,ephemeral:false})
    const scope=init.sandbox
    if(init.thread.ephemeral!==false||!init.thread.id||init.approvalPolicy!=='never'||
      scope?.type!=='workspaceWrite'||!Array.isArray(scope.writableRoots)||scope.writableRoots.length||scope.networkAccess!==online||
      !scope.excludeTmpdirEnvVar||!scope.excludeSlashTmp||
      !init.cwd||!sameRoot(init.cwd,s.root))
      throw Error('无法确认 Codex 项目写入边界，已停止。')
    r.tid=init.thread.id
  }
  r.start=(method,params)=>new Promise((resolve,reject)=>{
    r.turn={resolve,reject}
    r.answer=''
    r.completedTurn=undefined
    r.rpc(method,{threadId:r.tid,...params}).catch(reject)
  })
  return r
}
// Old records have no turn IDs. Only accept an exact ordered match of user
// messages from the start. A failed RPC must never silently fork the latest turn.
async function boundary(r,{threadId,prefix}){
  const users=prefix.filter(m=>m.role==='user')
  if(users.at(-1)?.turnId)return users.at(-1).turnId
  let cursor,matched=0
  do{
    const page=await r.rpc('thread/turns/list',{threadId,sortDirection:'asc',itemsView:'full',limit:32,cursor})
    for(const turn of page.data){
      const prompts=turn.items.filter(i=>i.type==='userMessage')
      if(prompts.length!==1||turn.status!=='completed')return
      const input=prompts[0].content
      const expected=users[matched].text
      if(input.length!==1||input[0].type!=='text')return
      const raw=input[0].text
      const marker='\n本次用户请求\n'
      const cut=raw.indexOf(marker)
      if(raw!==expected&&(cut<0||raw.slice(cut+marker.length)!==expected))return
      if(++matched===users.length)return turn.id
    }
    cursor=page.nextCursor
  }while(cursor)
}
// Restore messages as distinct turns. Keep oversized archives out of any one request.
async function restore(r,messages,capacity){
  let items=[],bytes=0
  const limit=Math.floor((capacity||258400)*0.63)
  const flush=async compact=>{
    if(!items.length)return
    await r.rpc('thread/inject_items',{threadId:r.tid,items})
    if(compact)await r.start('thread/compact/start',{})
    items=[];bytes=0
  }
  for(const {role,text} of messages){
    const user=role==='user'
    for(let i=0;i<text.length;){
      let end=Math.min(i+24000,text.length)
      if(end<text.length&&/[\uD800-\uDBFF]/.test(text[end-1]))end--
      const part=text.slice(i,end),size=Buffer.byteLength(part)+48
      if(bytes+size>limit)await flush(true)
      items.push({role:user?'user':'assistant',type:'message',content:[{type:user?'input_text':'output_text',text:part}]})
      bytes+=size;i=end
    }
  }
  await flush(false)
}
const missing=(e,id)=>e.message==='no rollout found for thread id '+id
// Delete only IDs read from the encrypted history, never renderer-supplied identifiers.
async function removeThreads(exe,s,ids){
  await release(s)
  const r=connect(exe,s,{},true)
  try{
    await r.initialize()
    for(const threadId of new Set(ids)){
      try{await r.rpc('thread/delete',{threadId})}
      catch(e){if(!missing(e,threadId))throw e}
    }
  }finally{close(r)}
}
async function execute(exe,s,config,text,messages,checkpoint,speed,fork,onTurn){
  if(resident&&(resident.session!==s||resident.id!==s.id||resident.signature!==JSON.stringify(config)))release()
  const fresh=!resident
  let r=resident
  if(!r){
    const editor=s.buffers?await require('./editorBridge.cjs').listen(s):null
    try{r=connect(exe,s,config,false,editor)}catch(e){editor?.close();throw e}
  }
  disarm(r)
  s.child=r.child
  r.steps=0
  try{
    if(fresh){
      if(messages.length){s.status=fork?'正在创建对话分支…':'正在恢复对话…';s.notify?.()}
      await r.initialize(fork)
      if(fork&&r.resumed)checkpoint(r.tid,false)
      if(!r.resumed){
        try{
          await restore(r,messages,config.capacity)
          checkpoint(r.tid,r.missing)
        }catch(e){
          // No user turn has been submitted yet. Discard incomplete imports.
          if(!r.closed)await r.rpc('thread/delete',{threadId:r.tid}).catch(()=>{})
          throw e
        }
      }
    }
    // Per-turn overrides keep the resident CLI and native thread intact.
    const answer=await r.start('turn/start',{
      input:[{type:'text',text}],
      ...(config.effort?{effort:config.effort}:{}),
      ...(speed?{serviceTierForTurn:speed}:{}),
    })
    if(!answer)throw Error('未收到回复')
    if(r.completedTurn)onTurn?.(r.completedTurn)
    idle(r)
    return answer
  }catch(e){
    release(s)
    throw e
  }
}
module.exports={execute,release,removeThreads}

