import {btn,el,frame,request,tr,type Page,type Tab} from './ui'
import {caption,commands,control,execute,hint,type Command} from '../lib/commands'
import {editor,entries,type Anchor} from './outline'
import './palette.css'
type Index={tabs:Tab[];canBack:boolean;canForward:boolean;root?:string;recent:{file:string;key:string}[]}
type Item={name:string;description?:string;tag?:string;search?:string;disabled?:string;run:()=>unknown}
type Result={cancelled?:boolean;limited?:boolean;checked:number;skipped:number;items:{name:string;ticket:string;context?:string;at?:number}[]}
const modes=[
  ['', '文件','Files'],['>','命令','Commands'],['@','章节','Outline'],['#','图表与公式','Objects'],
  [':','行号','Line'],['?','设置','Settings'],
]
function reason(c:Command,active:Tab|undefined,state:Index){
  if(c.scope==='back'&&!state.canBack||c.scope==='nextLocation'&&!state.canForward)return '没有可返回的位置'
  if(c.scope==='multiple'&&state.tabs.length<2)return '仅一个标签'
  if(c.scope==='pending'&&!state.tabs.some(t=>t.pending))return '无待审修改'
  if(!active&&c.scope!=='global')return '请先打开文稿'
  if(c.scope==='file'&&!active?.file)return '请先保存文稿'
  if(c.scope==='write'){
    if(document.getElementById('save')?.hidden)return '只读格式'
    if(active?.saving)return '正在保存'
    if(c.id==='save'&&active?.pending)return '请先完成审阅'
    if(c.id==='save'&&active?.conflict)return '请先处理冲突'
    if(c.id==='save'&&document.querySelector('#save:disabled'))return '请另存副本'
  }
  const b=control(c)
  if(b!==undefined&&(!b||b.hidden||b.disabled))return '当前文稿不可用'
}
export async function palette(page:Page){
  const f=frame(tr('快速打开','Quick open'),'wb-palette')
  const input=el('input')
  input.type='text'
  input.spellcheck=false
  input.autocomplete='off'
  input.setAttribute('role','combobox')
  input.setAttribute('aria-label',tr('查找文件、命令或文稿位置','Find files, commands or locations'))
  input.setAttribute('aria-expanded','true')
  input.setAttribute('aria-controls','wb-results')
  input.setAttribute('aria-autocomplete','list')
  f.header.firstChild!.replaceWith(input)
  f.body.id='wb-results'
  f.body.setAttribute('role','listbox')
  const strip=el('div','wb-row wb-strip')
  const trigger=(prefix:string)=>{input.value=prefix;input.focus();update()}
  const buttons=modes.map(([prefix,name,en])=>btn((prefix?prefix+' ':'')+tr(name,en),()=>trigger(prefix)))
  strip.append(...buttons)
  f.body.before(strip)
  input.focus()
  let state:Index
  try{state=await request<Index>({op:'documents'})}catch(e){f.warn(e);return}
  if(!f.box.open)return
  const current=state.tabs.find(t=>t.active)
  let cached:Anchor[]|undefined,job=0,scanning=false,external=false
  let selected=-1,rows:HTMLButtonElement[]=[]
  const locate=(target?:object,key=current?.key)=>async()=>{
    if(key)await request({op:'navigate',key,target})
    f.close()
  }
  function select(i:number,scroll=true){
    if(!rows.length)return
    rows[selected]?.setAttribute('aria-selected','false')
    selected=(i+rows.length)%rows.length
    const row=rows[selected]
    row.setAttribute('aria-selected','true')
    input.setAttribute('aria-activedescendant',row.id)
    if(scroll)row.scrollIntoView({block:'nearest'})
  }
  function tidy(s:string){
    return s.length>62&&/^(?:[A-Za-z]:[\\/]|\/)/.test(s)?'…'+s.slice(-58):s
  }
  function render(items:Item[],empty=tr('没有匹配项','No matches')){
    f.body.replaceChildren()
    input.removeAttribute('aria-activedescendant')
    selected=-1
    rows=items.slice(0,150).map((it,i)=>{
      const b=btn('',()=>void f.guard(it.run),'wb-result')
      b.id='wb-hit-'+i
      b.setAttribute('role','option')
      b.disabled=!!it.disabled
      b.setAttribute('aria-disabled',String(b.disabled))
      b.tabIndex=-1
      const primary=el('span')
      primary.append(el('span','',it.name))
      if(it.description)primary.append(el('small','',tidy(it.description)))
      b.append(primary)
      if(it.disabled||it.tag)b.append(el('kbd','',it.disabled||it.tag))
      b.title=[it.name,it.description,it.disabled].filter(Boolean).join('\n')
      b.onpointermove=()=>select(i,false)
      f.body.append(b)
      return b
    })
    if(rows.length)select(Math.max(0,rows.findIndex(b=>!b.disabled)))
    else f.body.append(el('p','muted',empty))
    if(items.length>rows.length)f.warn('显示前 '+rows.length+' 项，共 '+items.length+' 项。继续输入可缩小范围。')
  }
  function cancel(){
    job++
    if(scanning||external)void request({op:'cancelSearch'}).catch(()=>{})
    scanning=external=false
  }
  f.box.addEventListener('close',cancel)
  async function project(content:boolean){
    cancel()
    const id=job
    scanning=true
    const query=input.value.trim()
    const stop=btn(tr('停止','Cancel'),()=>{cancel();update()})
    f.footer.replaceChildren(el('small','',tr('仅搜索当前项目','This project only')),stop)
    render([],tr('正在搜索…','Searching…'))
    try{
      const r=await request<Result>({op:'project',query,content})
      if(id!==job||!f.box.open||r.cancelled)return
      f.footer.replaceChildren(btn(tr('返回已打开文稿','Open tabs'),update))
      external=true
      f.warn((r.limited?'已达到搜索上限 · ':'')+'检查 '+r.checked+' 项'+(r.skipped?' · 跳过 '+r.skipped+' 项':'')+' · 磁盘版')
      render(r.items.map(t=>({name:t.name,tag:t.at?'L'+t.at:'',description:t.context,run:async()=>{
        await request({op:'projectOpen',ticket:t.ticket});f.close()
      }})))
    }catch(e){if(id===job){update();f.warn(e)}}
    finally{if(id===job)scanning=false}
  }
  function update(){
    cancel()
    const mode=modes.findIndex(([p])=>p&&input.value.startsWith(p))
    const prefix=modes[mode]?.[0]||''
    const q=input.value.slice(prefix.length).trim().toLowerCase()
    const terms=q.split(/\s+/)
    buttons.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===Math.max(0,mode))))
    f.footer.replaceChildren()
    f.warn('')
    let items:Item[]=[]
    input.placeholder=tr('文件名、目录或最近的标签页','File name, directory or recent tab')
    if(prefix==='>'||prefix==='?'){
      input.placeholder=tr('搜索命令','Find a command')
      const set=['settings','shortcuts','dependencies','profiles','library','layout','about']
      items=commands.filter(c=>prefix==='>'||set.includes(c.id)).map(c=>({
        name:caption(c),tag:hint(c.id),search:c.id+' '+c.zh+' '+c.en,disabled:reason(c,current,state),
        run:()=>{f.close();execute(c,window.desk!.send)},
      }))
      if(prefix==='?')for(const [id,name] of [['appearance','外观与配色'],['editor','Markdown 语言与效果'],['agent','Codex 默认模型与推理强度']] as const){
        items.push({name,run:async()=>{const m=await import('../lib/appearance');f.close();m.showSettings(id)}})
      }
    }else if(prefix==='@'||prefix==='#'){
      cached??=entries(current?.type||'')
      items=cached.filter(a=>prefix==='@'?a.type==='章节':a.type!=='章节').map(a=>({
        name:a.name,tag:a.type+' · '+(a.nav?'':'L')+a.line,description:a.label&&a.label!==a.name?a.label:undefined,
        run:a.nav?()=>{f.close();a.nav!.click()}:locate(a.label?{line:a.line,kind:'label',value:a.label}:{line:a.line,match:a.match}),
      }))
    }else if(prefix===':'){
      const chapters=Number(document.querySelector<HTMLElement>('main')?.dataset.chapters)
      const max=chapters||editor()?.state.doc.lines||0
      const n=Number(q)
      if(!Number.isSafeInteger(n) ||n<1||n>max){
        render([],max?'请输入 1–'+max+' 之间的'+(chapters?'章节或页码':'行号'):'当前文稿无法按行定位')
        return
      }
      render([{name:chapters?'前往第 '+n+' 章或页':'前往第 '+n+' 行',run:locate(chapters?{line:1,kind:'chapter',value:String(n)}:{line:n})}])
      return
    }else{
      items=state.tabs.map(t=>({name:t.name,description:t.file,tag:t.conflict?'磁盘已变化':t.pending?t.pending+' 处待审':t.dirty?'未保存':t.active?'当前':t.locked?'只读':'',run:locate(undefined,t.key)}))
      for(const item of state.recent)items.push({name:item.file.split(/[\\/]/).pop()!,description:item.file,tag:'最近关闭',run:async()=>{await request({op:'recent',key:item.key});f.close()}})
      if(state.root){
        const root=el('small','wb-root',tidy(state.root))
        root.title=state.root
        const content=btn(tr('搜索正文','Search text'),()=>void project(true))
        content.disabled=q.length<2
        f.footer.append(root,btn(tr('搜索文件名','Search files'),()=>void project(false)),content)
      }
    }
    const filtered=items.filter(it=>{
      const all=[it.name,it.tag,it.search,it.description].join(' ').toLowerCase()
      return terms.every(t=>all.includes(t))
    })
    if(q)filtered.sort((a,b)=>Number(b.name.toLowerCase().startsWith(q))-Number(a.name.toLowerCase().startsWith(q)))
    render(filtered)
  }
  input.addEventListener('input',e=>{if(!(e as InputEvent).isComposing)update()})
  input.addEventListener('compositionend',update)
  input.onkeydown=e=>{
    if(e.isComposing||e.keyCode===229)return
    if(e.key==='Enter'){e.preventDefault();if(!e.repeat)rows[selected]?.click()}
    else if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault()
      const step=e.key==='ArrowDown'?1:-1
      for(let j=1;j<=rows.length;j++){
        const index=(selected+step*j+rows.length)%rows.length
        if(!rows[index].disabled){select(index);break}
      }
    }
  }
  trigger(page==='palette'?'>':page==='outline'?'@':page==='objects'?'#':page==='line'?':':'')
}
