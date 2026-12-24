import {frame,request,btn,el,tr} from './ui'

type Tool={name:string;label:string;path:string;source:string;found:boolean;custom:boolean;status?:string;version?:string;hint?:string;online?:{version?:string;label?:string}}
type DependencyReport={tools:Tool[];application:unknown;network:unknown}
type InstallLocation={path:string;default:boolean}

const descriptions:Record<string,[string,string]>={
  pandoc:['文档转换，将 Markdown、LaTeX、HTML、DOCX 等格式互相转换','Document conversion between Markdown, LaTeX, HTML and DOCX'],
  'pandoc-crossref':['交叉引用扩展，自动处理图、表、公式和章节编号','Cross-reference extension for figures, tables, equations and sections'],
  tectonic:['LaTeX 编译器，将 TeX 文稿编译为 PDF','LaTeX compiler for producing PDF documents'],
  'ebook-convert':['电子书转换器，在 EPUB、MOBI、PDF 等格式之间转换','E-book conversion between EPUB, MOBI and PDF'],
  codex:['Codex CLI 智能助手，用于项目内的对话和受控编辑','Codex CLI assistant for project conversations and controlled edits'],
  agy:['Antigravity CLI 智能助手，用于连接外部 Agent 工作流','Antigravity CLI assistant for external agent workflows'],
  pi:['Pi CLI API 助手，通过 npm 包连接 Pi 编程 Agent','Pi CLI API assistant installed from the npm package'],
  claude:['Claude Code API 助手，通过 npm 包连接 Claude Code','Claude Code API assistant installed from the npm package'],
  pdflatex:['pdfLaTeX 编译器，用于传统 LaTeX 文稿编译','pdfLaTeX compiler for traditional LaTeX documents'],
  xelatex:['XeLaTeX 编译器，适合中文和系统字体排版','XeLaTeX compiler for CJK and system-font typesetting'],
  lualatex:['LuaLaTeX 编译器，支持 Lua 扩展和现代字体','LuaLaTeX compiler with Lua extensions and modern fonts'],
}
const role=(name:string)=>descriptions[name]||['文稿处理工具','Document processing tool']
const onlineNames=new Set(['pandoc','pandoc-crossref','tectonic','ebook-convert','pi','claude'])

export async function dependencies(){
  const {body,footer,warn,box}=frame(tr('功能与依赖','Tools & dependencies'))
  let epoch=0,configuring=false,installing=false
  const selected=new Set<string>(),installIds=new Map<string,string>(),installButtons=new Map<string,HTMLButtonElement>()
  const progressText=el('div','wb-note');progressText.setAttribute('role','status')
  const stopProgress=window.desk?.dependencyProgress?.(event=>{
    if(!box.open)return
    if(event.id)installIds.set(event.name,event.id)
    const percent=event.percent==null?'':` ${event.percent}%`
    const phase=event.phase==='download'?tr('下载中','Downloading'):event.phase==='extract'?tr('解压中','Extracting'):event.phase==='install'?tr('安装中','Installing'):event.phase==='complete'?tr('已完成','Complete'):event.phase==='cancelled'?tr('已取消','Cancelled'):event.phase==='failed'?tr('失败','Failed'):tr('准备中','Preparing')
    progressText.textContent=`${event.name} · ${phase}${percent}${event.message?` · ${event.message}`:''}`
    if(event.done){installButtons.get(event.name)?.removeAttribute('aria-busy');if(event.phase==='complete')selected.delete(event.name)}
  })
  box.addEventListener('close',()=>stopProgress?.(),{once:true})
  const repair=async(name?:string)=>{try{await request({op:'dependencyRepair',kind:name?'tool':'application',name,source:'builtin'});await load()}catch(e){warn(e)}}
  const choosePath=async(name:string)=>{try{const value=await request<Tool|null>({op:'tool',name,mode:'choose'});if(value)await load();return value}catch(e){warn(e);return null}}
  const installOne=async(name:string,location?:InstallLocation)=>{
    if(installing||!box.open)return
    const target=location??await request<InstallLocation|null>({op:'dependencyInstallLocation'})
    if(!target?.path)return
    installing=true;const button=installButtons.get(name);button?.setAttribute('aria-busy','true')
    progressText.textContent=tr(`准备安装到 ${target.path}`,`Preparing installation in ${target.path}`)
    try{await request({op:'dependencyInstall',name,installRoot:target.path});await load()}catch(e){warn(e)}finally{installing=false;button?.removeAttribute('aria-busy')}
  }
  const uninstall=async(name:string)=>{if(installing||!box.open)return;try{await request({op:'dependencyUninstall',name});await load()}catch(e){warn(e)}}
  async function load(){
    const token=++epoch
    try{
      const report=await request<DependencyReport>({op:'dependencies'})
      if(!box.open||token!==epoch)return
      body.replaceChildren()
      for(const t of report.tools){
        const row=el('section','wb-section'),header=el('div','wb-row wrap'),details=el('div','muted grow'),label=el('div','wb-title grow',t.label),state=el('small')
        const open=btn(tr('打开目录','Open folder'),()=>void request({op:'dependencyOpenFolder',name:t.name}),'link')
        const uninstallButton=btn(t.source==='指定路径'?tr('移除关联','Remove link'):tr('卸载','Uninstall'),()=>void uninstall(t.name),'link')
        const check=document.createElement('input');check.type='checkbox';check.className='wb-dependency-check';check.title=tr('选择在线安装','Select for online installation');check.checked=selected.has(t.name);check.onchange=()=>check.checked?selected.add(t.name):selected.delete(t.name)
        const choose=btn(tr('指定路径','Choose path'),()=>void choosePath(t.name),'link')
        const online=btn(tr('在线安装','Install online'),()=>void installOne(t.name),'link');installButtons.set(t.name,online)
        const repairButton=btn(tr('从安装包修复','Repair from bundle'),()=>void repair(t.name),'link')
        const draw=(value:Tool)=>{
          const [zh,en]=role(value.name),found=value.found&&value.status!=='未找到'
          state.textContent=found?tr('已安装','Installed'):tr('未找到','Not found');state.style.color=found?'var(--ui-accent)':'var(--ui-danger,var(--ui-muted))'
          const runtime=value.name==='pi'||value.name==='claude'?tr('需要 Node.js/npm','Requires Node.js/npm'):''
          const extra=found?[value.source,value.version].filter(Boolean).join(' · '):[value.online?.version&&tr(`可在线安装 ${value.online.version}`,`Online ${value.online.version}`),runtime].filter(Boolean).join(' · ')
          details.textContent=`${tr(zh,en)}${extra?` · ${extra}`:''}`;details.title=value.path||''
          open.hidden=!found;uninstallButton.hidden=!found;uninstallButton.disabled=value.source==='随应用提供';uninstallButton.title=value.source==='随应用提供'?tr('随应用提供的内置组件不能单独卸载','Bundled components cannot be uninstalled separately'):''
          check.hidden=found||!value.online;choose.hidden=found;online.hidden=found||!value.online;repairButton.hidden=found||!onlineNames.has(value.name)
        }
        draw(t);header.append(label,state,open,uninstallButton,check,choose,online,repairButton);row.append(header,details);body.append(row)
      }
      body.append(progressText)
    }catch(e){warn(e)}
  }
  async function setupEnvironment(){
    if(configuring||!box.open)return
    configuring=true;setupButton.disabled=true;setupButton.textContent=tr('修复中…','Repairing…')
    try{await repair()}catch(e){warn(e)}finally{configuring=false;setupButton.disabled=false;setupButton.textContent=tr('修复内置依赖','Repair bundled dependencies')}
  }
  async function installSelected(){
    if(installing||!selected.size||!box.open)return
    const location=await request<InstallLocation|null>({op:'dependencyInstallLocation'});if(!location?.path)return
    for(const name of [...selected]){await installOne(name,location);if(!box.open)break}
    selected.clear();await load()
  }
  async function cancelInstall(){for(const installId of [...installIds.values()])await request({op:'dependencyInstallCancel',installId}).catch(()=>{})}
  const setupButton=btn(tr('修复内置依赖','Repair bundled dependencies'),()=>void setupEnvironment(),'primary')
  const installButton=btn(tr('安装选中依赖','Install selected'),()=>void installSelected(),'primary')
  const cancelButton=btn(tr('取消安装','Cancel installation'),()=>void cancelInstall(),'link');cancelButton.hidden=true
  footer.append(btn(tr('Agent 与 API…','Agents & API…'),()=>{box.close();void import('./providers').then(m=>m.providers())}),installButton,cancelButton,setupButton)
  await load()
}
