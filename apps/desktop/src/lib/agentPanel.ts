import './agentPanel.css'
import {messageList,type ChatMessage,type Versions} from './agentMessages'
import {dismissMenus,toggleMenu,type Item} from './menus'
import {agentPicker,type Model} from './agentPicker'
import { agentDock } from './agentDock'
import type { AgentTab as Tab } from '../desk'

type State={provider:string;providers:Record<string,string>;canEdit:boolean;online:boolean;speed:string;stream?:string;inherited?:boolean;id:string;threads:{id:string;title:string}[];models:Model[];model:string;effort:string;warning:string;root:string;name:string;messages:ChatMessage[];versions:Versions;status:string;busy:boolean;occupied:boolean;error?:string}
const drafts=new Map<string,string>()
export function sidebar(button:HTMLButtonElement){
  const box=document.createElement('aside')
  box.id='agent-panel'
  box.setAttribute('aria-label','Codex')
  box.hidden=true
  box.innerHTML=`<div class="ag-head"><button data-action="provider" title="切换 Agent" aria-label="切换 Agent" aria-haspopup="menu"><strong>Codex</strong><svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg></button><span class="ag-name"></span>
    <button data-action="history" title="对话历史" aria-label="对话历史" aria-haspopup="menu"><svg viewBox="0 0 24 24"><path d="M3 4v5h5M3.6 9a9 9 0 1 1 .5 7M12 7v5l3 2"/></svg></button>
    <button data-action="new" title="新对话" aria-label="新对话"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></button>
    <button data-action="close" title="关闭侧栏" aria-label="关闭侧栏"><svg viewBox="0 0 24 24"><path d="m6 6 12 12M6 18 18 6"/></svg></button></div>
    <button class="ag-project" data-action="folder" title="选择工作目录"><svg viewBox="0 0 24 24"><path d="M3 7V5h6l2 2h10v12H3zm0 4h18"/></svg><span></span><svg viewBox="0 0 24 24"><path d="m7 10 5 5 5-5"/></svg></button>
    <div class="ag-chat" role="log"></div>
    <button class="ag-review" data-action="review" hidden></button>
    <div class="ag-notice" role="status"></div>
    <div class="ag-compose"><textarea maxlength="16000" rows="3" aria-label="给 Codex 发送消息" placeholder="发送消息…"></textarea>
      <div><button class="agent-chip" data-action="model" aria-label="模型与推理强度" aria-haspopup="dialog"></button><button data-action="editMode" hidden>只读</button><button data-action="network" aria-label="工具联网" aria-pressed="false" disabled><svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/><path class="ag-off" d="M3 3l18 18"/></svg></button><button data-action="send" aria-label="发送"><svg viewBox="0 0 24 24"><path/></svg></button></div>
    </div>`
  document.body.append(box)
  const get=(sel:string)=>box.querySelector<HTMLElement>(sel)!
  const cmd=(name:string)=>box.querySelector<HTMLButtonElement>('[data-action="'+name+'"]')!
  const area=box.querySelector('textarea')!, chat=get('.ag-chat'), notice=get('.ag-notice')
  let tab:Tab|null=null, state:State|undefined, revision=0, signature='', waiting=false
  const list=messageList(chat,notice,(action,value,at)=>void request(action,value,at),buttons)
  const picker=agentPicker(cmd('model'),false,(key,value)=>void request(key,value))
  const live=document.createElement('div')
  live.className='ag-answer'
  type Rich=ReturnType<typeof import('./agentMarkdown').richChat>
  let rich:Rich|undefined,loading=false
  async function navigate(value:string,peek=false){
    if(!tab||!state||box.hidden)return
    const result=await window.desk?.agent(peek?'previewLink':'openLink',{id:state.id,key:tab.key,value}) as import('./agentMarkdown').ReferenceResult|null
    if(!result?.ok)throw Error(result?.error||'无法打开链接，请检查文件路径和项目目录。')
    return result
  }
  function ensureRenderer(){
    if(rich||loading||box.hidden)return
    loading=true
    void import('./agentMarkdown').then(({richChat})=>{
      if(!box.isConnected||box.hidden)return
      rich=richChat(chat,notice,navigate)
      rich.history()
      if(state?.stream)updateStream()
    }).catch(()=>{notice.textContent='渲染组件未加载，已显示原文。'}).finally(()=>{loading=false})
  }
  function updateStream(){
    const text=state?.stream||''
    if(!text){rich?.stop();live.remove();live.replaceChildren();live.classList.remove('ag-rich');return}
    const first=!live.isConnected
    if(first){
      const follow=chat.scrollHeight-chat.scrollTop-chat.clientHeight<40
      chat.append(live)
      if(follow)chat.scrollTop=chat.scrollHeight
    }
    if(rich)rich.stream(live,text)
    else{
      ensureRenderer()
      const follow=chat.scrollHeight-chat.scrollTop-chat.clientHeight<40
      live.textContent=text
      if(follow)chat.scrollTop=chat.scrollHeight
    }
  }
  const dock=agentDock(box,button,width=>{
    if(!tab)return
    tab.agentWidth=width
    window.desk?.send('agentDock',{key:tab.key,open:true,width})
  })
  function buttons(){
    const busy=!!state?.busy
    const alt=!!state?.provider&&state.provider!=='codex'
    cmd('send').disabled=list.editing||waiting||!state||(!busy&&(!area.value.trim()||state.occupied))
    cmd('send').title=busy?'停止':alt?'发送 (Enter) · 仅访问项目内已打开的文稿':'发送 (Enter) · 使用 Codex 云端服务，可读写当前项目'
    cmd('send').setAttribute('aria-label',busy?'停止':'发送')
    cmd('send').querySelector('path')!.setAttribute('d',busy?'M7 7h10v10H7Z':'M12 19V5m-6 6 6-6 6 6')
    list.lock(busy||waiting||!state,!!state?.occupied)
    const locked=busy||waiting||!state||list.editing
    cmd('new').disabled=locked||!state?.messages.length
    cmd('folder').disabled=locked
    cmd('history').disabled=locked||!state?.threads.length
    cmd('provider').disabled=locked||!!state?.occupied
    const mode=cmd('editMode')
    mode.hidden=!alt
    mode.textContent=state?.canEdit?'可修改':'只读'
    mode.title=state?.canEdit?'允许提出修改，手动审阅和保存':'仅允许读取，点击启用编辑器修改'
    mode.setAttribute('aria-pressed',String(!!state?.canEdit))
    mode.disabled=locked
    const network=cmd('network')
    network.hidden=alt
    network.disabled=busy||waiting||!state||state.occupied
    network.setAttribute('aria-pressed',String(!!state?.online))
    network.title=state?.online?'工具联网已开启 · 允许实时搜索和终端联网，点击关闭':'工具联网已关闭 · 仍使用 Codex 云端服务，点击开启'
    cmd('model').hidden=alt&&!state?.models.length
    cmd('model').disabled=locked||!state?.models.length
  }
  function paint(at?:number){
    const s=state
    get('.ag-name').textContent=tab?.name||''
    const name=s?.providers?.[s.provider]||'Codex'
    cmd('provider').querySelector('strong')!.textContent=name
    box.setAttribute('aria-label',name)
    area.setAttribute('aria-label','给 '+name+' 发送消息')
    box.setAttribute('aria-label',name)
    area.setAttribute('aria-label','给 '+name+' 发送消息')
    if(s)picker.update(s)
    const review=cmd('review')
    review.hidden=!tab?.pending&&!tab?.conflict
    review.textContent=(tab?.pending?'审阅修改 · '+tab.reviewedFiles+' 份文稿 · '+tab.pending+' 处':'')+(tab?.conflict?(tab.pending?'  ·  ':'')+'比较磁盘版本':'')+'  ›'
    review.onclick=()=>window.desk?.send('changes')
    const project=get('.ag-project span')
    project.textContent=s?.root||''
    cmd('folder').title=(s?.root||'')+' · 选择工作目录'
    notice.textContent=s?.busy?s.status:s?.warning?s.warning:tab?.dirty?(/\.(md|markdown|txt|tex|docx)$/i.test(tab.name.split(' · ')[0])?'可读取当前草稿':'此格式的未保存内容暂不可读'):s?.occupied?'其他文稿的任务正在运行':''
    const stamp=s?s.id+'/'+s.messages.length:'empty'
    if(stamp!==signature){
      signature=stamp
      const keep=!!s&&live.isConnected&&chat.scrollHeight-chat.scrollTop-chat.clientHeight>40
      const top=chat.scrollTop
      list.render(s?.messages||[],s?.versions||{},at)
      if(keep)chat.scrollTop=top
      if(rich)rich.history()
      else if(s?.messages.some(m=>m.role==='assistant'))ensureRenderer()
    }
    updateStream()
    buttons()
  }
  function rememberDraft(){
    if(!state||!tab)return
    const key=tab.key+'|'+state.id
    drafts.delete(key)
    if(area.value)drafts.set(key,area.value)
    if(drafts.size>64)drafts.delete(drafts.keys().next().value!)
  }
  async function request(action='status',value?:string,at?:number){
    if(!tab||box.hidden||waiting)return
    const id=++revision
    const text=area.value.trim()
    waiting=action!=='status'
    buttons()
    try{
      const res=await window.desk?.agent(action,{key:tab.key,id:state?.id,length:state?.messages.length,value:action==='edit'?undefined:value,at,root:state?.root,text:action==='send'?text:action==='edit'?value:undefined}) as State|null
      if(id!==revision)return
      if(!res||res.error){notice.textContent=res?.error||'请重新打开侧栏';return}
      if(state?.id!==res.id){
        const pending=state?'':area.value
        if(state)picker.close()
        area.value=drafts.get(tab.key+'|'+res.id)||''
        if(pending)compose(pending)
      }
      state=res
      if(action==='send'&&area.value.trim()===text)area.value=''
      rememberDraft()
      paint(at)
    }catch{if(id===revision)notice.textContent='无法连接 Agent'}
    finally{
      if(id===revision){
        waiting=false
        buttons()
        if(resync){resync=false;void request()}
      }
    }
  }
  let resync=false
  const sync=()=>{if(waiting)resync=true;else if(!box.hidden)void request()}
  const unsubscribe=window.desk?.progress(e=>{
    if(box.hidden)return
    if(e.done){sync();return}
    if(!state||e.key!==tab?.key||state.id!==e.id)return
    const stream=state.stream||''
    if(e.offset>stream.length){sync();return}
    state.stream=stream.slice(0,e.offset)+e.delta
    state.status=e.status
    notice.textContent=e.status
    updateStream()
  })
  window.addEventListener('preferences-changed',sync)
  function activate(next:Tab|null,manual=false){
    const same=next&&next.key===tab?.key&&next.name===tab.name
    const open=!!next?.agentOpen
    const changed=open===box.hidden
    tab=next
    dock.show(open,next?.agentWidth,!!same||manual)
    if(same&&!changed){if(open)paint();return}
    if(open)dismissMenus()
    revision++;waiting=false;resync=false;picker.close()
    window.desk?.subscribe(next&&open?next.key:'')
    state=undefined;signature=''
    rich?.destroy();rich=undefined
    live.remove();live.replaceChildren();chat.replaceChildren()
    area.value=''
    if(open){paint();void request()}
  }
  function toggle(next:Tab){
    next.agentOpen=box.hidden
    window.desk?.send('agentDock',{key:next.key,open:next.agentOpen})
    activate(next,true)
    if(next.agentOpen)area.focus()
  }
  area.oninput=()=>{rememberDraft();buttons()}
  area.onkeydown=e=>{
    if(e.isComposing)return
    e.stopPropagation()
    if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();if(!state?.busy&&!cmd('send').disabled)void request('send')}
    if(e.key==='Escape'&&tab)toggle(tab)
  }
  cmd('provider').onclick=()=>{
    if(!state)return
    const rows=Object.entries(state.providers).map<Item>(([id,name])=>['scroll',name,'',()=>void request('provider',id),id===state?.provider])
    toggleMenu('agent-provider-menu','Agent',cmd('provider'),[rows,[
      ['scroll','跟随默认助手','',()=>void request('provider','default')],
      ['tools','Agent 与 API…','',()=>void import('../workbench/providers').then(m=>m.providers(state?.provider))]
    ]])
  }
  cmd('editMode').onclick=()=>void request('editMode',state?.canEdit?'off':'on')
  cmd('close').onclick=()=>{if(tab)toggle(tab)}
  cmd('folder').onclick=()=>void request('folder')
  cmd('new').onclick=()=>void request('new')
  cmd('history').onclick=()=>{
    if(!state)return
    const rows=state.threads.map<Item>(t=>['scroll',t.title,'',()=>void request('switch',t.id),t.id===state?.id])
    toggleMenu('agent-history-menu','文稿对话',cmd('history'),[rows,[['remove','清除此文件的对话历史…','',()=>void request('clear')]]])
  }
  cmd('network').onclick=()=>void request('network',state?.online?'off':'on')
  cmd('send').onclick=()=>void request(state?.busy?'stop':'send')
  function compose(question:string) {
    const combined=area.value ? area.value+'\n\n'+question : question
    if(combined.length>area.maxLength){notice.textContent='草稿过长，请先整理后再添加诊断。';return}
    area.value=combined
    area.dispatchEvent(new Event('input'))
    area.focus()
    area.setSelectionRange(combined.length,combined.length)
    area.scrollTop=area.scrollHeight
  }
  return {activate,toggle,compose,destroy(){revision++;rich?.destroy();picker.destroy();unsubscribe?.();window.removeEventListener('preferences-changed',sync);dock.destroy();box.remove()}}
}
