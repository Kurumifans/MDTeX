import {frame,request,btn,el,tr} from './ui'
import {agentPicker,type Model} from '../lib/agentPicker'
import type {Prefs} from '../lib/preferences'

type Space={id:string;name:string;count:number}
type Mark={id:string;name:string;file:string;chapter?:number;progress:number}
type Preset={id:string;name:string;format:string;custom?:boolean}
type Scope='global'|'workspace'|'document'
type Config={
  name?:string;doc?:string;active:string;root:string;marks:Mark[];spaces:Space[];templates:Preset[];outputs:Preset[]
  conversions:string[];scopes:Record<Scope,Partial<Prefs>>;effective:Prefs
}
type Page='library'|'bookmarks'|'bookmark'|'profiles'|'transfer'|'presets'
const manage=<T=unknown>(action:string,data?:object)=>request<T>({op:'manage',action,data})
const option=(label:string,data:Record<string,string>,value='')=>{
  const s=el('select')
  s.setAttribute('aria-label',label)
  for(const [v,t]of Object.entries(data))s.add(new Option(t,v))
  if(value)s.value=value
  return s
}
const field=(hint:string,value='')=>{
  const input=el('input','grow')
  input.setAttribute('aria-label',hint)
  input.placeholder=hint;input.value=value;input.maxLength=96
  return input
}
const row=(...nodes:Node[])=>{
  const section=el('div','wb-row wb-section wrap')
  section.append(...nodes)
  return section
}
const text=(t:string,detail?:string)=>{
  const result=el('div','grow')
  result.append(el('div','wb-title',t))
  if(detail)result.append(el('div','muted',detail))
  return result
}
export async function library(page:Page){
  const {box,body,header,footer,guard,warn,note,close}=frame(tr('工作区','Workspace'),'wb-library')
  const nav=el('div','wb-row wb-nav wrap')
  header.after(nav)
  const pages=[['library','工作区','Workspace'],['bookmarks','书签','Bookmarks'],['profiles','偏好','Preferences'],['presets','模板与导出','Templates'],['transfer','迁移','Transfer']] as const
  const open=(to:Page)=>{void guard(()=>draw(to))}
  const clear=()=>{footer.replaceChildren();body.replaceChildren();body.scrollTop=0;note.textContent=''}
  let dispose=()=>{}
  box.addEventListener('close',()=>dispose(),{once:true})
  let c:Config
  const update=async(action:string,data:object,next:Page=page)=>{
    await manage(action,data)
    await draw(next)
  }
  const jump=(act:string,data:object)=>guard(async()=>{await manage(act,data);close()})
  const remove=(kind:string,id:string)=>{
    const b=btn(tr('移除','Remove'),()=>{
      if(!b.classList.contains('danger')){
        b.textContent=tr('确认移除','Confirm')
        b.classList.add('danger')
        b.onblur=()=>{b.textContent=tr('移除','Remove');b.classList.remove('danger')}
      }else void guard(()=>update('remove',{kind,id}))
    },'muted')
    b.title=tr('只移除记录，保留磁盘文件','Remove this entry; keep files intact')
    return b
  }
  async function draw(to:Page){
    c=await manage<Config>('list')
    if(!box.open)return
    dispose()
    dispose=()=>{}
    page=to;clear();nav.replaceChildren()
    for(const [id,zh,en]of pages){
      const b=btn(tr(zh,en),()=>open(id))
      b.dataset.page=id
      b.setAttribute('aria-selected',String(id===page||page==='bookmark'&&id==='bookmarks'))
      nav.append(b)
    }
    if(page==='library')spaces()
    if(page==='bookmarks'||page==='bookmark')marks()
    if(page==='transfer')transfer()
    if(page==='presets')presets()
    if(page==='profiles')await profiles()
  }
  function spaces(){
    body.append(row(text(c.name||'当前窗口',c.root||'使用当前文稿所在的文件夹'),
      btn('选择项目目录…',()=>guard(()=>update('root',{})),'link')))
    const name=field('为当前标签组命名')
    const save=()=>guard(()=>update('saveSpace',{name:name.value}))
    name.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)void save()}
    body.append(row(name,btn('另存工作区',save,'primary')))
    if(!c.spaces.length)body.append(el('p','muted','工作区记录打开的文稿、排列顺序和当前标签。文稿内容仍由你单独保存。'))
    for(const space of c.spaces){
      const id=space.id
      const r=row(text(space.name,space.count+' 份文稿'+(id===c.active?' · 当前':'')))
      if(id===c.active)r.append(btn('更新标签组',()=>guard(()=>update('saveSpace',{id}))))
      r.append(btn('合并打开',()=>jump('switch',{id,merge:true})),btn('打开',()=>jump('switch',{id}),'link'),remove('spaces',id))
      body.append(r)
    }
    if(c.active)footer.append(btn('退出工作区并保留标签',()=>guard(()=>update('leave',{}))))
    footer.append(btn('完成',close,'primary'))
  }
  function marks(){
    if(c.doc){
      const title=field('书签名称（可选）')
      const add=()=>guard(()=>update('addMark',{name:title.value},'bookmarks'))
      title.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)void add()}
      body.append(row(title,btn('标记当前位置',add,'primary')))
      if(page==='bookmark')title.focus()
    }
    const filter=field('搜索书签或路径')
    filter.type='search'
    if(c.marks.length>4)body.append(row(filter))
    const list=el('div')
    body.append(list)
    const render=()=>{
      const query=filter.value.trim().toLocaleLowerCase()
      const found=c.marks.filter(m=>(m.file+' '+m.name).toLocaleLowerCase().includes(query))
      list.replaceChildren()
      if(!found.length)list.append(el('p','muted',query?'没有符合条件的书签':'暂无阅读书签'))
      for(const m of found){
        const go=()=>jump('jump',{id:m.id})
        const b=btn(m.name,go,'link wb-name')
        const meta=text('',m.file)
        const note=el('div','muted',(m.chapter===undefined?'':'第 '+(m.chapter+1)+' 节 · ')+m.progress+'%')
        meta.replaceChild(b,meta.firstChild!)
        list.append(row(meta,note,remove('marks',m.id)))
      }
    }
    filter.oninput=render;render()
  }
  async function profiles(){
    const scopes:Record<string,string>={global:'全局'}
    if(c.name)scopes.workspace='工作区 · '+c.name
    if(c.doc)scopes.document='文稿 · '+c.doc
    const scope=option('应用范围',scopes,Object.keys(c.scopes.document).length&&c.doc?'document':c.name?'workspace':'global')
    const details=el('div')
    body.append(row(text('应用范围','文稿设置优先，其次是工作区，最后是全局。'),scope),details)
    const controls=[
      ['face','字体',['原始','宋体','黑体','Latin Modern']],
      ['space','行距',['紧凑','标准','宽松']],
      ['width','正文宽度',['窄','中','宽']]
    ] as const
    let values:Partial<Prefs>={}
    let models:Model[]=[]
    const chip=el('button','agent-chip','CLI 默认')
    chip.disabled=true
    const picker=agentPicker(chip,true,(key,value)=>{
      const assign=details.querySelector<HTMLInputElement>('input[type=checkbox]')
      if(assign)assign.checked=true
      if(key==='model'){
        values.agentModel=value
        values.agentEffort=models.find(m=>m.id===value)?.defaultEffort||''
        values.agentSpeed=''
      }else if(key==='speed')values.agentSpeed=value
      else values.agentEffort=value
      sync()
    })
    dispose=picker.destroy
    function sync(){
      picker.update({models,speed:values.agentSpeed||'',model:values.agentModel||'',effort:values.agentEffort||''})
    }
    const render=(preset?:Partial<Prefs>)=>{
      const target=scope.value as Scope
      values=preset||{...c.scopes.global,...(target==='global'?{}:c.scopes.workspace),...(target==='document'?c.scopes.document:{})}
      picker.close();details.replaceChildren()
      const choose=(face:number,space:number,width:number)=>render({...values,face,space,width})
      details.append(row(text('排版预设'),btn('论文',()=>choose(3,1,1)),btn('长文',()=>choose(1,2,0)),btn('紧凑',()=>choose(2,0,2))))
      for(const [key,label,opts]of controls){
        const s=option(label,Object.fromEntries(opts.map((name,i)=>[String(i),name])),String(values[key]))
        s.onchange=()=>{values[key]=Number(s.value)}
        details.append(row(text(label),s))
      }
      const zoom=field('缩放',String(values.zoom))
      zoom.type='number';zoom.max='240';zoom.min='60';zoom.step='10';zoom.className=''
      zoom.onchange=()=>{values.zoom=Math.max(60,Math.min(240,Math.round(Number(zoom.value)||100)));zoom.value=String(values.zoom)}
      const assign=el('input');assign.type='checkbox'
      assign.checked=target==='global'||!!c.scopes[target]?.agentModel
      const check=el('label','wb-check grow')
      check.append(assign,'同时设置 Codex 默认模型')
      details.append(row(text('缩放 %'),zoom),row(check,chip))
      sync()
      footer.replaceChildren()
      const apply=()=>guard(async()=>{
        const payload:Partial<Prefs>={face:values.face,width:values.width,space:values.space,zoom:values.zoom}
        if(assign.checked)Object.assign(payload,{agentModel:values.agentModel,agentEffort:values.agentEffort,agentSpeed:values.agentSpeed})
        await manage('profile',{scope:target,values:payload,noAgent:!assign.checked})
        close()
      })
      footer.append(btn('外观主题…',()=>{close();void import('../lib/appearance').then(m=>m.showSettings('appearance'))},'link'),
        btn(target==='global'?'恢复默认排版':'恢复继承',()=>guard(()=>update('profile',{scope:target,reset:true}))),
        btn('应用',apply,'primary'))
    }
    scope.onchange=()=>render()
    render()
    models=await window.desk?.agentModels()??[]
    if(!box.open)return
    chip.disabled=!models.length
    sync()
  }
  function presets(){
    body.append(row(text('新建文稿','模板只填入未保存的新文稿，不运行命令。')))
    for(const t of c.templates){
      const r=row(text(t.name,t.format==='tex'?'LaTeX':'Markdown'),btn('新建',()=>jump('template',{id:t.id}),'link'))
      if(t.custom)r.append(remove('templates',t.id))
      body.append(r)
    }
    const add=el('details','wb-section')
    add.append(el('summary','link','添加自定义模板'))
    const name=field('模板名称'),format=option('格式',{markdown:'Markdown',tex:'LaTeX'})
    const source=el('textarea')
    source.rows=6;source.placeholder='模板正文';source.maxLength=32000
    source.setAttribute('aria-label',source.placeholder)
    add.append(row(name,format),source,btn('保存模板',()=>guard(()=>update('addTemplate',{format:format.value,name:name.value,text:source.value})),'link'))
    body.append(add,row(text('导出预设','沿用现有转换和另存流程。')))
    for(const t of c.outputs){
      const go=btn('导出…',()=>jump('convert',{id:t.id}),'link')
      go.disabled=!c.conversions.includes(t.format)
      body.append(row(text(t.name,t.format.toUpperCase()),go,remove('outputs',t.id)))
    }
    if(c.conversions.length){
      const title=field('预设名称')
      const output=option('导出为',Object.fromEntries(c.conversions.map(t=>[t,t.toUpperCase()])))
      body.append(row(title,output,btn('添加预设',()=>guard(()=>update('addOutput',{name:title.value,format:output.value})))))
    }
  }
  function transfer(){
    const flags:Record<string,boolean>={}
    const cols={theme:'主题与配色',layout:'字体、缩放与排版',keys:'自定义快捷键',marks:'当前项目下的书签',templates:'自定义模板正文',outputs:'导出预设'}
    for(const [name,t]of Object.entries(cols)){
      const box=el('input')
      box.type='checkbox';box.checked=flags[name]=['theme','layout'].includes(name)
      box.onchange=()=>{flags[name]=box.checked}
      const l=el('label','wb-check wb-section')
      l.append(box,t)
      body.append(l)
    }
    body.append(el('p','muted','导入将更新勾选的全局偏好，并合并模板和书签。书签由你选定项目目录后按相对路径匹配。不会迁移登录凭据、助手授权或对话。'))
    const run=(action:string)=>guard(async()=>{
      type Report={exported?:boolean;marks?:number;skipped:number;added:number;theme?:boolean;settings:number}
      const report=await manage<Report|undefined>(action,{flags})
      if(!report)return
      const tip=report.exported?'已导出'+(report.marks!=null?' · '+report.marks+' 个书签':''):
        '已导入 · 新增 '+report.added+' 条记录'+(report.theme?' · 已合并主题':'')+(report.settings?' · 已更新偏好':'')
      warn(tip+(report.skipped?' · 跳过 '+report.skipped+' 条重复或不匹配的记录':''))
    })
    footer.append(btn('导入…',()=>run('import')),btn('导出…',()=>run('export'),'primary'))
  }
  await guard(()=>draw(page))
}
