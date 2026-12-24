// Checkpoints are private to an existing editable file. Do not let the renderer
// pick a path, key or baseline. A changed disk file never receives a stale draft.
const {app,safeStorage}=require('electron')
const {createHash,randomUUID}=require('node:crypto')
const fs=require('node:fs')
const path=require('node:path')
const {identity:key}=require('./fileIdentity.cjs')
const max=8*1024*1024
const hash=(data)=>createHash('sha256').update(data).digest('hex')
function target(s){
  return s.file&&['txt','docx'].includes(s.type)&&path.join(app.getPath('userData'),'reader-review',hash(key(s.file))+'.bin')
}
function exists(s){
  const file=target(s)
  return !!file&&fs.existsSync(file)
}
function usable(){
  return safeStorage.isEncryptionAvailable()&&(process.platform!=='linux'||safeStorage.getSelectedStorageBackend()!=='basic_text')
}
function queue(s,operation){
  s.queue=Promise.resolve(s.queue).catch(()=>{}).then(operation)
  return s.queue
}
function clear(s){
  const file=target(s)
  if(!file||s.blocked||(!s.queue&&!s.checkpoint))return
  return queue(s,async()=>{
    if(!s.blocked){await fs.promises.rm(file,{force:true});s.checkpoint=false}
  })
}
function run(s,action,payload){
  const file=target(s)
  if(!file||(!s.digest&&!s.bytes))throw Error('请先打开可编辑文稿。')
  if(action==='clear')return clear(s)
  if(action!=='read'&&action!=='write')throw Error('未知的恢复请求。')
  if(!usable())throw Error('系统密钥存储不可用，无法加密审阅恢复记录。')
  const base=s.digest||hash(s.bytes)
  const id=path.basename(file)
  return queue(s,async()=>{
    if(s.blocked)throw Error('旧审阅记录已保护，请确认原稿版本。')
    if(action==='read'){
      try{
        if((await fs.promises.stat(file)).size>2*max)throw Error()
        const record=JSON.parse(safeStorage.decryptString(await fs.promises.readFile(file)))
        if(record.id!==id||record.base!==base||record.schema!==1)throw Error()
        s.checkpoint=true
        return record.payload
      }catch{
        s.blocked=true
        throw Error('审阅草稿与磁盘版本不符或无法解密，已保留原记录，未自动套用。')
      }
    }
    if(!payload||typeof payload.text!=='string'||payload.text.length>max)throw Error('审阅草稿较大，无法自动恢复。')
    const plain=JSON.stringify({schema:1,id,base,payload})
    if(Buffer.byteLength(plain)>max)throw Error('审阅草稿超过 8 MB，请及时完成审阅并保存。')
    const tmp=file+'.'+randomUUID()+'.tmp'
    await fs.promises.mkdir(path.dirname(file),{recursive:true,mode:0o700})
    try{
      await fs.promises.writeFile(tmp,safeStorage.encryptString(plain),{flag:'wx',mode:0o600})
      await fs.promises.rename(tmp,file)
      s.checkpoint=true
    }finally{await fs.promises.rm(tmp,{force:true}).catch(()=>{})}
  })
}
module.exports={exists,run,clear}
