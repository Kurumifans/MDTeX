import {frame,request,btn,el,tr} from './ui'

type Tool={name:string;label:string;path:string;source:string;found:boolean;custom:boolean;status?:string;version?:string;hint?:string}
type DependencyReport={
  application:{status:string;ok:boolean;missing:string[];invalid:string[];signature:string;signatureMessage:string;repairable:boolean;repairSource?:string|null;version?:string|null;platform:string;arch:string}
  tools:Tool[]
  network:{state:string;message:string;url?:string}
  checkedAt:string
}
export async function dependencies(){
  const {body,footer,warn,box}=frame(tr('功能与依赖','Tools & dependencies'))
  let epoch=0
  let configuring=false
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
      const drawApp=()=>{
        const a=report.application
        appState.textContent=a.ok?tr('可用','Ready'):tr('需要修复','Needs repair')
        appState.style.color=a.ok?'var(--ui-accent)':'var(--ui-danger,var(--ui-muted))'
        appDetails.textContent=[a.version&&('v'+a.version),a.platform+'/'+a.arch,a.signatureMessage,a.missing.length&&tr(`缺少 ${a.missing.length} 个文件`,`Missing ${a.missing.length} files`),a.invalid.length&&tr(`有 ${a.invalid.length} 个文件校验失败`,`Invalid ${a.invalid.length} files`)].filter(Boolean).join(' · ')
        appRepair.hidden=a.ok||!a.repairable
      }
      const repair=async(kind:'application'|'tool',source:'builtin'|'choose',name?:string)=>{
        if(!box.open||epoch!==token)return
        try{
          const value=await request<any>({op:'dependencyRepair',kind,name,source})
          if(value){
            await load()
            return
          }
        }catch(e){warn(e)}
      }
      drawApp()
      appHeader.append(appLabel,appState,appRepair,appChoose)
      appSection.append(appHeader,appDetails)
      body.append(appSection)
      const net=el('div','wb-note')
      net.textContent=tr('修复源：'+report.network.message,'Repair source: '+report.network.message)
      body.append(net)
      const queue:(()=>Promise<void>)[]=[]
      for(const t of report.tools){
        const row=el('div','wb-section'),header=el('div','wb-row wrap'),details=el('div','muted grow')
        const label=el('div','wb-title grow',t.label)
        const state=el('small')
        const choose=btn(tr('指定路径','Choose'),()=>test('choose'),'link')
        const clear=btn(tr('自动查找','Reset'),()=>test('reset'))
        const inspect=btn(tr('检测','Test'),()=>test('test'))
        const repairButton=btn(tr('从安装包修复','Repair from bundle'),()=>repair('tool','choose',t.name),'link')
        const draw=(value:Tool)=>{
          state.textContent=value.status||(value.found?'待检测':'未找到')
          state.style.color=value.status==='可用'?'var(--ui-accent)':''
          details.textContent=[value.source,value.version,value.path,value.hint].filter(Boolean).join(' · ')
          details.style.userSelect='text'
          clear.hidden=!value.custom
          repairButton.hidden=value.found||!['pandoc','pandoc-crossref','tectonic','ebook-convert'].includes(value.name)
        }
        let current=t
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
        draw(t)
        header.append(label,state,inspect,clear,choose,repairButton)
        row.append(header,details)
        body.append(row)
        queue.push(()=>test('test'))
      }
      async function consume(){
        while(queue.length&&box.open&&epoch===token)await queue.shift()!()
      }
      await Promise.all([consume(),consume()])
    }catch(e){warn(e)}
  }
  async function setupEnvironment(){
    if(configuring||!box.open)return
    configuring=true
    setupButton.disabled=true
    setupButton.textContent=tr('配置中…','Setting up…')
    try{
      const report=await request<DependencyReport>({op:'dependencies'})
      if(!report.application.ok&&report.application.repairable)
        await request({op:'dependencyRepair',kind:'application',source:'builtin'})
      const bundled=new Set(['pandoc','pandoc-crossref','tectonic','ebook-convert'])
      for(const tool of report.tools.filter(value=>!value.found&&bundled.has(value.name))){
        try{await request({op:'dependencyRepair',kind:'tool',name:tool.name,source:'builtin'})}
        catch(e){warn(e)}
      }
      await load()
    }catch(e){warn(e)}
    finally{
      configuring=false
      setupButton.disabled=false
      setupButton.textContent=tr('一键配置环境','Set up environment')
    }
  }
  const setupButton=btn(tr('一键配置环境','Set up environment'),()=>void setupEnvironment(),'primary')
  footer.append(btn(tr('Agent 与 API…','Agents & API…'),()=>{box.close();void import('./providers').then(m=>m.providers())}),
    setupButton,
    btn(tr('重新检测','Check again'),load,'primary'))
  await load()
}
