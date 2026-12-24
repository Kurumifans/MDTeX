import type {openWord} from './word'
import type {wordHistory} from './wordHistory'
import {changedReview,type ReviewQuery,type ReviewMark} from '../lib/reviewSlot'
import {describe,selectRows,summary,versionOf} from '../lib/reviewData'
import {reviewBar,nextDocument} from '../lib/reviewBar'
import '../lib/agentReview.css'
import './wordReview.css'

type Change={from:number;to:number;insert:string}
type Row=ReviewMark & {field:HTMLElement;node:number}
export function wordText(fields:HTMLElement[]){
  return fields.map(f=>f.textContent).join('\n')
}
function nodes(field:HTMLElement){
  const walk=document.createTreeWalker(field,NodeFilter.SHOW_TEXT)
  const list:Text[]=[]
  while(walk.nextNode())list.push(walk.currentNode as Text)
  return list
}
// Run indices survive undo, which restores cloned DOM nodes.
function plan(fields:HTMLElement[],changes:Change[],task:string){
  let base=0,index=0
  const result:Row[]=[]
  for(const field of fields){
    if(index===changes.length)break
    const end=base+(field.textContent?.length||0)
    if(changes[index].from<=end){
      let offset=base
      const runs=nodes(field)
      for(let node=0;node<runs.length;node++){
        const run=runs[node]
        while(index<changes.length){
          const {from,to,insert}=changes[index]
          if(from>=offset+run.length&&node<runs.length-1)break
          if(from>offset+run.length)break
          if(from<offset||to>offset+run.length||insert.includes('\n'))throw Error('请在同一 Word 格式片段内替换，不跨行')
          result.push({task,id:crypto.randomUUID(),from:from-offset,to:to-offset,node,field,insert,before:run.data.slice(from-offset,to-offset)})
          index++
        }
        offset+=run.length
      }
    }
    base=end+1
  }
  if(!result.length||index!==changes.length)throw Error('无法定位 Word 文字片段')
  return result
}

export function wordReview(word:Awaited<ReturnType<typeof openWord>>,history:ReturnType<typeof wordHistory>,active:()=>boolean){
  let rows:Row[]=[],selected=0,accepted:Row[]=[],changed:string[]=[]
  const bar=document.createElement('section')
  bar.className='agent-review word-review'
  bar.setAttribute('aria-label','审阅 AI 助手修改')
  bar.innerHTML=reviewBar
  const button=(a:string)=>bar.querySelector<HTMLButtonElement>('[data-a="'+a+'"]')!
  function hide(){
    bar.remove()
    CSS.highlights.delete('word-agent')
    CSS.highlights.delete('word-current')
  }
  function show(){
    if(!active())return
    hide()
    selected=Math.min(Math.max(0,rows.length-1),selected)
    const row=rows[selected]
    if(!row)return
    const other=new Highlight(),current=new Highlight()
    for(const r of rows){
      const n=nodes(r.field)[r.node]
      if(!n||n.data.slice(r.from,r.to)!==r.insert)continue
      const range=document.createRange()
      range.setStart(n,r.from)
      range.setEnd(n,r.to)
      ;(r===row?current:other).add(range)
    }
    CSS.highlights.set('word-agent',other)
    CSS.highlights.set('word-current',current)
    button('jump').textContent=(selected+1)+' / '+rows.length
    for(const a of ['prev','next','none','all'])button(a).hidden=rows.length<2
    for(const a of ['yes','no','all','none'])button(a).disabled=!row.field.isContentEditable
    const text=nodes(row.field)[row.node]?.data||''
    for(const [tag,value] of [['del',row.before],['ins',row.insert]]){
      const mark=document.createElement('strong')
      mark.textContent=value||'∅'
      bar.querySelector(tag)!.replaceChildren(text.slice(Math.max(0,row.from-38),row.from),mark,text.slice(row.to,row.to+38))
    }
    document.getElementById('warning')!.before(bar)
  }
  // Keep unrelated proposals in a paragraph when the user types nearby.
  const previous=new WeakMap<HTMLElement,string[]>()
  function manual(e:Event){
    const field=e.currentTarget as HTMLElement
    const before=previous.get(field)??[],now=nodes(field)
    const map=(items:Row[])=>items.flatMap(r=>{
      if(r.field!==field)return [r]
      if(before.length!==now.length||!now[r.node])return []
      const a=before[r.node],b=now[r.node].data
      if(a===b)return [r]
      let left=0,right=0
      while(left<a.length&&a[left]===b[left])left++
      while(right<Math.min(a.length,b.length)-left&&a[a.length-right-1]===b[b.length-right-1])right++
      if(r.to<=left)return [r]
      if(r.from>=a.length-right)return [{...r,from:r.from+b.length-a.length,to:r.to+b.length-a.length}]
      return []
    })
    const pending=map(rows),kept=map(accepted)
    for(const row of [...rows,...accepted])if(![...pending,...kept].some(r=>r.id===row.id))changed.push(row.task)
    set(pending,kept)
  }
  function set(next:Row[],kept=accepted){
    for(const r of [...rows,...accepted]){r.field.removeEventListener('input',manual);previous.delete(r.field)}
    rows=next
    accepted=kept.slice(-512)
    changed=changed.slice(-512)
    changedReview()
    for(const {field} of [...rows,...accepted])if(!previous.has(field)){
      previous.set(field,nodes(field).map(n=>n.data))
      field.addEventListener('input',manual)
    }
    show()
  }
  function change(targets:Row[],reject:boolean){
    const fields=[...new Set(targets.map(r=>r.field))]
    const runs=new Map(fields.map(f=>[f,nodes(f)]))
    const edits=targets.map(r=>({r,n:runs.get(r.field)![r.node],value:reject?r.before:r.insert}))
    for(const {r,n} of edits){
      if(!n||n.data.slice(r.from,r.to)!==(reject?r.insert:r.before))throw Error('文稿已变化，请重新读取')
    }
    const snapshot=()=>{
      const saved=rows,at=selected,kept=accepted,conflicts=changed.slice()
      const copies=fields.map(f=>Array.from(f.childNodes,n=>n.cloneNode(true)))
      return ()=>{
        fields.forEach((f,i)=>{
          f.replaceChildren(...copies[i].map(n=>n.cloneNode(true)))
          word.mark(f)
        })
        selected=at
        changed=conflicts.slice()
        set(saved,kept)
      }
    }
    const undo=snapshot()
    const remap=(items:Row[])=>items.map(r=>{
      let from=r.from
      for(const edit of edits)if(edit.r.field===r.field&&edit.r.node===r.node&&edit.r.from<r.from)
        from+=edit.value.length-(edit.r.to-edit.r.from)
      return {...r,from,to:from+r.insert.length}
    })
    const next=remap(reject?rows.filter(r=>!targets.includes(r)):targets)
    const kept=remap(accepted.filter(r=>!targets.includes(r)&&!edits.some(({r:e})=>e.field===r.field&&e.node===r.node&&e.from<=r.to&&e.to>=r.from)))
    for(const {r,n,value} of edits.sort((a,b)=>b.r.from-a.r.from))n.replaceData(r.from,r.to-r.from,value)
    fields.forEach(word.mark)
    set(next,kept)
    history.batch(fields[0],undo,snapshot())
  }
  bar.onclick=e=>{
    const a=(e.target as HTMLElement).closest('button')?.dataset.a
    if(!a||!rows.length)return
    const row=rows[selected]
    if(['next','prev','jump'].includes(a)){
      if(nextDocument(a,rows[selected],selected,rows.length))return
      selected=(selected+(a==='next'?1:a==='prev'?-1:0)+rows.length)%rows.length
      show()
    }else if(row.field.isContentEditable){
      const targets=a==='all'||a==='none'?rows:[row]
      if(a==='none'||a==='no')change(targets,true)
      else set(rows.filter(r=>!targets.includes(r)),accepted.concat(targets))
    }
    const field=rows[selected]?.field||row.field
    field.focus({preventScroll:true})
    if(rows.length)field.scrollIntoView({block:'center'})
  }
  function restore(data:unknown){
    type Saved=Omit<Row,'field'>&{field:number}
    const d=data as {runs:string[][];rows:Saved[];accepted:Saved[];changed:string[];selected:number;text:string}
    const fields=word.fields.map(nodes)
    const bad=()=>{throw Error('Word 草稿的格式片段已变化，已保留恢复记录。')}
    if(!word.canEdit||!Array.isArray(d.runs)||d.runs.length!==fields.length||
      fields.some((runs,i)=>!Array.isArray(d.runs[i])||runs.length!==d.runs[i].length||d.runs[i].some(t=>typeof t!=='string'))||
      d.runs.map(runs=>runs.join('')).join('\n')!==d.text)bad()
    const decode=(r:Saved):Row=>{
      const data=d.runs[r.field]?.[r.node]
      if(typeof data!=='string'||!Number.isSafeInteger(r.from)||r.from<0||!Number.isSafeInteger(r.to)||r.to<r.from||
        r.to>data.length||data.slice(r.from,r.to)!==r.insert||typeof r.before!=='string'||
        typeof r.task!=='string'||typeof r.id!=='string')bad()
      return {...r,field:word.fields[r.field]}
    }
    const pending=d.rows.map(decode),kept=d.accepted.map(decode)
    if(!Number.isSafeInteger(d.selected)||d.selected<0||!Array.isArray(d.changed))bad()
    fields.forEach((runs,i)=>{
      let edited=false
      runs.forEach((n,j)=>{if(n.data!==d.runs[i][j]){n.data=d.runs[i][j];edited=true}})
      if(edited)word.mark(word.fields[i])
    })
    selected=d.selected
    changed=d.changed
    set(pending,kept)
  }
  return {hide,show,restore,get pending(){return !!rows.length},
    get summary(){return summary(rows,accepted,changed)},
    inspect(query:ReviewQuery,readOnly:boolean){
      const version=versionOf(rows)
      const line=(r:ReviewMark)=>word.fields.indexOf((r as Row).field)+1
      if(query.action==='inspect')return describe(rows,accepted,version,line,changed,r=>{
        const row=r as Row,t=nodes(row.field)[row.node]?.data??''
        return {prefix:t.slice(Math.max(0,r.from-32),r.from),suffix:t.slice(r.to,r.to+32)}
      })
      if(query.action==='checkpoint'){
        const encode=({field,...r}:Row)=>({...r,field:word.fields.indexOf(field)})
        return {rows:rows.map(encode),accepted:accepted.map(encode),changed,selected,
          text:wordText(word.fields),runs:word.fields.map(f=>nodes(f).map(n=>n.data))}
      }
      const targets=selectRows(query,version,rows,accepted)
      if(query.action==='jump'){
        selected=rows.indexOf(targets[0])
        show()
        targets[0].field.focus({preventScroll:true})
        targets[0].field.scrollIntoView({block:'center'})
      }else{
        if(readOnly)throw Error('文稿已锁定')
        if(query.action==='accept')set(rows.filter(r=>!targets.includes(r)),accepted.concat(targets))
        else if(query.action==='reject'||query.action==='undo')change(targets,true)
        else throw Error('无效的审阅操作')
      }
      return {count:targets.length}
    },
    apply(req:{expected:string;changes:Change[];task?:string}){
      if(rows.length)throw Error('请先完成上一批 Word 修改的审阅')
      if(wordText(word.fields)!==req.expected)throw Error('文稿已变化，请重新读取')
      selected=0
      change(plan(word.fields,req.changes,req.task||crypto.randomUUID()),false)
    }
  }
}
