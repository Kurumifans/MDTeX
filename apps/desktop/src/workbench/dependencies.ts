import {frame,request,btn,el,tr} from './ui'

type Tool={name:string;label:string;path:string;source:string;found:boolean;custom:boolean;status?:string;version?:string;hint?:string;online?:{version?:string;label?:string}}
type DependencyReport={
  application:{status:string;ok:boolean;missing:string[];invalid:string[];signature:string;signatureMessage:string;repairable:boolean;repairSource?:string|null;version?:string|null;platform:string;arch:string}
  tools:Tool[]
  network:{state:string;message:string;url?:string;packages?:string[]}
  checkedAt:string
}

const onlineNames=new Set(['pandoc','pandoc-crossref','tectonic','ebook-convert','pi','claude'])
type InstallLocation={path:string;default:boolean}

export async function dependencies(){
  const {body,footer,warn,box}=frame(tr('功能与依赖','Tools & dependencies'))
  let epoch=0
  let configuring=false
  let installing=false
  const selected=new Set<string>()
  const installIds=new Map<string,string>()
  const installButtons=new Map<string,HTMLButtonElement>()
  const progressText=el('div','wb-note')
  progressText.setAttribute('role','status')
  const stopProgress=window.desk?.dependencyProgress?.(event=>{
    if(!box.open)return
    if(event.id)installIds.set(event.name,event.id)
    const percent=event.percent==null?'':` ${event.percent}%`
    const phase=event.phase==='download'?tr('下载中','Downloading'):event.phase==='extract'?tr('解压中','Extracting'):event.phase==='install'?tr('安装中','Installing'):event.phase==='complete'?tr('已完成','Complete'):event.phase==='cancelled'?tr('已取消','Cancelled'):event.phase==='failed'?tr('失败','Failed'):tr('准备中','Preparing')
    progressText.textContent=`${event.name} · ${phase}${percent}${event.message?` · ${event.message}`:''}`
    if(event.done){
      const button=installButtons.get(event.name)
      if(button)button.disabled=false
      if(event.phase==='complete')selected.delete(event.name)
    }
  })
  box.addEventListener('close',()=>stopProgress?.(),{once:true})

  const repair=async(kind:'application'|'tool',source:'builtin'|'choose',name?:string)=>{
    try{
      const value=await request<any>({op:'dependencyRepair',kind,name,source})
      if(value)await load()
    }catch(e){warn(e)}
  }

  async function load(){
    const token=++epoch
    try{
      const report=await request<DependencyReport>({op:'dependencies'})
      if(!box.open||token!==epoch)return
      body.replaceChildren()
      const appSection=el('section','wb-section'),appHeader=el('div','wb-row wrap'),appDetails=el('div','muted grow')
      const appLabel=el('div','wb-title grow',tr('应用完整性','Application integrity'))
      const appState=el('small')
      const appRepair=btn(tr('一键修复','Repair'),()=>repair('application','builtin'),'primary')
      const appChoose=btn(tr('选择修复源','Choose source'),()=>repair('application','choose'),'link')
      const a=report.application
      appState.textContent=a.ok?tr('可用','Ready'):tr('需要修复','Needs repair')
      appState.style.color=a.ok?'var(--ui-accent)':'var(--ui-danger,var(--ui-muted))'
      appDetails.textContent=[a.version&&('v'+a.version),a.platform+'/'+a.arch,a.signatureMessage,a.missing.length&&tr(`缺少 ${a.missing.length} 个文件`,`Missing ${a.missing.length} files`),a.invalid.length&&tr(`有 ${a.invalid.length} 个文件校验失败`,`Invalid ${a.invalid.length} files`)].filter(Boolean).join(' · ')
      appRepair.hidden=a.ok||!a.repairable
      appHeader.append(appLabel,appState,appRepair,appChoose)
      appSection.append(appHeader,appDetails)
      body.append(appSection)
      const net=el('div','wb-note')
      net.textContent=tr('在线依赖源：'+report.network.message,'Online dependency source: '+report.network.message)
      body.append(net)
      for(const t of report.tools){
        const row=el('div','wb-section'),header=el('div','wb-row wrap'),details=el('div','muted grow')
        const label=el('div','wb-title grow',t.label)
        const state=el('small')
        const choose=btn(tr('指定路径','Choose'),()=>test('choose'),'link')
        const clear=btn(tr('自动查找','Reset'),()=>test('reset'))
        const inspect=btn(tr('检测','Test'),()=>test('test'))
        const repairButton=btn(tr('从安装包修复','Repair from bundle'),()=>repair('tool','builtin',t.name),'link')
        const onlineCheck=document.createElement('input')
        onlineCheck.type='checkbox'; onlineCheck.className='wb-dependency-check'; onlineCheck.title=tr('选择在线安装','Select for online installation')
        onlineCheck.hidden=!t.online
        onlineCheck.checked=selected.has(t.name)
        onlineCheck.onchange=()=>onlineCheck.checked?selected.add(t.name):selected.delete(t.name)
        const onlineButton=btn(tr('在线安装','Install online'),()=>void installOne(t.name),'link')
        onlineButton.hidden=!t.online
        installButtons.set(t.name,onlineButton)
        let current=t
        const draw=(value:Tool)=>{
          state.textContent=value.status||(value.found?tr('待检测','Pending'):tr('未找到','Not found'))
          state.style.color=value.status==='可用'?'var(--ui-accent)':''
          const runtimeHint=['pi','claude'].includes(value.name)?tr('需要 Node.js/npm','Requires Node.js/npm'):''
          details.textContent=[value.source,value.version,value.path,value.hint,runtimeHint,value.online?.version&&tr(`可在线安装 ${value.online.version}`,`Online ${value.online.version}`)].filter(Boolean).join(' · ')
          details.style.userSelect='text'
          clear.hidden=!value.custom
          repairButton.hidden=value.found||!onlineNames.has(value.name)
          onlineCheck.hidden=!value.online
          onlineButton.hidden=!value.online
        }
        const test=async(mode:'choose'|'reset'|'test')=>{
          if(choose.disabled||!box.open||epoch!==token)return
          state.textContent=tr('检测中…','Testing…')
          choose.disabled=clear.disabled=inspect.disabled=true
          try{
            const value=await request<Tool|null>({op:'tool',name:t.name,mode})
            if(value)current=value
          }catch(e){warn(e)}
          finally{draw(current);choose.disabled=clear.disabled=inspect.disabled=false}
        }
        const installOne=async(name:string,location?:InstallLocation)=>{
          if(installing||!box.open)return
          const target=location??await request<InstallLocation|null>({op:'dependencyInstallLocation'})
          if(!target?.path)return
          installing=true; onlineButton.disabled=true; cancelButton.hidden=false
          progressText.textContent=tr(`准备安装到 ${target.path}` ,`Preparing installation in ${target.path}`)
          try{await request({op:'dependencyInstall',name,installRoot:target.path});await load()}
          catch(e){warn(e)}
          finally{installing=false;onlineButton.disabled=false;cancelButton.hidden=true}
        }
        draw(t)
        header.append(label,state,inspect,clear,choose,repairButton,onlineCheck,onlineButton)
        row.append(header,details)
        body.append(row)
      }
      body.append(progressText)
    }catch(e){warn(e)}
  }

  async function setupEnvironment(){
    if(configuring||!box.open)return
    configuring=true; setupButton.disabled=true; setupButton.textContent=tr('配置中…','Setting up…')
    try{
      const report=await request<DependencyReport>({op:'dependencies'})
      if(!report.application.ok&&report.application.repairable)await request({op:'dependencyRepair',kind:'application',source:'builtin'})
      for(const tool of report.tools.filter(value=>!value.found&&onlineNames.has(value.name))){
        try{await request({op:'dependencyRepair',kind:'tool',name:tool.name,source:'builtin'})}catch(e){warn(e)}
      }
      await load()
    }catch(e){warn(e)}
    finally{configuring=false;setupButton.disabled=false;setupButton.textContent=tr('配置缺失内置依赖','Repair bundled dependencies')}
  }

  async function installSelected(){
    if(installing||!selected.size||!box.open)return
    const location=await request<InstallLocation|null>({op:'dependencyInstallLocation'})
    if(!location?.path)return
    const names=[...selected]
    for(const name of names){
      const button=installButtons.get(name)
      installing=true; button?.setAttribute('aria-busy','true'); if(button)button.disabled=true; cancelButton.hidden=false
      progressText.textContent=tr(`准备安装到 ${location.path}` ,`Preparing installation in ${location.path}`)
      try{await request({op:'dependencyInstall',name,installRoot:location.path})}catch(e){warn(e);break}
      finally{button?.removeAttribute('aria-busy');if(button)button.disabled=false}
    }
    installing=false;cancelButton.hidden=true;await load()
  }

  async function cancelInstall(){
    const ids=[...installIds.values()]
    for(const installId of ids)await request({op:'dependencyInstallCancel',installId}).catch(()=>{})
  }

  const setupButton=btn(tr('配置缺失内置依赖','Repair bundled dependencies'),()=>void setupEnvironment(),'primary')
  const installButton=btn(tr('安装选中依赖','Install selected'),()=>void installSelected(),'primary')
  const cancelButton=btn(tr('取消安装','Cancel installation'),()=>void cancelInstall(),'link'); cancelButton.hidden=true
  footer.append(btn(tr('Agent 与 API…','Agents & API…'),()=>{box.close();void import('./providers').then(m=>m.providers())}),installButton,cancelButton,setupButton,btn(tr('重新检测','Check again'),load,'primary'))
  await load()
}
