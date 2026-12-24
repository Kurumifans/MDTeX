'use strict'
// The workbench sees only tab IDs and short, on-demand excerpts. Full text is
// used transiently for explicit comparison, revision checks and crash recovery.
const fs=require('node:fs/promises')
const path=require('node:path')
const {createHash}=require('node:crypto')
const {validTask,changed,status}=require('./documentState.cjs')
const {describe}=require('./formats.cjs')
const digest=text=>createHash('sha256').update(text).digest('hex')
function diff(disk,live) {
  const a=disk.replace(/\r\n?/g,'\n'),b=live.replace(/\r\n?/g,'\n')
  let left=0,right=0
  while(left<Math.min(a.length,b.length)&&a[left]===b[left])left++
  while(right<Math.min(a.length,b.length)-left&&a[a.length-1-right]===b[b.length-1-right])right++
  const from=a.lastIndexOf('\n',Math.max(0,left-1))+1
  const section=s=>s.slice(Math.max(from,left-500),Math.min(s.length-right+220,left+7500))
  return {line:a.slice(0,left).split('\n').length,before:section(a),after:section(b),equal:a===b,
    clipped:Math.max(a.length,b.length)-right>left+7500||left-from>500}
}
async function diskText(file){
  const stat=await fs.stat(file)
  if(stat.size>32*1024*1024)throw Error('大文件请另存副本后比较')
  const bytes=await fs.readFile(file)
  const format=describe(file)
  if(format?.edit==='text')return require('./textCodec.cjs').decodeText(bytes).text
  if(format?.edit==='runs'){
    const tool=require('node:module').createRequire(path.join(require('./platform.cjs').tools,'convert','package.json'))
    const xml=tool('fflate').unzipSync(bytes,{filter:f=>f.name==='word/document.xml'&&f.originalSize<16*1024*1024})['word/document.xml']
    if(!xml)throw Error('无法读取 Word 正文')
    const doc=new (tool('@xmldom/xmldom').DOMParser)().parseFromString(Buffer.from(xml).toString('utf8'),'application/xml')
    return Array.from(doc.getElementsByTagName('w:p'),p=>Array.from(p.getElementsByTagName('w:t'),n=>n.textContent).join('')).join('\n')
  }
  throw Error('此格式不支持文本比较')
}
function service(ctx) {
  const {tabs,command,activate,render,dialog,win}=ctx
  const find=key=>{
    const item=tabs.get(key)
    if(!item?.pane||item.pane.wc.isDestroyed())throw Error('文稿已关闭或切换')
    return item
  }
  async function access(item,review){
    const {pane,id,file}=item
    const {buffer}=await command(pane,'agentBuffer',JSON.stringify({id,review}))
    if(!buffer||find(item.key)!==item||item.file!==file)throw Error('目标文稿已变化')
    return buffer
  }
  const snapshot=async items=>{
    for(const pane of new Set(items.map(t=>t.pane).filter(Boolean)))await command(pane,'snapshot')
  }
  async function list(){
    await snapshot(tabs.items)
    const result=[]
    for(const row of tabs.model()){
      const item=tabs.get(row.key)
      if(!item?.pane||(!changed(item)&&!item.tasks?.length))continue
      const summary={...row,reason:status(item),manual:!!item.manual,tasks:item.tasks||[]}
      try{
        if(item.tasks?.length)summary.review=await access(item,{action:'inspect'})
        if(item.dirty&&item.file&&!item.pending&&!item.conflict&&!item.saving&&!item.locked){
          summary.version=digest((await access(item)).text)
        }
      }catch(e){summary.reason=e.message}
      result.push(summary)
    }
    return result
  }
  async function compare(key){
    const item=find(key)
    if(!item.file)throw Error('请先保存草稿')
    const live=(await access(item)).text
    const disk=await diskText(item.file)
    return {...diff(disk,live),name:tabs.label(item),word:describe(item.file)?.id==='docx',version:digest(live)}
  }
  let cursor
  async function step(delta,task,from){
    const all=[]
    for(const item of tabs.items){
      if(!item.pending)continue
      const {version,rows}=await access(item,{action:'inspect'})
      for(const r of rows)if(!task||task===r.task)all.push({...r,key:item.key,version})
    }
    if(!all.length)throw Error('没有待审阅的修改')
    const current=all.findIndex(r=>r.id===(from??cursor?.id)&&r.key===tabs.active)
    const next=current<0?(cursor&&cursor.key===tabs.active?Math.min(cursor.index,all.length-1):delta>0?0:all.length-1):(current+delta+all.length)%all.length
    const row=all[next]
    const result=await decision({...row,action:'jump'})
    cursor={...row,index:next}
    return result
  }
  async function decision(req) {
    if(!validTask(req.task)||!validTask(req.id??'all')||typeof req.version!=='string'||req.version.length>140||
        !['accept','reject','jump','undo'].includes(req.action))throw Error('审阅请求无效')
    const item=find(req.key)
    const {task,action,id,version}=req
    if(action==='jump'){
      const origin=ctx.current()
      await activate(item)
      if(ctx.current()!==item)throw Error('无法切换到这份文稿')
      const result=await access(item,{action,task,id,version})
      if(origin)ctx.push(origin,item)
      cursor={key:item.key,id,index:0}
      return result
    }
    if((item.conflict&&!id)||item.locked||item.saving)throw Error(status({...item,pending:0}))
    return access(item,{action,task,id,version})
  }
  async function batch(req){
    if(!Array.isArray(req.targets)||!req.targets.length||req.targets.length>tabs.items.length)throw Error('请先选择文稿')
    const results=[],seen=new Set(),before=tabs.active
    for(const target of req.targets) {
      if(typeof target?.key!=='string'||seen.has(target.key))throw Error('文稿标识异常')
      seen.add(target.key)
      const row={key:target.key,name:'已关闭的文稿',ok:false}
      try{
        const item=find(target.key)
        row.name=tabs.label(item)
        if(req.action==='save'){
          if(status(item))throw Error(status(item))
          if(!item.file||typeof target.version!=='string')throw Error('请先单独保存这份文稿')
          await activate(item)
          if(ctx.current()!==item||digest((await access(item)).text)!==target.version)throw Error('文稿已变化，未保存')
          if(status(item))throw Error(status(item))
          await command(item.pane,'save')
          if(tabs.get(item.key)?.dirty)throw Error('保存已取消或未成功')
          row.note='已写入'
        }else{
          const result=await decision({...target,task:req.task,action:req.action})
          row.note='已处理 '+result.count+' 处'
          const skipped=item.tasks?.find(t=>t.task===req.task)?.changed
          if(skipped)row.note+='，跳过 '+skipped+' 处手工改写'
        }
        row.ok=true
      }catch(e){row.note=String(e.message).replace(/^Error:\s*/,'')}
      results.push(row)
    }
    if(tabs.active!==before&&tabs.get(before))await activate(tabs.get(before))
    render()
    return results
  }
  async function resolve(req){
    const item=find(req.key)
    if(!item.conflict||!item.file)throw Error('没有磁盘冲突')
    if(req.mode==='reload'){
      const {response}=await dialog.showMessageBox(win,{type:'warning',message:'放弃“'+tabs.label(item)+'”的当前草稿并重新读取？',
        detail:'未保存的手动编辑和待审阅修改都会丢失。其他文稿不受影响。',buttons:['取消','放弃并重新读取'],defaultId:0,cancelId:0,noLink:true})
      if(response!==1)return
      const file=item.file
      await diskText(file)
      if(digest((await access(item)).text)!==req.version)throw Error('草稿已变化，请重新比较')
      await ctx.reload(item)
    }else if(req.mode==='copy'){
      if(item.pending)throw Error('请先逐处审阅，再另存为')
      await activate(item)
      if(ctx.current()!==item)throw Error('目标已变化')
      await command(item.pane,'saveAs')
    }else throw Error('请选择冲突处理方式')
  }
  return {list,compare,step,decision,batch,resolve}
}
module.exports={service,diff,diskText}
