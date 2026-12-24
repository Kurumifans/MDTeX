// Observe parent directories, never hold document file handles. A rename keeps the subscription.
const fs=require('node:fs')
const path=require('node:path')
const identity=f=>require('./fileIdentity.cjs').identity(path.resolve(f))
const stamp=st=>[st.dev,st.ino,st.size,st.mtimeNs].join(':')
const local=new Map()
function saved(file,stat){
  const key=identity(file)
  local.set(key,stamp(stat))
  if(local.size>128)local.delete(local.keys().next().value)
}
async function stat(file){
  try{
    const st=await fs.promises.stat(file,{bigint:true})
    if(st.isFile())return st
  }catch{/* A temporary gap during replacement is not a deletion. */}
}
async function readable(file,size){
  let fd
  try{
    fd=await fs.promises.open(file,'r')
    if(/\.(docx|epub|cbz|fb2\.zip|fbz|fb2z)$/i.test(file)){
      const bytes=Buffer.alloc(Math.min(size,65557))
      await fd.read(bytes,0,bytes.length,size-bytes.length)
      const e=bytes.lastIndexOf(Buffer.from('504b0506','hex'))
      return e>=0&&e+22<=bytes.length&&e+22+bytes.readUInt16LE(e+20)===bytes.length
    }
    if(/\.(djvu?|mobi|prc|azw3?|cb[7tr])$/i.test(file))return size>12
    return true
  }catch{return false}
  finally{await fd?.close().catch(()=>{})}
}
function monitor(refresh){
  const entries=new Map(),folders=new Map(),pending=new Set()
  let batch,tick,stopped=false,running=false
  const live=row=>!stopped&&entries.get(row.key)===row
  const text=file=>/\.(md|markdown|tex|txt)$/i.test(file)
  function queue(row,delay=3){
    if(!live(row))return
    clearTimeout(row.timer)
    const ticket=++row.ticket
    row.timer=setTimeout(()=>{row.timer=null;void check(row,ticket)},delay)
    row.timer.unref()
  }
  // Only one refresh may be in flight. Waiting owners always read the latest version.
  function flush(){
    if(batch||running||stopped||!pending.size)return
    batch=setTimeout(async()=>{
      batch=null
      const files=[...pending].filter(f=>entries.has(identity(f)))
      pending.clear()
      if(stopped||!files.length)return
      running=true
      const start=Date.now()
      try{
        await refresh(files)
        const cost=Date.now()-start
        for(const file of files){
          const row=entries.get(identity(file))
          if(row)row.cost=cost
        }
      }catch{for(const file of files)retry(file)}
      finally{running=false;flush()}
    },2)
  }
  function signal(row,complete=false){
    const now=Date.now()
    const elapsed=now-row.eventAt
    row.eventAt=now
    row.complete=complete
    row.generation++
    // Windows may report both rename and change for one save.
    if(elapsed>5||!row.timer)row.burst=elapsed<155
    const heavy=row.size>256*1024||row.cost>75
    const remaining=(row.sentAt||0)+(heavy?420:175)-now
    queue(row,complete?0:row.burst&&remaining>0?Math.min(heavy?85:60,remaining):3)
  }
  function confirmed(file,st){
    const row=entries.get(identity(file))
    return !!row&&!row.candidate&&row.seen===stamp(st)
  }
  function guard(owner){
    const related=[...entries.values()].filter(row=>row.owners.has(owner)).map(row=>[row,row.generation])
    return ()=>related.every(([row,gen])=>live(row)&&row.generation===gen&&!row.candidate)
  }
  async function check(row,ticket=row.ticket){
    const st=await stat(row.file)
    if(!live(row)||ticket!==row.ticket)return
    if(!st){
      row.candidate=null
      if((row.failures=(row.failures||0)+1)<=3)queue(row,350)
      return
    }
    const next=stamp(st)
    row.size=Number(st.size)
    if(row.seen===undefined&&row.generation>0)row.seen='unconfirmed'
    if(row.seen===undefined||next===row.seen||local.get(row.key)===next){
      row.seen=next;row.candidate=null;row.complete=false;return
    }
    if(next!==row.candidate){
      row.candidate=next
      const replaced=row.seen.split(':')[1]!==String(st.ino)
      const wait=!st.size?1100:!text(row.file)?150:replaced||row.complete?12:115
      row.due=Date.now()+wait
      queue(row,wait)
      return
    }
    if(Date.now()<row.due&&!row.complete){queue(row,row.due-Date.now());return}
    const ready=await readable(row.file,row.size)
    if(!live(row)||ticket!==row.ticket||row.candidate!==next)return
    if(!ready){if((row.failures=(row.failures||0)+1)<=3)queue(row,350);return}
    row.previous=row.seen;row.seen=next;row.candidate=null;row.complete=false
    row.sentAt=Date.now();row.failures=0
    for(const file of row.owners)pending.add(file)
    flush()
  }
  function sweep(failedOnly=false){
    for(const row of entries.values())if(!row.timer&&(!failedOnly||!folders.get(row.folder)||Date.now()-(row.lastSweep||0)>29500)){row.lastSweep=Date.now();void check(row)}
    for(const [id,w] of folders)if(!w)subscribe(id)
  }
  function cadence(){
    clearInterval(tick)
    tick=null
    if(!entries.size||stopped)return
    const failed=[...folders.values()].some(w=>!w)
    tick=setInterval(()=>sweep(failed),failed?2500:30000)
    tick.unref()
  }
  function subscribe(id){
    try{
      const watcher=fs.watch(id,{persistent:false},(_,name)=>{
        if(!name){sweep();return}
        const row=entries.get(identity(path.join(id,String(name))))
        if(row){row.failures=0;signal(row)}
      })
      watcher.on('error',()=>{
        watcher.close()
        if(folders.get(id)===watcher){folders.set(id,null);cadence()}
      })
      folders.set(id,watcher)
      if(tick)cadence()
    }catch{folders.set(id,null)}
  }
  function sync(items){
    if(stopped)return
    const previous=folders.size,wasFailed=[...folders.values()].some(w=>!w)
    const wanted=new Map(),dirs=new Set()
    for(const t of items){
      if(!t.pane||!t.file)continue
      for(const file of [t.file,...(t.sources||[])]){
        const key=identity(file)
        if(!wanted.has(key))wanted.set(key,{key,file,owners:new Set(),ticket:0,generation:0,folder:identity(path.dirname(file))})
        wanted.get(key).owners.add(t.file)
      }
    }
    for(const [key,row] of entries)if(!wanted.has(key)){
      clearTimeout(row.timer);entries.delete(key);local.delete(key)
    }
    for(const [key,item] of wanted){
      const dir=path.dirname(item.file),id=identity(dir)
      dirs.add(id)
      const row=entries.get(key)
      if(row)row.owners=item.owners
      else{
        entries.set(key,item)
        void check(item)
      }
      if(!folders.has(id))subscribe(id)
    }
    for(const [id,w] of folders)if(!dirs.has(id)){w?.close();folders.delete(id)}
    if(previous!==folders.size||(!tick&&entries.size)||wasFailed!==[...folders.values()].some(w=>!w))cadence()
  }
  function changed(files){
    for(const file of files){
      const row=entries.get(identity(file))
      if(row)signal(row,true)
    }
  }
  function defer(file){
    for(const row of entries.values())if(row.owners.has(file)&&row.previous&&!row.timer){
      row.seen=row.previous;row.candidate=null;queue(row,250)
    }
  }
  function retry(file){
    for(const row of entries.values())if(row.owners.has(file)&&row.previous&&row.retried!==row.seen){
      row.retried=row.seen;row.seen=row.previous;queue(row,600)
    }
  }
  function dispose(){sync([]);stopped=true;clearTimeout(batch);pending.clear()}
  return {sync,changed,sweep,retry,defer,dispose,guard,confirmed}
}
async function stableBytes(file,limit,confirmed){
  const before=await stat(file)
  if(!before||before.size>BigInt(limit))return null
  if(!confirmed(file,before))return false
  const bytes=await fs.promises.readFile(file)
  const after=await stat(file)
  if(!after||stamp(before)!==stamp(after)||bytes.length!==Number(after.size))return false
  return bytes
}
module.exports={monitor,saved,stableBytes}
