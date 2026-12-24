// Private MCP endpoint owned by the warm CLI. No file or renderer is
// addressable except by an opaque handle issued for this specific turn.
const http = require('node:http')
const { randomBytes, createHash } = require('node:crypto')
const path = require('node:path')
const fs = require('node:fs')
const str = { type:'string' }
const object = (properties,required) => ({type:'object',properties,required,additionalProperties:false})
const tools = [
  {name:'mdtex_read',description:'Read a live MDTeX tab, including unsaved edits. Use the tab handle from this turn. Optional start is 1-based line, find is a literal search. Returns version and a page of plain text. To continue, pass nextOffset as offset.',
    inputSchema:object({tab:str,start:{type:'integer',minimum:1},offset:{type:'integer',minimum:0},find:str},['tab'])},
  {name:'mdtex_edit',description:'Apply exact, separate replacements to the live editor only. Use version from mdtex_read. Each before must be unique in that version, include minimal context. Only use empty before for an empty document. No disk save. Send all independent edits for a tab together.',
    inputSchema:object({tab:str,version:str,changes:{type:'array',minItems:1,maxItems:80,items:object({before:str,after:str},['before','after'])}},['tab','version','changes'])}
]
const digest = value => createHash('sha256').update(value).digest('hex').slice(0,24)
const normalize = s=>s.replace(/\r\n?/g,'\n')
function replacements(text,changes) {
  if(!Array.isArray(changes)||!changes.length||changes.length>80)throw Error('每批需要 1 至 80 处修改')
  const edits=changes.map(c=>{
    if(typeof c?.before!=='string'||typeof c.after!=='string'||c.after.includes('\0'))throw Error('无效替换')
    let a=normalize(c.before),b=normalize(c.after)
    const at=text.indexOf(a)
    if(at<0||(!a&&text)||text.lastIndexOf(a)!==at)throw Error('原文不存在或不唯一，请重读并提供相邻文字')
    if(a===b)throw Error('替换前后相同')
    let l=0,r=0
    while(l<a.length&&a[l]===b[l])l++
    if(l&&/[\uD800-\uDBFF]/.test(a[l-1]))l--
    while(r<Math.min(a.length,b.length)-l&&a[a.length-1-r]===b[b.length-1-r])r++
    if(r&&/[\uDC00-\uDFFF]/.test(a[a.length-r]))r--
    // Avoid showing part of an English word as the entire change.
    const word=x=>x!==undefined&&/[a-zA-Z0-9]/.test(x)
    if(l<a.length-r&&l<b.length-r){
      while(l&&word(a[l-1])&&word(a[l])&&word(b[l]))l--
      while(r&&word(a[a.length-r])&&word(a[a.length-r-1])&&word(b[b.length-r-1]))r--
    }
    return {from:at+l,to:at+a.length-r,insert:b.slice(l,b.length-r)}
  }).sort((a,b)=>a.from-b.from)
  for(let i=1;i<edits.length;i++){
    if(edits[i].from<edits[i-1].to||edits[i].from===edits[i-1].from)throw Error('修改有重叠，请合并后重试')
  }
  return edits
}
const {describe}=require('./formats.cjs')
const {allowed}=require('./fileIdentity.cjs')
const supported=file=>['text','runs'].includes(describe(file)?.edit)
function project(root,items,access) {
  const tabs=new Map(),versions=new Map(),updated=new Set()
  const nonce=randomBytes(8).toString('hex')
  const task='task-'+nonce
  for(const item of items){
    if(!supported(item.file)||!allowed(root,item.file))continue
    const tab='t'+(tabs.size+1)+'_'+nonce
    tabs.set(tab,{key:item.key,file:item.file})
  }
  if(!tabs.size)return
  const list=[...tabs].map(([tab,{file}])=>({tab,path:path.relative(root,file).split(path.sep).join('/')}))
  return {list,updated,task,async call(name,args,valid){
    const target=tabs.get(args?.tab)
    if(!target||!allowed(root,target.file)||!valid())throw Error('标签页不可用或不在当前项目')
    const {tab}=args
    if(name==='mdtex_read'){
      const result=await access(target,{},valid)
      const text=result.text
      if(typeof text!=='string')throw Error('无法读取此文稿')
      const version=digest(tab+'\0'+text)
      versions.set(tab,version)
      let pos=0,start=1
      if(args.offset!=null){
        if(!Number.isSafeInteger(args.offset)||args.offset<0||args.offset>text.length)throw Error('无效起点')
        pos=args.offset
        for(let i=0;i<pos;i++)if(text.charCodeAt(i)===10)start++
      }
      const line=args.start??1
      if(!Number.isSafeInteger(line)||line<1)throw Error('起始行无效')
      while(start<line&&pos<text.length){
        const p=text.indexOf('\n',pos)
        if(p<0)throw Error('已到文末')
        pos=p+1;start++
      }
      if(args.find){
        const hit=text.indexOf(String(args.find),pos)
        if(hit<0)throw Error('未找到指定文本')
        pos=Math.max(text.lastIndexOf('\n',hit-1)+1,hit-1500)
        start=1
        for(let i=0;i<pos;i++)if(text.charCodeAt(i)===10)start++
      }
      let end=Math.min(text.length,pos+24000)
      if(end<text.length){
        const boundary=text.lastIndexOf('\n',end-1)+1
        if(boundary>pos)end=boundary
        else if(/[\uD800-\uDBFF]/.test(text[end-1]))end--
      }
      return {tab,version,start,text:text.slice(pos,end),more:end<text.length,nextOffset:end<text.length?end:undefined,locked:!!result.locked}
    }
    if(name!=='mdtex_edit'||!args.version||versions.get(tab)!==args.version)throw Error('请先使用 mdtex_read 读取当前版本')
    const {text,locked}=await access(target,{},valid)
    if(locked)throw Error('文稿已锁定，请用户解锁后再修改')
    if(digest(tab+'\0'+text)!==args.version)throw Error('用户已修改文稿，请重读并保留最新编辑')
    const changes=replacements(text,args.changes)
    if(!allowed(root,target.file)||!valid())throw Error('项目范围已变化')
    const {count}=await access(target,{expected:text,changes,task},valid)
    if(count!==changes.length)throw Error('编辑未生效，请检查标签页')
    versions.delete(tab)
    updated.add(list.find(t=>t.tab===tab).path)
    return {tab,count,status:'applied to editor, pending user review, not saved'}
  }}
}
async function listen(s){
  const secret=randomBytes(32).toString('hex')
  const server=http.createServer(async(req,res)=>{
    const reply=(status,obj)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(obj?JSON.stringify(obj):'')}
    if(req.headers.origin||req.url!=='/mcp'||req.headers.authorization!=='Bearer '+secret)return reply(403)
    if(req.method!=='POST')return reply(405)
    try {
      let size=0,parts=[]
      for await(const chunk of req){
        if((size+=chunk.length)>1024*1024)return reply(413)
        parts.push(chunk)
      }
      const {id,method,params}=JSON.parse(Buffer.concat(parts).toString())
      if(id==null)return reply(202)
      const send=result=>reply(200,{jsonrpc:'2.0',id,result})
      if(method==='initialize')return send({protocolVersion:params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'mdtex_editor',version:require('../package.json').version}})
      if(method==='tools/list')return send({tools})
      if(method==='ping')return send({})
      if(method!=='tools/call')return reply(200,{jsonrpc:'2.0',id,error:{code:-32601,message:'Method not found'}})
      const turn=s.buffers
      const valid=()=>turn&&s.buffers===turn&&s.busy&&!s.cancelled
      try{
        if(!valid())throw Error('没有正在执行的编辑任务')
        const result=await turn.call(params.name,params.arguments,valid)
        send({content:[{type:'text',text:JSON.stringify(result)}]})
      }catch(e){send({isError:true,content:[{type:'text',text:String(e.message).slice(0,300)}]})}
    }catch{reply(400)}
  })
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve))
  server.unref()
  return {url:'http://127.0.0.1:'+server.address().port+'/mcp',secret,close(){server.close();server.closeAllConnections()}}
}
module.exports={project,listen,replacements,allowed}
