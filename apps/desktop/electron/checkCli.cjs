const {spawn}=require('node:child_process')
const {createInterface}=require('node:readline')
const os=require('node:os'),path=require('node:path'),fs=require('node:fs')
const {command,configure,pathsFor}=require('./platform.cjs')
const home=os.homedir()
function check(){
  const env={...process.env,PATH:pathsFor(home,process.env).join(path.delimiter)}
  configure(path.join(home,'Library/Application Support/MDTeX'))
  const file=command('codex',env,home)
  delete env.ELECTRON_RUN_AS_NODE
  console.log('Codex CLI',file)
  const db=path.join(home,'Library/Application Support/MDTeX/CodexRuntime')
  fs.mkdirSync(db,{recursive:true,mode:0o700})
  if(fs.lstatSync(db).isSymbolicLink())throw Error('独立目录无效')
  env.CODEX_SQLITE_HOME=db
  const child=spawn(file,['app-server','-c','sqlite_home='+JSON.stringify(db),'-c','log_dir='+JSON.stringify(path.join(db,'log'))],{cwd:home,env,shell:false,stdio:['pipe','pipe','ignore']})
  let done=false
  function finish(msg,ok=false){
    if(done)return
    done=true
    clearTimeout(timer)
    console.log(msg)
    process.exitCode=ok?0:1
    child.stdin.end()
    setTimeout(()=>{if(child.exitCode===null)child.kill()},1000).unref()
  }
  const timer=setTimeout(()=>finish('CLI 连接超时，请检查 CLI 是否能正常启动。'),20000)
  const failed=()=>finish('CLI 连接中断，请在终端检查 codex --version。')
  child.once('error',failed);child.once('close',failed);child.stdin.on('error',failed)
  const send=data=>child.stdin.write(JSON.stringify(data)+'\n')
  createInterface({input:child.stdout}).on('line',line=>{
    let m
    try {m=JSON.parse(line)} catch {return}
    if(done||m.method)return
    if(m.error)return finish('CLI 不支持当前握手，请检查 CLI 版本。')
    if(m.id===1){
      send({method:'initialized',params:{}})
      send({id:2,method:'account/read',params:{refreshToken:false}})
    }else if(m.id===2){
      if(m.result?.account)return finish('连接成功，CLI 已登录。未发送消息。',true)
      if(m.result?.requiresOpenaiAuth===false)return finish('连接成功，当前提供方无需 OpenAI 登录。',true)
      finish('CLI 已连接，尚未登录。请在终端运行 codex login。')
    }
  })
  send({id:1,method:'initialize',params:{clientInfo:{name:'mdtex',title:'MDTeX',version:require('../package.json').version},capabilities:{experimentalApi:true}}})
}
try{check()}catch(e){console.error(e.message);process.exitCode=1}
