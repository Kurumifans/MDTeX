export type ChatMessage={role:string;text:string;wrote?:boolean;legacy?:boolean;time?:number}
export type Versions=Record<number,{number:number;total:number;prev?:string;next?:string}>
type Invoke=(action:string,value?:string,at?:number)=>void

const paths={
  copy:'M10 9h9a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2ZM5 15a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1',
  check:'m4 12 5 5L20 6',
  edit:'m4 16-1 5 5-1L21 7a2 2 0 0 0 0-3l-1-1a2 2 0 0 0-3 0ZM14 6l4 4',
  regenerate:'M20 4v6h-6M4 20v-6h6M20 10a8.2 8.2 0 0 0-15-3m-1 7a8.2 8.2 0 0 0 15 3',
  prev:'m15 6-6 6 6 6',next:'m9 6 6 6-6 6',
}
function element(cls:string){
  const el=document.createElement('div')
  el.className=cls
  return el
}
function control(label:string,fn:()=>void,icon?:keyof typeof paths){
  const b=document.createElement('button')
  b.type='button'
  b.title=label
  b.setAttribute('aria-label',label)
  if(icon){
    b.dataset.tool=icon
    b.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+paths[icon]+'"/></svg>'
  }else b.textContent=label
  b.onclick=fn
  return b
}

export function messageList(chat:HTMLElement,notice:HTMLElement,invoke:Invoke,changed:()=>void){
  const answers=new WeakMap<Element,string>()
  let editing:HTMLElement|undefined
  let locked=false,occupied=false
  function lock(busy:boolean,other:boolean){
    if(locked===busy&&occupied===other)return
    locked=busy;occupied=other
    for(const row of chat.querySelectorAll<HTMLFieldSetElement>('.ag-tools'))row.disabled=busy
    for(const b of chat.querySelectorAll<HTMLButtonElement>('[data-tool=edit],[data-tool=regenerate]'))b.disabled=other
    const send=editing?.querySelector<HTMLButtonElement>('.ag-submit')
    if(send)send.disabled=busy||other||!editing?.querySelector('textarea')?.value.trim()
  }
  function render(messages:ChatMessage[],versions:Versions,at?:number){
    const old=at==null?null:chat.children[at]
    const focused=old?.querySelector<HTMLButtonElement>('.ag-versions :focus')?.dataset.tool
    const offset=old?old.getBoundingClientRect().top-chat.getBoundingClientRect().top:0
    const existing=Array.from(chat.children)
    editing=undefined
    chat.replaceChildren()
    locked=false;occupied=false
    let lastWrite=-1
    for(const [i,m] of messages.entries())if(m.wrote)lastWrite=i
    for(const [i,m] of messages.entries()){
      const user=m.role==='user'
      const row=element(user?'ag-row from-user':'ag-row from-agent')
      const previous=existing[i]?.firstElementChild
      const reuse=!user&&previous&&answers.get(previous)===m.text
      const msg=reuse?previous:element(user?'ag-user':'ag-answer')
      if(!reuse)msg.textContent=m.text
      if(!user)answers.set(msg,m.text)
      row.append(msg)
      chat.append(row)
      if(user&&messages[i+1]?.role!=='assistant')continue
      const tools=document.createElement('fieldset')
      tools.className='ag-tools'
      const copy=control('复制',async()=>{
        try{
          await navigator.clipboard.writeText(m.text)
          const path=copy.querySelector('path')!
          path.setAttribute('d',paths.check)
          setTimeout(()=>path.setAttribute('d',paths.copy),1300)
        }catch{notice.textContent='复制失败，请选中文字后复制'}
      },'copy')
      if(user&&m.time){
        const stamp=document.createElement('time')
        const date=new Date(m.time)
        stamp.textContent=String(date.getHours()).padStart(2,'0')+':'+String(date.getMinutes()).padStart(2,'0')
        stamp.title=date.toLocaleString()
        tools.append(stamp)
      }
      tools.append(copy)
      row.append(tools)
      const index=user?i:i-1
      if(messages[index]?.role!=='user')continue
      const warning=index<=lastWrite?'后续有文件修改，切换版本不会撤销。':messages[index].legacy?'仅更改对话，已写入的文件不会回退。':''
      function open(retry:boolean){
        if(editing||locked||occupied)return
        const form=element('ag-revise')
        editing=form
        const field=document.createElement('textarea')
        field.maxLength=16000
        field.value=messages[index].text
        field.setAttribute('aria-label','编辑消息')
        const title=element('ag-revise-info')
        title.textContent=warning
        const footer=element('ag-revise-footer')
        const cancel=control('取消',()=>{
          editing=undefined
          form.remove()
          row.classList.remove('editing')
          changed()
          tools.querySelector<HTMLButtonElement>(retry?'[data-tool=regenerate]':'[data-tool=edit]')?.focus({preventScroll:true})
        })
        const submit=control(retry?'重新生成':'发送',()=>{
          if(!locked&&!occupied&&field.value.trim())invoke(retry?'regenerate':'edit',field.value.trim(),index)
        })
        submit.className='ag-submit'
        footer.append(cancel,submit)
        if(!retry)form.append(field)
        if(warning)form.append(title)
        form.append(footer)
        form.onkeydown=e=>{
          e.stopPropagation()
          if(e.isComposing)return
          if(e.key==='Escape'){e.preventDefault();cancel.click()}
          if(e.target===field&&e.key==='Enter'&&!e.shiftKey){e.preventDefault();submit.click()}
        }
        field.oninput=()=>{submit.disabled=locked||occupied||!field.value.trim()}
        row.classList.add('editing')
        row.append(form)
        changed()
        if(!retry)field.setSelectionRange(field.value.length,field.value.length)
        const focus=retry?cancel:field
        focus.focus({preventScroll:true})
        form.scrollIntoView({block:'nearest'})
      }
      if(user){
        tools.append(control('编辑消息',()=>open(false),'edit'))
        const v=versions[i]
        if(v){
          const nav=element('ag-versions')
          const prev=control('上一个版本',()=>invoke('switch',v.prev,i),'prev')
          const next=control('下一个版本',()=>invoke('switch',v.next,i),'next')
          prev.disabled=!v.prev;next.disabled=!v.next
          nav.append(prev,v.number+'/'+v.total,next)
          tools.append(nav)
        }
      }else{
        tools.append(control('重新生成',()=>warning?open(true):invoke('regenerate',undefined,index),'regenerate'))
      }
    }
    if(at!=null&&chat.children[at]){
      const target=chat.children[at]
      chat.scrollTop+=target.getBoundingClientRect().top-chat.getBoundingClientRect().top-Math.max(0,Math.min(offset,chat.clientHeight*.45))
      if(focused){
        const active=target.querySelector<HTMLButtonElement>('[data-tool='+focused+']:enabled')??target.querySelector<HTMLButtonElement>('.ag-versions button:enabled')
        active?.focus({preventScroll:true})
      }
      if(!matchMedia('(prefers-reduced-motion: reduce)').matches)
        for(const row of [target,target.nextElementSibling])row?.animate([{opacity:.4,transform:'translateY(4px)'},{opacity:1,transform:'none'}],{duration:185,easing:'ease-out'})
    }else chat.scrollTop=chat.scrollHeight
  }
  return {render,lock,get editing(){return !!editing}}
}
