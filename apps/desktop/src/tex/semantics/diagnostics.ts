import type { Finding, Occurrence } from './analyze.ts'

export function previewFindings(rows:Finding[], occurrences:Occurrence[], unavailable?:string,
  destinations?: ReadonlyMap<string,unknown>, records?: ReadonlyMap<string,unknown>) {
  if(!rows.length&&!unavailable)return rows
  const duplicates=new Set(rows.filter(d=>d.kind==='duplicate').map(d=>d.key))
  const visible=rows.filter(d=>{
    if(d.kind==='citation')return d.key!=='*'&&!records?.has(d.key)
    if(d.kind==='reference')return !destinations?.has(d.key)&&!duplicates.has(d.key)
    return true
  })
  if(unavailable){
    const missing = new Set<string>(JSON.parse(unavailable))
    for(const o of occurrences)for(const item of o.items){
      if(item.kind==='image'&&missing.has(item.value))visible.push({
        kind:'image',level:'warning',file:o.file,id:o.id,at:item.from,key:item.value
      })
    }
  }
  return visible.sort((a,b)=>a.file.localeCompare(b.file)||(a.at??0)-(b.at??0))
}
export function buildError(message:string,entry:string):Finding {
  const raw=message.replace(/^Error invoking remote method .*?: Error: /,'').trim()
  const m=/^(.+?):(\d+):\s*(.*)$/.exec(raw)
  return {kind:'compile',level:'error',key:m?.[3]||raw||'编译未完成',
    file:m?m[1].replaceAll('\\','/').replace(/^\.\//,''):entry,line:m?Number(m[2]):undefined}
}
export function groups(rows:Finding[]) {
  const result=new Map<string,Finding[]>()
  // Combine compiler and preview reports for the same logical target.
  for(const item of rows){
    const match=item.kind==='compile' && /^(Reference|Citation|Label) [`'‘]([^'’]+)['’].*(?:undefined|multiply defined)/i.exec(item.key)
    const kind=match?(match[1]==='Label'?'duplicate':match[1].toLowerCase()):item.kind
    const name=match?match[2]:item.key.replace(/ on input line \d+\.?$/i,'')
    const key=JSON.stringify([item.level,kind,name])
    const list=result.get(key)
    if(list)list.push(item)
    else result.set(key,[item])
  }
  return [...result.values()]
}

