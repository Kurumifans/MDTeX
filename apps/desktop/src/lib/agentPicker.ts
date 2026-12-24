import {dismissMenus} from './menus'
import './agentPicker.css'
export type Model={id:string;name:string;efforts:string[];defaultEffort:string;fast:boolean;rate?:string;inheritedFast:boolean}
type Selection={models:Model[];model:string;effort:string;speed:string;inherited?:boolean}
const names:Record<string,string>={off:'关闭',none:'关闭',minimal:'最低',low:'低',medium:'中',high:'高',xhigh:'特高',max:'最高',ultra:'极致',persistent:'持续'}
const label=(m:Model)=>m.name.replace(/-(Astra|Sol|Terra|Luna)$/i,' $1')
const effortName=(val:string)=>names[val]||val||'自动'
const bolt='<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M13.4 2.7 4 14a1 1 0 0 0 .8 1.6h5.4l-1 5.2c-.2 1.1.9 1.4 1.6.6L20 10a1 1 0 0 0-.8-1.6h-5.4l1-5.1c.2-1-.8-1.4-1.4-.6Z"/></svg>'
const isFast=(m:Model|undefined,speed:string)=>!!m?.fast&&(speed?speed==='priority':m.inheritedFast)
export function agentPicker(button:HTMLButtonElement,defaults:boolean,choose:(key:'model'|'effort'|'speed',value:string)=>void){
  let state:Selection={models:[],model:'',effort:'',speed:''}
  const panel=document.createElement('section')
  panel.className='agent-picker'
  panel.popover='auto'
  panel.setAttribute('aria-label','模型与推理强度')
  panel.setAttribute('role','dialog')
  button.after(panel)
  const reset=defaults?'CLI 默认':'跟随设置'
  function place(){
    const rect=button.getBoundingClientRect()
    const parent=button.closest(defaults?'dialog':'#agent-panel')?.getBoundingClientRect()
    const edge=defaults?(parent?.right??innerWidth)-panel.offsetWidth-18:(parent?.left??0)+12
    const preferred=defaults?Math.min(rect.right-panel.offsetWidth,edge):Math.max(edge,rect.left)
    const left=Math.min(innerWidth-panel.offsetWidth-10,Math.max(10,preferred))
    panel.style.left=left+'px'
    panel.style.top=Math.max(6,Math.min(innerHeight-panel.offsetHeight-8,!defaults&&rect.top>panel.offsetHeight+12?rect.top-panel.offsetHeight-8:rect.bottom+8))+'px'
  }
  const opened=()=>panel.matches(':popover-open')
  const close=()=>{if(opened())panel.hidePopover()}
  let refresh: (()=>void)|undefined
  let controlsFor=''
  function draw(list=false){
    if(opened()&&!matchMedia('(prefers-reduced-motion: reduce)').matches)
      panel.animate([{opacity:.7,transform:'scale(.985)'},{opacity:1,transform:'none'}],{duration:145})
    refresh=undefined
    controlsFor=''
    panel.replaceChildren()
    const current=state.models.find(m=>m.id===state.model)
    if(list||!current){
      panel.classList.add('choices')
      panel.classList.remove('fast')
      for(const m of [null,...state.models]){
        const b=document.createElement('button')
        b.type='button'
        b.dataset.model=m?.id||''
        b.textContent=m?label(m):reset
        b.setAttribute('aria-pressed',String(m?m===current&&(defaults||!state.inherited):!current||state.inherited===true))
        b.onclick=()=>{
          if(!m)close()
          choose('model',m?.id||'')
        }
        panel.append(b)
      }
      if(opened())place()
      return
    }
    panel.classList.remove('choices')
    panel.innerHTML=`<div class="level-head">
      <button class="quick" type="button" aria-label="快速模式">${bolt}</button>
      <strong aria-live="polite"></strong>
      <button type="button" class="reset"><svg viewBox="0 0 24 24"><path d="M3 4v6h6M3.5 9a9 9 0 1 1 1.4 9"/></svg></button>
    </div>
    <button type="button" class="pick-name"></button>
    <div class="levels">
      <div class="effort-rail">
        <div class="effort-fill"><div class="flow"></div></div>
        <div class="marks"></div><div class="thumb"></div>
        <input type="range" aria-label="推理强度" min="0" step="1">
      </div>
      <button type="button" class="infinite" aria-label="持续推理" title="持续推理"><svg viewBox="0 0 24 24"><path d="M12 12C8 6 2 6 2 12s6 6 10 0 10-6 10 0-6 6-10 0Z"/></svg></button>
    </div>`
    const get=(s:string)=>panel.querySelector<HTMLButtonElement>(s)!
    const model=get('.pick-name')
    model.textContent=label(current)
    model.insertAdjacentHTML('beforeend','<svg viewBox="0 0 16 16"><path d="m6 3 5 5-5 5"/></svg>')
    model.onclick=()=>{draw(true);panel.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus()}
    const levels=current.efforts.filter(e=>e!=='persistent')
    const range=panel.querySelector('input')!
    const infinity=get('.infinite')
    infinity.hidden=!current.efforts.includes('persistent')
    let last=levels.includes(state.effort)?state.effort:levels.includes(current.defaultEffort)?current.defaultEffort:levels.at(-1)
    infinity.onclick=()=>choose('effort',state.effort==='persistent'&&last?last:'persistent')
    const quick=get('.quick')
    quick.disabled=!current.fast
    quick.onclick=()=>choose('speed',isFast(current,state.speed)?'default':'priority')
    const flow=panel.querySelector('.flow')!
    for(let i=0;i<9;i++){
      const dot=document.createElement('i')
      dot.style.cssText='top:'+(13+(i*29)%72)+'%;animation-delay:-'+(i*.18)+'s;animation-duration:1.62s'
      flow.append(dot)
    }
    const undo=get('.reset')
    undo.title=reset
    undo.setAttribute('aria-label',reset)
    undo.onclick=()=>{close();choose('model','')}
    range.max=String(Math.max(0,levels.length-1))
    range.disabled=levels.length<2
    panel.querySelector<HTMLElement>('.effort-rail')!.hidden=!levels.length
    panel.querySelector('.marks')!.append(...levels.map(()=>document.createElement('i')))
    function paint(val:string){
      const index=val==='persistent'?levels.length-1:Math.max(0,levels.indexOf(val))
      if(levels.includes(val))last=val
      const caption=panel.querySelector('strong')!
      if(caption.textContent!==effortName(val)){
        if(caption.textContent&&!matchMedia('(prefers-reduced-motion: reduce)').matches)
          caption.animate([{opacity:.55,transform:'translateY(2px)'},{opacity:1,transform:'none'}],{duration:140})
        caption.textContent=effortName(val)
      }
      range.value=String(index)
      range.setAttribute('aria-valuetext',effortName(val))
      infinity.setAttribute('aria-pressed',String(val==='persistent'))
      panel.dataset.minimum=String(index===0)
      panel.style.setProperty('--amount',String(index/Math.max(1,levels.length-1)))
    }
    controlsFor=current.id
    refresh=()=>{
      const fast=isFast(current,state.speed)
      panel.classList.toggle('fast',fast)
      quick.setAttribute('aria-pressed',String(fast))
      quick.title=current.fast?(fast?'切回标准速度':'开启快速模式'+(current.rate?' · '+current.rate+'×':'')+'，用量增加'):'此模型不支持快速模式'
      if(!range.matches(':active'))paint(state.effort||current.defaultEffort)
    }
    refresh()
    range.oninput=()=>paint(levels[+range.value])
    range.onchange=()=>choose('effort',levels[+range.value])
    if(opened())place()
  }
  // Auto popovers light-dismiss on pointerdown. Remember the state so a
  // second click on the trigger doesn't immediately reopen the panel.
  let toggling=false
  button.onpointerdown=()=>{toggling=opened()}
  button.onclick=e=>{
    if(e.detail&&toggling){toggling=false;close();return}
    if(opened()){close();return}
    dismissMenus()
    draw()
    if(!panel.isConnected)button.after(panel)
    panel.showPopover()
    place()
  }
  panel.ontoggle=()=>button.setAttribute('aria-expanded',String(opened()))
  window.addEventListener('mdtex-dismiss',close)
  window.addEventListener('resize',close)
  return {close,update(next:Selection){
    state=next
    const m=state.models.find(v=>v.id===state.model)
    const fast=isFast(m,state.speed)
    const text=m?label(m)+'  '+(state.effort==='persistent'?'∞':effortName(state.effort)):'CLI 默认'
    if(button.textContent!==text||button.classList.contains('fast')!==fast){
      button.textContent=text
      button.classList.toggle('fast',fast)
      if(fast)button.insertAdjacentHTML('afterbegin',bolt)
    }
    button.setAttribute('aria-label',text+(fast?'，快速模式':''))
    button.title=(state.inherited?'跟随设置 · ':'')+(m?'模型与推理强度':'选择模型')+(fast?' · 快速模式':'')
    if(opened()){
      if(refresh&&controlsFor===m?.id)refresh()
      else draw()
      place()
    }
  },destroy(){close();window.removeEventListener('mdtex-dismiss',close);window.removeEventListener('resize',close);panel.remove()}}
}
