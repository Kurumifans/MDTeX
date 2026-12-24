'use strict'
// Never include this machine-local file in portable settings. Only an availability
// flag crosses back into the renderer. A key is always bound to one API endpoint.
const fs=require('node:fs')
const path=require('node:path')
const {createHash}=require('node:crypto')
const {identity}=require('./fileIdentity.cjs')
const names=Object.freeze({codex:'Codex',agy:'Antigravity',pi:'Pi',claude:'Claude Code'})
const choices=Object.keys(names)
function provider(id){
  if(typeof id!=='string'||!Object.hasOwn(names,id))throw Error('不支持的 Agent')
  return id
}
const localService=url=>['localhost','127.0.0.1','[::1]'].includes(new URL(url).hostname)
function endpoint(value){
  if(!value)return ''
  if(typeof value!=='string')throw Error('无效的 API 地址')
  let u
  try{u=new URL(value)}catch{throw Error('无效的 API 地址')}
  if(value.length>600||u.username||u.password||u.search||u.hash||!(u.protocol==='https:'||u.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname)))throw Error('请使用不含密钥的 HTTPS 地址。本机服务也支持回环 HTTP。')
  return u.href.replace(/\/+$/,'')
}
function clean(id,v={},allowEmpty=false){
  provider(id)
  if(id==='codex')return {}
  const models=[...new Set(String(v.models||'').split(/[,\n]/).map(s=>s.trim()).filter(Boolean))].slice(0,30)
  if(models.some(m=>!/^[a-zA-Z0-9][a-zA-Z0-9_./:@+-]{0,149}$/.test(m)||m.includes('..')))throw Error('模型名需为有效的 CLI 模型 ID')
  const url=id!=='agy'?endpoint(v.url):''
  const api=id==='pi'&&v.api==='anthropic-messages'?'anthropic-messages':'openai-completions'
  if(url&&id==='pi'&&!models.length&&!allowEmpty)throw Error('请为自定义 API 填写实际模型 ID')
  return {models,url,api}
}
const fileKey=file=>createHash('sha256').update(identity(path.resolve(file))).digest('hex')
function connections(dir,secure){
  const file=path.join(dir,'agent-connections.json')
  let config
  const read=()=>{
    if(config)return config
    try{
      const data=JSON.parse(fs.readFileSync(file,'utf8'))
      if(data.schema!==1||!data.docs||!data.options||!choices.includes(data.default))throw Error()
      config=data
    }catch(e){
      if(e.code!=='ENOENT')throw Error('无法读取 Agent 设置，已保留原文件')
      config={schema:1,default:'codex',docs:{},options:{}}
    }
    return config
  }
  function write(next){
    fs.writeFileSync(file+'.tmp',JSON.stringify(next),{mode:0o600})
    fs.renameSync(file+'.tmp',file)
    config=next
  }
  const secureKeys=()=>{
    try{return !!secure?.isEncryptionAvailable()&&(process.platform!=='linux'||!['basic_text','unknown'].includes(secure.getSelectedStorageBackend?.()||'unknown'))}catch{return false}
  }
  const selected=file=>{
    const id=read().docs[fileKey(file)]
    return choices.includes(id)?id:read().default
  }
  function select(file,id){
    const key=fileKey(file)
    const docs={...read().docs}
    if(id==='default')delete docs[key]
    else docs[key]=provider(id)
    write({...read(),docs})
  }
  function settings(id,allowEmpty=false){
    const v=read().options[provider(id)]
    return {...clean(id,v,allowEmpty),hasKey:!!v?.key}
  }
  function list(){
    return {names,default:read().default,secure:secureKeys(),options:Object.fromEntries(choices.map(k=>[k,settings(k)]))}
  }
  // A changed remote service must never inherit the previous service's transcript.
  // The scope stays stable across key rotation and model changes.
  function scope(id){
    const {url,api}=settings(id)
    if(!url)return id
    const key=createHash('sha256').update(url+'\0'+(id==='pi'?api:'messages')).digest('hex')
    return id+'-'+key.slice(0,32)
  }
  function save(v){
    const id=provider(v.id)
    const next=clean(id,v)
    const old=read().options[id]
    if(id==='claude'||id==='pi'){
      const changed=next.url!==(old?.url||'')||id==='pi'&&next.url&&next.api!==old?.api
      if(v.key){
        if(typeof v.key!=='string'||v.key.length>8192||/[\s\0]/.test(v.key))throw Error('密钥格式无效')
        if(!secureKeys())throw Error('系统密钥存储不可用，请使用 CLI 自身的凭据配置')
        next.key=secure.encryptString(v.key).toString('base64')
      }else if(!changed&&!v.remove&&old?.key)next.key=old.key
      if(next.url&&!next.key&&!localService(next.url)&&!(v.remove&&!changed&&old?.key))throw Error('自定义远程服务需要单独的 API 密钥')
      if(id==='pi'&&next.key&&!next.url)throw Error('请为 Pi 指定兼容的 API 地址，或直接使用 Pi 自身的配置')
    }
    write({...read(),default:provider(v.default),options:{...read().options,[id]:next}})
    return list()
  }
  function runtime(id,allowEmpty=false){
    const options=settings(id,allowEmpty)
    if(options.url&&!options.hasKey&&!localService(options.url))throw Error('请先为当前 API 配置密钥')
    if(options.hasKey){
      try{
        if(!secureKeys())throw Error()
        options.key=secure.decryptString(Buffer.from(read().options[id].key,'base64'))
      }catch{throw Error('无法读取系统密钥，请在 Agent 与 API 设置中重新填写')}
    }
    return options
  }
  function models(id){
    const efforts=id==='claude'?['low','medium','high','xhigh','max']:id==='pi'?['off','minimal','low','medium','high','xhigh','max']:['low','medium','high','xhigh','max']
    return settings(id).models.map(name=>({id:name,name,efforts,fast:false,inheritedFast:false,defaultEffort:''}))
  }
  async function discover(id,override={}){
    provider(id)
    if(id==='codex'||id==='agy')throw Error('该 Agent 使用本机 CLI，不能从 API 自动检测模型')
    const saved=runtime(id,true)
    const hasUrl=Object.prototype.hasOwnProperty.call(override,'url')
    const url=hasUrl?endpoint(override.url):saved.url
    const key=Object.prototype.hasOwnProperty.call(override,'key')&&override.key
      ?String(override.key)
      :(url===saved.url?saved.key:'')
    if(!url)throw Error('请先填写 API 地址，再检测模型')
    const controller=new AbortController()
    const timeout=setTimeout(()=>controller.abort(),15000)
    try{
      const response=await fetch(url+'/models',{method:'GET',headers:{accept:'application/json',...(key?{authorization:'Bearer '+key}:{})},signal:controller.signal})
      if(!response.ok)throw Error('模型检测失败（HTTP '+response.status+'）')
      const payload=await response.json()
      const ids=Array.isArray(payload?.data)?payload.data.map(item=>typeof item?.id==='string'?item.id.trim():'').filter(Boolean):[]
      const unique=[...new Set(ids)].filter(value=>/^[a-zA-Z0-9][a-zA-Z0-9_./:@+-]{0,149}$/.test(value)&&!value.includes('..')).slice(0,30)
      if(!unique.length)throw Error('接口未返回可用模型，请检查 API 地址和协议')
      return unique
    }catch(error){
      if(error?.name==='AbortError')throw Error('模型检测超时，请检查网络或 API 地址')
      throw error
    }finally{clearTimeout(timeout)}
  }
  return {settings,select,selected,list,save,runtime,models,discover,scope}
}
module.exports={connections,names,choices,provider,clean,endpoint}
