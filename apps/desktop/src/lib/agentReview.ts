import {reviewBar,nextDocument} from './reviewBar'
import { StateField, StateEffect, EditorState, type Transaction } from '@codemirror/state'
import { EditorView, Decoration, showPanel, type Panel } from '@codemirror/view'
import { isolateHistory, invertedEffects } from '@codemirror/commands'
import { reviewSlot,changedReview,type ReviewMark,type ReviewQuery } from './reviewSlot'
import { summary,describe,selectRows,versionOf } from './reviewData'
import './agentReview.css'

type Change = { from:number; to:number; insert:string }
type Hunk = ReviewMark
type Review = { rows:Hunk[]; selected:number; accepted:Hunk[]; changed:string[] }
type Request = {expected:string;changes:Change[];task?:string}
const empty:Review={rows:[],selected:0,accepted:[],changed:[]}
const set = StateEffect.define<Review>()
function reduce(v:Review,tr:Transaction):Review {
  for (const effect of tr.effects) if (effect.is(set)) return effect.value
  if ((!v.rows.length&&!v.accepted.length) || !tr.docChanged) return v
  // A manual edit in a proposal takes ownership of it. Never let a later
  // rejection erase typing, even following undo, paste, or input composition.
  const changed=[...v.changed]
  const map=(items:Hunk[])=>items.flatMap(row=>{
    let touched=false
    tr.changes.iterChangedRanges((a,b)=>{
      if((a<row.to && b>row.from) || (row.from===row.to && a<=row.from && b>=row.from)) touched=true
    })
    const from=tr.changes.mapPos(row.from,1), to=tr.changes.mapPos(row.to,-1)
    if(!touched && to>=from && tr.newDoc.sliceString(from,to)===row.insert)return [{...row,from,to}]
    changed.push(row.task)
    return []
  })
  const rows=map(v.rows),accepted=map(v.accepted)
  return {rows,accepted,changed:changed.slice(-512),selected:Math.max(0,Math.min(v.selected,rows.length-1))}
}
const review=StateField.define<Review>({
  create:()=>empty,
  update:reduce,
  provide:field=>[
    EditorView.updateListener.of(u=>{
      if(u.startState.field(field,false)!==u.state.field(field,false))changedReview()
    }),
    showPanel.from(field,v=>v.rows.length?panel:null),
    EditorView.decorations.from(field,v=>Decoration.set(v.rows.flatMap((row,i)=>{
      const cls='agent-change'+(i===v.selected?' current':'')
      return row.to===row.from?[]:[Decoration.mark({class:cls}).range(row.from,row.to)]
    }),true)),
    EditorView.decorations.compute([field,'doc'],state=>{
      const v=state.field(field)
      if(!v.rows.length)return Decoration.none
      const line=new Set<number>()
      return Decoration.set(v.rows.flatMap(row=>{
        const p=state.doc.lineAt(row.from).from
        if(line.has(p))return []
        line.add(p)
        return [Decoration.line({class:'agent-change-line'}).range(p)]
      }),true)
    }),
    invertedEffects.of(tr=>tr.docChanged&&tr.effects.some(e=>e.is(set))?[set.of(tr.startState.field(field,false)??empty)]:[]),
  ],
})
function checked(saved:unknown,text:string){
  const v=saved as Review
  if(!v||!Array.isArray(v.rows)||!Array.isArray(v.accepted)||!Array.isArray(v.changed)||
    !Number.isSafeInteger(v.selected)||v.selected<0||v.selected>=Math.max(1,v.rows.length))
    throw Error('审阅数据不完整')
  let end=0
  for(const r of [...v.rows,...v.accepted].sort((a,b)=>a.from-b.from)){
    if(!Number.isSafeInteger(r.from)||!Number.isSafeInteger(r.to)||r.from<end||r.to<r.from||r.to>text.length||
      typeof r.id!=='string'||typeof r.task!=='string'||typeof r.before!=='string'||text.slice(r.from,r.to)!==r.insert)
      throw Error('审阅数据与恢复的草稿不一致')
    end=r.to
  }
  return v
}
reviewSlot.snapshot=state=>{
  const v=state.field(review,false)
  return v&&(v.rows.length||v.accepted.length||v.changed.length)?v:undefined
}
reviewSlot.recover=(doc,saved)=>{
  const text=doc.replace(/\r\n?/g,'\n')
  const v=checked(saved,text)
  return EditorState.create({doc:text,extensions:review.init(()=>v)})
}
export function restoreReview(view:EditorView,saved:unknown,doc?:string){
  const value=checked(saved,doc??view.state.doc.toString())
  if(!view.state.field(review,false))view.dispatch({effects:StateEffect.appendConfig.of(review)})
  view.dispatch({effects:set.of(value),...(doc!==undefined?{changes:{from:0,to:view.state.doc.length,insert:doc}}:{})})
}
reviewSlot.keep=state=>state.field(review,false)?review:[]
reviewSlot.pending=state=>!!state.field(review,false)?.rows.length
reviewSlot.summary=state=>{
  const v=state.field(review,false)
  return v&&summary(v.rows,v.accepted,v.changed)
}
function version(state:EditorState){
  const v=state.field(review,false)
  return versionOf(state.doc)+'/'+versionOf(v?.rows??empty.rows)
}

export function applyReview(initial:EditorState,req:Request,view?:EditorView):Transaction {
  let state=initial
  if(!initial.field(review,false)){
    const attach=initial.update({effects:StateEffect.appendConfig.of(review)})
    view?.dispatch(attach)
    state=view?.state??attach.state
  }
  if(state.readOnly)throw Error('请先解锁文稿')
  if(state.doc.toString()!==req.expected)throw Error('文稿已变化，请重新读取')
  const previous=state.field(review,false)
  const changes=state.changes(req.changes)
  const rows:Hunk[]=[]
  if(previous)for(const row of previous.rows) {
    if(req.changes.some(c=>c.from<=row.to&&c.to>=row.from))throw Error('与待审阅的改动重叠，请先处理该处')
    rows.push({...row,from:changes.mapPos(row.from,1),to:changes.mapPos(row.to,-1)})
  }
  const displaced=previous?.accepted.filter(row=>req.changes.some(c=>c.from<=row.to&&c.to>=row.from))??[]
  const accepted=previous?.accepted.filter(r=>!displaced.includes(r)).map(row=>({...row,from:changes.mapPos(row.from,1),to:changes.mapPos(row.to,-1)}))??[]
  const changed=[...(previous?.changed??[]),...displaced.map(r=>r.task)].slice(-512)
  const task=req.task||crypto.randomUUID()
  const first=changes.mapPos(req.changes[0].from,-1)
  let offset=0
  for(const c of req.changes){
    const from=c.from+offset
    rows.push({task,id:crypto.randomUUID(),from,to:from+c.insert.length,insert:c.insert,before:state.doc.sliceString(c.from,c.to)})
    offset+=c.insert.length-(c.to-c.from)
  }
  rows.sort((a,b)=>a.from-b.from)
  const selected=rows.findIndex(r=>r.from===first)
  const tr=state.update({changes,effects:[set.of({rows,selected,accepted,changed})],
    userEvent:'input.agent',annotations:isolateHistory.of('full')})
  if(!tr.docChanged||tr.state.field(review,false)?.rows!==rows||!tr.newDoc.eq(changes.apply(state.doc)))throw Error('编辑器拒绝了该修改')
  return tr
}

function decide(state:EditorState,targets:Hunk[],reject:boolean){
  if(state.readOnly)throw Error('请先解锁文稿')
  const v=state.field(review)
  if(targets.some(r=>state.doc.sliceString(r.from,r.to)!==r.insert))throw Error('修改位置已变化')
  const changes=state.changes(reject?targets.slice().sort((a,b)=>a.from-b.from).map(r=>({from:r.from,to:r.to,insert:r.before})):[])
  const rest=(items:Hunk[])=>items.filter(r=>!targets.includes(r))
    .map(r=>({...r,from:changes.mapPos(r.from,1),to:changes.mapPos(r.to,-1)}))
  const rows=rest(v.rows)
  const accepted=reject?rest(v.accepted):[...v.accepted,...targets].slice(-512)
  const selected=Math.max(0,Math.min(v.selected,rows.length-1))
  return state.update({changes,effects:[set.of({...v,rows,accepted,selected}),...(rows.length?[EditorView.scrollIntoView(rows[selected].from,{y:'center'})]:[])],
    ...(reject?{annotations:isolateHistory.of('full'),userEvent:'input.agentReject'}:{})})
}
export function inspectText(state:EditorState,query:ReviewQuery,view?:EditorView){
  const v=state.field(review,false)??empty
  const token=version(state)
  if(query.action==='inspect')return {result:describe(v.rows,v.accepted,token,r=>state.doc.lineAt(r.from).number,v.changed,
    r=>({prefix:state.doc.sliceString(Math.max(state.doc.lineAt(r.from).from,r.from-34),r.from),
      suffix:state.doc.sliceString(r.to,Math.min(state.doc.lineAt(r.to).to,r.to+34))}))}
  if(query.action==='checkpoint')return {result:{...v,text:state.doc.toString()}}
  const targets=selectRows(query,token,v.rows,v.accepted)
  if(query.action==='jump'){
    if(!view)throw Error('请先切换至目标文稿')
    const row=targets[0]
    view.dispatch({selection:{anchor:row.from},effects:[set.of({...v,selected:v.rows.indexOf(row)}),EditorView.scrollIntoView(row.from,{y:'center'})],userEvent:'select.jump'})
    view.focus()
    return {result:{count:1}}
  }
  if(!['accept','reject','undo'].includes(query.action))throw Error('无效的审阅操作')
  return {tr:decide(state,targets,query.action!=='accept'),result:{count:targets.length}}
}

export function textOperation(state:EditorState,req:Request & {review?:ReviewQuery},view?:EditorView) {
  if(req.review)return inspectText(state,req.review,view)
  return {tr:applyReview(state,req,view),result:{count:req.changes.length}}
}

// Ink and TeX widgets replace source DOM. Mark their rendered block too,
// without rewriting it or changing the source offsets used by CodeMirror.
function shadeWidgets(view:EditorView) {
  const root=view.contentDOM
  root.querySelectorAll('.agent-review-widget').forEach(w=>w.classList.remove('agent-review-widget'))
  const rows=view.state.field(review,false)?.rows
  if(!rows?.length)return
  const widgets=root.querySelectorAll<HTMLElement>('.mdtex-editor-widget.block, .math-block, .paper-figure, .paper-table')
  for(const w of widgets){
    const start=view.posAtDOM(w)
    const end=view.posAtDOM(w,w.childNodes.length)
    if(rows.some(r=>r.from<=Math.max(end,view.state.doc.lineAt(start).to)&&r.to>=start))w.classList.add('agent-review-widget')
  }
}
function panel(view:EditorView):Panel {
  const dom=document.createElement('section')
  dom.className='agent-review'
  dom.setAttribute('aria-label','审阅 AI 助手 修改')
  dom.innerHTML=reviewBar
  const button=(a:string)=>dom.querySelector<HTMLButtonElement>('[data-a="'+a+'"]')!
  let frame=0
  const mark=()=>{if(!frame)frame=requestAnimationFrame(()=>{frame=0;if(view.dom.isConnected)shadeWidgets(view)})}
  const paint=()=>{
    const {rows,selected}=view.state.field(review)
    const row=rows[selected]
    if(!row)return
    button('jump').textContent=(selected+1)+' / '+rows.length+' · 第 '+view.state.doc.lineAt(row.from).number+' 行'
    for(const a of ['prev','next','none','all'])button(a).hidden=rows.length<2
    for(const a of ['yes','no','none','all'])button(a).disabled=view.state.readOnly
    const line=view.state.doc.lineAt(row.from)
    const prefix=view.state.doc.sliceString(Math.max(line.from,row.from-38),row.from)
    const suffix=view.state.doc.sliceString(row.to,Math.min(row.to+38,view.state.doc.lineAt(row.to).to))
    for(const [tag,value] of [['del',row.before],['ins',row.insert]]){
      const el=dom.querySelector(tag)!
      const mark=document.createElement('strong')
      mark.textContent=value||'∅'
      el.replaceChildren(prefix,mark,suffix)
    }
  }
  dom.onclick=e=>{
    const a=(e.target as HTMLElement).closest('button')?.dataset.a
    if(!a||view.composing)return
    const state=view.state,{rows,selected}=state.field(review)
    if(!rows.length)return
    if(['next','prev','jump'].includes(a)){
      if(nextDocument(a,rows[selected],selected,rows.length))return
      const i=(selected+(a==='next'?1:a==='prev'?-1:0)+rows.length)%rows.length
      view.dispatch({selection:{anchor:rows[i].from},effects:[set.of({...state.field(review),selected:i}),EditorView.scrollIntoView(rows[i].from,{y:'center'})],userEvent:'select.jump'})
      view.focus()
      return
    }
    if(state.readOnly)return
    const all=a==='none'||a==='all',reject=a==='no'||a==='none'
    const targets=all?rows:[rows[selected]]
    view.dispatch(decide(state,targets,reject))
    view.focus()
  }
  paint()
  return {dom,mount:mark,
    destroy(){
      cancelAnimationFrame(frame)
      view.contentDOM.querySelectorAll('.agent-review-widget').forEach(w=>w.classList.remove('agent-review-widget'))
    },
    update:u=>{
      if(u.viewportChanged||u.docChanged||u.transactions.some(t=>t.effects.length))mark()
      if(u.state.field(review,false)&&(u.docChanged||u.startState.field(review,false)!==u.state.field(review)||u.state.readOnly!==u.startState.readOnly))paint()}}
}
