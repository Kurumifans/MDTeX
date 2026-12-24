'use strict'
// Named workspaces are local. The portable format is constructed field by
// field, never by serializing a local workspace, preferences or session object.
const path=require('node:path')
const fs=require('node:fs')
const {randomUUID}=require('node:crypto')
const {relativeInside,allowed,identity}=require('./fileIdentity.cjs')
const {preferences,location,valid,key}=require('./session.cjs')
const {shortcuts}=require('./shortcuts.cjs')
const limits={marks:1000,spaces:48,templates:32,outputs:32,files:160}
const builtins=[
  {id:'note',format:'markdown',name:'研究笔记',text:'# 研究笔记\n\n## 问题\n\n\n## 方法与结果\n\n\n## 待核对\n\n- [ ] \n\n## 参考文献\n\n'},
  {id:'paper',format:'tex',name:'LaTeX 论文',text:'\\documentclass{article}\n\\usepackage{amsmath,graphicx}\n\\title{Title}\n\\author{}\n\\begin{document}\n\\maketitle\n\\begin{abstract}\n\n\\end{abstract}\n\\section{Introduction}\n\n\\section{Results}\n\n\\end{document}\n'},
  {id:'review',format:'markdown',name:'审稿回复',text:'# Response to reviewers\n\n## Reviewer 1\n\n> Comment 1\n\n**Response**\n\n\n**Changes in the manuscript**\n\n'}
]
const label=t=>typeof t==='string'?t.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,96):''
const identifier=t=>typeof t==='string'&&/^[\w-]{1,100}$/.test(t)
const layoutKeys=['zoom','face','space','width']
const agentKeys=['agentModel','agentEffort','agentSpeed']
function overrides(input,agent=false){
  const p=preferences(input)
  const out={}
  for(const k of layoutKeys)if(Object.hasOwn(input||{},k))out[k]=p.layout[k]
  if(agent)for(const k of agentKeys)if(Object.hasOwn(input||{},k))out[k]=p[k]
  return out
}
function validRoot(p){
  return typeof p==='string'&&path.isAbsolute(p)&&p!==path.parse(p).root&&!p.includes('\0')
}
function portableName(root,file){
  if(!validRoot(root)||!valid(file)||!allowed(root,file))return
  const name=path.relative(root,file).split(path.sep).join('/')
  return safeName(name)?name:undefined
}
function safeName(name){
  return typeof name==='string'&&name.length<=4096&&name.split('/').every(s=>
    !!s&&!/[\\:*?<>|"\u0000-\u001f]/.test(s)&&!/[. ]$/.test(s)&&!/^(?:aux|con|prn|nul|com\d|lpt\d)(?:\.|$)/i.test(s))
}
function mapped(root,name){
  if(!safeName(name)||!validRoot(root))return
  const file=path.resolve(root,...name.split('/'))
  return valid(file)&&allowed(root,file)?file:undefined
}
function theme(data){
  const custom={}
  if(data?.schema!==1)return {schema:1,id:'auto',custom}
  for(const [id,p]of Object.entries(data.custom||{}).slice(0,80)){
    if(!/^custom-[a-z0-9-]{1,90}$/.test(id)||!label(p?.name))continue
    const colors={name:label(p.name)}
    for(const k of ['bg','fg','chrome','accent','keyword','comment','str','num','selection','cursor','line','panel','border'])
      if(typeof p[k]==='string'&&/^#[a-f\d]{6}(?:[a-f\d]{2})?$/i.test(p[k]))colors[k]=p[k]
    if(colors.bg&&colors.fg)custom[id]=colors
  }
  const result={schema:1,id:'auto',custom}
  for(const k of ['id','darkId','lightId'])if(typeof data[k]==='string'&&(/^(auto|snow|slate|ivory|warm|graphite|lightplus|darkplus|monokai|sun|sea|blue)$/.test(data[k])||Object.hasOwn(custom,data[k])))result[k]=data[k]
  return result
}
function mergeTheme(old,data){
  const result=theme(data)
  const custom={...old.custom}
  for(const [id,p]of Object.entries(result.custom)){
    let target=id
    if(custom[id]&&JSON.stringify(custom[id])!==JSON.stringify(p))target='custom-'+randomUUID()
    for(const k of ['id','darkId','lightId'])if(result[k]===id)result[k]=target
    custom[target]=p
  }
  return {...result,custom}
}
function template(v){
  if(!label(v?.name)||!['markdown','tex'].includes(v.format)||typeof v.text!=='string'||!v.text.trim()||v.text.length>32000||v.text.includes('\0'))throw Error('需要模板名称、文稿格式和 1 至 32000 字的正文')
  return {name:label(v.name),format:v.format,text:v.text}
}
function preset(v){
  if(!label(v?.name)||!['md','txt','docx','epub','azw3','pdf'].includes(v.format))throw Error('请选择导出格式并填写名称')
  return {name:label(v.name),format:v.format}
}
function pos(v){
  const p=location(v)
  if(!p)return
  const {anchor,cursor,top,range,chapter,splitRatio}=p
  // Do not transfer write-lock state across machines.
  return {top,range,chapter,anchor,cursor,splitRatio}
}
function atom(file,text){
  const tmp=file+'.'+randomUUID()+'.tmp'
  try{
    fs.writeFileSync(tmp,text,{flag:'wx',mode:0o600})
    fs.renameSync(tmp,file)
  }finally{try{fs.unlinkSync(tmp)}catch{}}
}
function readJson(file,max=4*1024*1024){
  if(fs.statSync(file).size>max)throw Error('配置文件过大')
  return JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''))
}
function createLibrary(dir){
  const file=path.join(dir,'workspaces-v1.json')
  const appearance=path.join(dir,'appearance-v1.json')
  let data={schema:1,marks:[],spaces:[],templates:[],outputs:[],docs:{},active:'',root:''},damaged=false
  try{
    const v=readJson(file,12*1024*1024)
    if(v?.schema!==1||!v.docs||Object.keys(limits).slice(0,4).some(k=>!Array.isArray(v[k])))throw Error()
    data=v
  }catch(e){if(e.code!=='ENOENT')damaged=true}
  const active=()=>data.spaces.find(s=>s.id===data.active)
  const root=()=>active()?.root||data.root
  function write(next){
    if(damaged)throw Error('无法读取工作区记录，已保留原文件')
    const txt=JSON.stringify(next)
    if(Buffer.byteLength(txt)>10*1024*1024)throw Error('工作区记录已达上限，请删除不再使用的项目')
    atom(file,txt)
    data=next
  }
  function scoped(file){
    return {workspace:active()?.preferences||{},document:file?data.docs[key(file)]||{}:{}}
  }
  function settings(file,global){
    const scope=scoped(file)
    return {...global,...scope.workspace,...scope.document}
  }
  function availableRoot(file){
    const dir=root()
    return validRoot(dir)&&file&&relativeInside(dir,file)?dir:undefined
  }
  function profile(scope,doc,patch,reset=false,noAgent=false){
    const changes=overrides(patch,!noAgent)
    const merge=old=>({...overrides(old,!noAgent),...changes})
    if(scope==='document'&&doc){
      const docs={...data.docs},id=key(doc)
      if(reset)delete docs[id]
      else docs[id]=merge(docs[id])
      write({...data,docs})
    }else if(scope==='workspace'&&active()){
      const current=active()
      const preferences=reset?{}:merge(current.preferences)
      write({...data,spaces:data.spaces.map(t=>t===current?{...t,preferences}:t)})
    }else throw Error('请先保存文稿或创建工作区')
  }
  function patch(doc,patch){
    const scopes=scoped(doc),global={...patch}
    for(const scope of ['document','workspace']){
      const v={}
      for(const k of [...layoutKeys,...agentKeys]){
        if(Object.hasOwn(global,k)&&Object.hasOwn(scopes[scope],k)){
          v[k]=global[k];delete global[k]
        }
      }
      if(Object.keys(v).length)profile(scope,doc,v)
    }
    return global
  }
  const marked=id=>data.marks.find(m=>m.id===id)
  function snapshot(items,activeKey,title){
    const files=items.filter(t=>valid(t.file)).map(t=>t.file)
    if(!files.length||files.length!==items.length||files.length>limits.files)throw Error('工作区支持 1 至 160 份有路径的文稿，请先保存未命名文稿。')
    const current=items.find(t=>t.key===activeKey)
    return {name:label(title),files,selected:current?.file||files[0]}
  }
  function putSpace(items,activeKey,title,id){
    const saved=data.spaces.find(s=>s.id===id)
    if(id&&!saved)throw Error('未找到工作区')
    if(!saved&&data.spaces.length>=limits.spaces)throw Error('工作区数量已达上限')
    const snap=snapshot(items,activeKey,title||saved?.name)
    if(!snap.name||data.spaces.some(s=>s!==saved&&s.name===snap.name))throw Error('请填写不重复的工作区名称')
    const next={id:randomUUID(),preferences:{},root:root(),...saved,...snap}
    write({...data,active:next.id,spaces:[next,...data.spaces.filter(s=>s!==saved)]})
    return next
  }
  function mark(item,name){
    const position=location(item?.position)
    if(!valid(item?.file)||!position)throw Error('请先打开已保存的文稿并等待读取完成')
    if(data.marks.length>=limits.marks)throw Error('书签数量已达上限')
    const next={id:randomUUID(),name:label(name)||path.basename(item.file),file:item.file,position}
    write({...data,marks:[next,...data.marks]})
    return next
  }
  function remove(kind,id){
    if(!['marks','templates','outputs','spaces'].includes(kind)||!identifier(id))throw Error('无效的记录')
    write({...data,[kind]:data[kind].filter(t=>t.id!==id),active:kind==='spaces'&&id===data.active?'':data.active})
  }
  function savePreset(kind,v){
    const record=kind==='templates'?template(v):kind==='outputs'?preset(v):undefined
    if(!record||data[kind].length>=limits[kind])throw Error('请先移除不使用的模板或导出预设')
    write({...data,[kind]:[...data[kind],{...record,id:randomUUID()}]})
  }
  function setRoot(dir){
    if(!validRoot(dir)||!fs.statSync(dir).isDirectory())throw Error('请选择具体的项目文件夹')
    const current=active()
    write(current?{...data,spaces:data.spaces.map(s=>s===current?{...s,root:dir}:s)}:{...data,root:dir})
  }
  function readTheme(){
    try{return readJson(appearance,262144)}
    catch(e){if(e.code==='ENOENT')return theme();throw e}
  }
  function portable(flags,prefs,dir){
    const result={format:'mdtex.preferences',version:1}
    if(flags.theme)result.theme=theme(readTheme())
    if(flags.layout)result.layout=overrides(prefs)
    if(flags.keys)result.keys=shortcuts(prefs.keys)
    if(flags.templates)result.templates=data.templates.map(template)
    if(flags.outputs)result.outputs=data.outputs.map(preset)
    if(flags.marks){
      if(!validRoot(dir))throw Error('请选择书签的项目根目录')
      result.marks=[]
      for(const m of data.marks){
        const name=portableName(dir,m.file)
        if(name)result.marks.push({name:label(m.name),path:name,position:pos(m.position)})
      }
    }
    return result
  }
  function importData(source,flags,dir,saveGlobal){
    if(source?.format!=='mdtex.preferences'||source.version!==1)throw Error('请选择 MDTeX 导出的设置文件')
    let next={...data},added=0,skipped=0,newTheme
    const patch={}
    if(flags.theme&&source.theme?.schema===1){
      newTheme=JSON.stringify(mergeTheme(readTheme(),source.theme))
      if(Buffer.byteLength(newTheme)>262144)throw Error('导入后的主题文件过大')
    }
    if(flags.layout&&source.layout)Object.assign(patch,overrides(source.layout))
    if(flags.keys&&source.keys)patch.keys=shortcuts(source.keys)
    for(const kind of ['templates','outputs','marks']){
      if(!flags[kind]||!Array.isArray(source[kind]))continue
      const list=data[kind].slice()
      const fingerprint=t=>kind==='marks'?[identity(t.file),t.name,t.position?.anchor?.from,t.position?.top,t.position?.chapter].join('|'):JSON.stringify(kind==='templates'?template(t):preset(t))
      const seen=new Set(list.map(fingerprint))
      for(const row of source[kind]){
        if(list.length>=limits[kind]){skipped++;continue}
        let item
        if(kind==='marks'){
          const file=mapped(dir,row?.path),position=pos(row?.position)
          if(!file||!position){skipped++;continue}
          item={file,position,name:label(row.name)||path.basename(file)}
        }else item=kind==='templates'?template(row):preset(row)
        if(seen.has(fingerprint(item))){skipped++;continue}
        seen.add(fingerprint(item))
        list.push({...item,id:randomUUID()});added++
      }
      next[kind]=list
    }
    // Validate everything first. Revert the two auxiliary files if saving the
    // session fails. The caller uses the existing atomic session writer last.
    const old=data,previous=newTheme&&JSON.stringify(readTheme())
    const changed=['marks','outputs','templates'].some(k=>next[k]!==old[k])
    let wroteTheme=false
    try{
      if(changed)write(next)
      if(newTheme){atom(appearance,newTheme);wroteTheme=true}
      if(Object.keys(patch).length)saveGlobal(patch)
    }catch(e){
      if(wroteTheme)atom(appearance,previous)
      if(data!==old)write(old)
      throw e
    }
    return {added,skipped,theme:!!newTheme,settings:Object.keys(patch).length}
  }
  function view(file,global){
    const local=scoped(file)
    const space=active()
    return {name:space?.name,active:data.active,root:root()||'',doc:file&&path.basename(file),scopes:{global,...local},effective:settings(file,global),
      marks:data.marks.map(m=>({id:m.id,name:m.name,file:m.file,chapter:m.position.chapter,progress:m.position.range?Math.round(100*m.position.top/m.position.range):0})),
      spaces:data.spaces.map(s=>({id:s.id,name:s.name,count:s.files.length})),
      templates:[...builtins,...data.templates].map(({id,name,format})=>({id,name,format,custom:!builtins.some(b=>b.id===id)})),
      outputs:data.outputs}
  }
  return {view,active,root,availableRoot,settings,profile,patch,putSpace,mark,marked,remove,setRoot,savePreset,portable,importData,
    space:id=>data.spaces.find(t=>t.id===id),activate:id=>write({...data,active:id}),
    template:id=>[...builtins,...data.templates].find(t=>t.id===id),output:id=>data.outputs.find(t=>t.id===id)}
}
module.exports={createLibrary,mapped,portableName,atom,readJson,theme,validRoot,overrides}
