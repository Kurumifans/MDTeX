import './citation.css'
import {localEdit} from './localEditing'
import {EditorView} from '@codemirror/view'
import {locate,type Target} from '../../electron/citation.mjs'
import {resumeReading,scroller} from './readingPosition'

const frame=()=>new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()))
let flashes:Animation[]=[]
let generation=0,timer=0
function clear(){
  ++generation
  clearTimeout(timer)
  CSS.highlights.delete('mdtex-ref')
  for(const a of flashes)a.cancel()
  flashes=[]
}
function mark(range:Range){
  const current=CSS.highlights.get('mdtex-ref')??new Highlight()
  current.add(range)
  CSS.highlights.set('mdtex-ref',current)
  clearTimeout(timer)
  timer=window.setTimeout(()=>CSS.highlights.delete('mdtex-ref'),1550)
}
function phraseRange(node:Element,phrase:string){
  const text=node.textContent||'',start=text.indexOf(phrase)
  if(start<0||start!==text.lastIndexOf(phrase))return
  const walk=document.createTreeWalker(node,NodeFilter.SHOW_TEXT)
  let offset=0
  const range=new Range()
  for(let n=walk.nextNode();n;n=walk.nextNode()){
    const end=offset+(n.nodeValue?.length||0)
    if(offset<=start&&start<end)range.setStart(n,start-offset)
    if(end>=start+phrase.length){
      range.setEnd(n,start+phrase.length-offset)
      return range
    }
    offset=end
  }
}
function highlight(node:Element){
  const color='color-mix(in srgb,var(--ui-accent,#5dc6ae) 23%, transparent)'
  const flash=node.animate([{backgroundColor:color},{backgroundColor:color,offset:.42},{backgroundColor:'transparent'}],
    {duration:matchMedia('(prefers-reduced-motion: reduce)').matches?650:1550})
  flashes.push(flash)
  flash.onfinish=()=>{flashes=flashes.filter(a=>a!==flash)}
}
async function book(target:Target,peek:boolean){
  const main=document.querySelector<HTMLElement>('main')!
  const n=Number(target.value)-1
  const count=Number(main.dataset.chapters)
  if(!Number.isInteger(n)||n<0||!(n<count))throw Error('该页或章节不在当前文稿中')
  if(peek)return {}
  resumeReading()
  if(Number(main.dataset.chapter)===n&&target.kind==='chapter')main.scrollTo(0,0)
  window.dispatchEvent(new CustomEvent('mdtex-chapter',{detail:n}))
}
function word(value:string,peek:boolean){
  const nodes=document.querySelectorAll<HTMLElement>('#page.docx :is(p,h1,h2,h3,h4,h5,h6,li)')
  let match:HTMLElement|undefined
  for(const el of nodes){
    const text=el.textContent||''
    if(!text.includes(value))continue
    if(match&&!match.contains(el)||text.indexOf(value)!==text.lastIndexOf(value))throw Error('短句不唯一，请补充原文')
    match=el
  }
  if(!match)throw Error('未找到对应的正文段落')
  if(!peek){
    resumeReading()
    match.scrollIntoView({block:'center'})
    const range=phraseRange(match,value)
    if(range)mark(range)
    else highlight(match)
  }
  const text=match.textContent||''
  return {parts:[text.slice(Math.max(0,text.indexOf(value)-60),text.indexOf(value)+125)]}
}
export function back(position:Parameters<typeof resumeReading>[0]){
  clear()
  if(!position)return
  // Navigation may restore a view mode but must never change edit permissions.
  const pressed=(id:string)=>document.getElementById(id)?.getAttribute('aria-pressed')==='true'
  resumeReading({...position,locked:pressed('lock'),source:position.source??pressed('source')})
}
export async function citation(action:string,target:Target & {quote?:string;match?:string;ordinal?:number}){
  const peek=action==='agentPeek'
  if(!peek)clear()
  const request=generation
  if(!peek)await frame()
  if(target.kind==='page'||target.kind==='chapter')return book(target,peek)
  if(target.docx)return word(target.value!,peek)
  for(let i=0;i<16;i++){
    const node=scroller()
    const view=node&&EditorView.findFromDOM(node)
    if(!view){await frame();continue}
    if(view.composing)throw Error('请先结束输入法编辑')
    if(target.quote){
      if(!Number.isSafeInteger(target.line)||target.line<1||target.line>view.state.doc.lines||
        !view.state.doc.line(target.line).text.includes(target.quote))
        target={line:1,kind:'text',value:target.quote}
    }
    const result=locate(view.state.doc,target)
    if(target.match&&!view.state.doc.line(result.line).text.includes(target.match))
      throw Error('文稿已变化，请重新打开定位列表')
    if(peek)return result
    if(request!==generation)return result
    resumeReading()
    window.dispatchEvent(new CustomEvent('mdtex-reveal-line',{detail:result.line}))
    const original=view.state.doc
    const line=view.state.doc.line(result.line)
    const pos=line.from+Math.max(0,line.text.indexOf(target.kind==='text'?target.value!:target.quote||target.match||''))
    const peer=(view.dom as HTMLElement & {citationPeer?:{center:()=>void,view:EditorView,map:(n:number)=>number}}).citationPeer
    const views=[{view,map:(n:number)=>n}]
    if(peer)views.push(peer)
    if(peer)view.scrollDOM.dispatchEvent(new WheelEvent('wheel'))
    view.focus()
    view.dispatch({selection:{anchor:pos},userEvent:'move.agent',effects:[localEdit.of(false),EditorView.scrollIntoView(pos,{y:'center'})]})
    if(peer)peer.view.dispatch({effects:EditorView.scrollIntoView(peer.map(pos),{y:'center'})})
    await frame()
    await frame()
    // Split sync can replace the preview viewport during its height corrections.
    if(peer)for(let tick=0;tick<6;tick++)await frame()
    if(request!==generation||view.state.doc!==original)return result
    const md=document.querySelector<HTMLElement>('.preview-document')
    if(md&&(target.kind==='text'||target.quote||target.match)){
      const snippet=target.kind==='text'?target.value!:target.quote||target.match!
      const hit=phraseRange(md,snippet)
      if(hit){
        for(let p=hit.startContainer.parentElement;p;p=p.parentElement)if(p instanceof HTMLDetailsElement)p.open=true
        mark(hit)
        const scroll=md.closest('.preview-scroll')
        if(scroll)scroll.scrollTop+=hit.getBoundingClientRect().top-scroll.getBoundingClientRect().top-scroll.clientHeight/2
      }
    }
    const sourcePos=pos
    for(const {view:v,map} of views){
      const pos=map(sourcePos)
      if(!v.dom.isConnected||pos>v.state.doc.length)continue
      if(target.kind==='label'){
        const object=Array.from(v.contentDOM.querySelectorAll<HTMLElement>('[data-anchor]'))
          .find(el=>JSON.parse(el.dataset.anchor||'[]').includes(target.value))
        if(object){
          let focus=object
          highlight(object)
          if(object.classList.contains('caption')){
            const table=/\\begin\{table\*?\}/.test(v.state.doc.sliceString(Math.max(0,pos-1800),pos).split(/\\end\{table\*?\}/).pop()||'')
            const selector=table?'.table,.paper-table,table':'.image'
            for(const step of ['previousElementSibling','nextElementSibling'] as const){
              let el=(object.closest('.cm-line')||object)[step]
              for(let i=0;el&&i<8;i++,el=el[step]){
                if(el.matches('.caption,.math-block,.heading')||el.querySelector('.caption'))break
                const media=el.matches(selector)?el:el.querySelector<HTMLElement>(selector)
                if(media){focus=media as HTMLElement;highlight(media);break}
                if(el.textContent?.trim()&&step==='previousElementSibling')break
              }
              if(focus!==object)break
            }
          }
          const rect=focus.getBoundingClientRect(),box=v.scrollDOM.getBoundingClientRect()
          const label=object.getBoundingClientRect()
          const top=Math.min(label.top,rect.top),height=Math.max(label.bottom,rect.bottom)-top
          if(v!==view&&focus!==object)peer?.center()
          v.scrollDOM.scrollTop+=top-box.top-Math.max(12,(box.height-height)/2)
          continue
        }
      }
      const at=v.domAtPos(pos)
      const block=(at.node instanceof Element?at.node:at.node.parentElement)?.closest('.cm-line,.cm-widgetBlock')
      if(target.kind==='text'||result.endLine){
        const end=result.endLine?map(view.state.doc.line(result.endLine).to):pos+target.value!.length
        const to=v.domAtPos(Math.min(end,v.viewport.to))
        const range=new Range()
        range.setStart(at.node,at.offset)
        range.setEnd(to.node,to.offset)
        const exact=target.kind==='text'&&range.toString()!==target.value?
          block&&phraseRange(block,target.value!):range
        if(exact&&!exact.collapsed){mark(exact);continue}
      }
      if(block)highlight(block)
    }
    return result
  }
  throw Error('找不到可定位的文本编辑器')
}

