'use strict'
const path=require('node:path')
const fs=require('node:fs/promises')
const {randomUUID}=require('node:crypto')
const {identity,allowed}=require('./fileIdentity.cjs')
const {describe}=require('./formats.cjs')
const ignored=new Set(['node_modules','dist','target','build','__pycache__'])
// Only an explicit search walks directories. No watchers, permanent index,
// access tokens or Agent root changes. Tickets die on navigation or cancellation.
function searchSession(){
  let search
  const cancel=()=>{search=undefined}
  async function find(key,root,query,content=false){
    cancel()
    if(!key||!root||!path.isAbsolute(root))throw Error('请先打开项目文稿')
    if(typeof query!=='string'||query.length>140||content&&query.trim().length<2)throw Error('正文搜索至少需要两个字')
    if(path.dirname(root)===root)throw Error('请先在工作区中指定项目文件夹，避免搜索整块磁盘')
    const session=search={key,root,hits:new Map()}
    const paths=[root],result=[]
    let checked=0,bytes=0,limited=false,skipped=0
    const needle=query.trim().toLowerCase()
    async function visit(dir){
      const entries=await fs.opendir(dir).catch(()=>null)
      if(!entries){skipped++;return}
      for await(const entry of entries){
        if(session!==search)return
        if(++checked>12000||result.length>=120){limited=true;return}
        if(entry.name.startsWith('.')||entry.isSymbolicLink())continue
        const file=path.join(dir,entry.name)
        if(entry.isDirectory()){
          if(!ignored.has(entry.name)&&paths.length<1200)paths.push(file)
          continue
        }
        if(!entry.isFile())continue
        const type=describe(file)
        if(!type)continue
        const name=path.relative(root,file)
        let quote,at,context
        if(content){
          if(type.edit!=='text'||!allowed(root,file))continue
          if(bytes>=24*1024*1024){limited=true;return}
          const size=(await fs.stat(file).catch(()=>null))?.size
          if(!size||size>1024*1024){skipped++;continue}
          bytes+=size
          const raw=await fs.readFile(file).catch(()=>null)
          if(!raw||raw.includes(0)){skipped++;continue}
          let text
          try{text=require('./textCodec.cjs').decodeText(raw).text}catch{skipped++;continue}
          const index=text.toLowerCase().indexOf(needle)
          if(index<0)continue
          at=text.slice(0,index).split(/\r\n?|\n/).length
          quote=text.slice(index,index+needle.length)
          context=text.slice(Math.max(0,index-32),index+56).replace(/\s+/g,' ')
        }else if(!name.toLowerCase().includes(needle))continue
        const ticket=randomUUID()
        result.push({name,ticket,at,context})
        session.hits.set(ticket,{file,at,quote})
      }
    }
    const realRoot=await fs.realpath(root)
    for(let i=0;i<paths.length&&i<1200;i++){
      const dir=paths[i]
      const canonical=await fs.realpath(dir).catch(()=>null)
      if(canonical&&identity(path.resolve(realRoot,path.relative(root,dir)))===identity(canonical))await visit(dir)
      if(search!==session)return {cancelled:true,items:[]}
      if(limited)break
    }
    return {items:result.sort((a,b)=>a.name.localeCompare(b.name)),limited:limited||paths.length>=1200,checked,skipped}
  }
  function take(key,ticket){
    const entry=search?.hits.get(ticket)
    if(!entry||search.key!==key||!allowed(search.root,entry.file)||!describe(entry.file))
      throw Error('搜索结果已过期，请重新搜索')
    cancel()
    return entry
  }
  return {find,cancel,take}
}
module.exports={searchSession}
