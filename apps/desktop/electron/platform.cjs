'use strict'
// Desktop and the conversion worker share the same path rules. No probes or
// user-controlled search paths are evaluated while loading a document.
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const execute=promisify(execFile)
const windows=process.platform==='win32'
const mac=process.platform==='darwin'
const workspaceRoot = path.basename(path.resolve(__dirname,'..'))==='desktop'
  ? path.resolve(__dirname,'../../..') : path.resolve(__dirname,'..')
const tools = path.join(workspaceRoot,'tools')
const programs={
  codex:'Codex CLI · 智能助手',
  agy:'Antigravity CLI · 智能助手',
  pi:'Pi CLI · API',
  claude:'Claude Code · API',
  pandoc:'Pandoc · 文档转换',
  'pandoc-crossref':'Pandoc crossref · 交叉引用',
  tectonic:'Tectonic · PDF 导出',
  pdflatex:'pdfLaTeX · 编译校对',
  xelatex:'XeLaTeX · 编译校对',
  synctex:'SyncTeX · 源码定位',
  lualatex:'LuaLaTeX · 编译校对',
  'ebook-convert':'Calibre · 电子书转换',
  bsdtar:'libarchive · 漫画归档',
  rar:'RAR · 漫画重命名'
}
const executable=(name,platform=process.platform)=>name+(platform==='win32'?'.exe':'')
function pathsFor(home,env,platform=process.platform){
  const shared=env.CODEX_HOME||path.join(home,'.codex')
  const standalone=path.join(shared,'packages','standalone','current')
  const paths=(env.PATH||env.Path||'').split(path.delimiter)
  const dirs=platform==='win32'
   ? [env.CODEX_INSTALL_DIR,path.join(home,'.local','bin'),path.join(env.LOCALAPPDATA||home,'agy','bin'),path.join(env.LOCALAPPDATA||home,'Programs','OpenAI','Codex','bin'),...paths,path.join(env.APPDATA||home,'npm'),path.join(env.ProgramFiles||'C:\\Program Files','nodejs'),
      path.join(env.ProgramFiles||'C:\\Program Files','Calibre2'),path.join(env.ProgramFiles||'C:\\Program Files','WinRAR')]
   : [env.CODEX_INSTALL_DIR,path.join(home,'.local','bin'),path.join(standalone,'bin'),standalone,
     path.join(shared,'bin'),'/opt/homebrew/bin','/usr/local/bin',path.join(home,'.npm-global','bin'),
     path.join(home,'.volta','bin'),...paths,
     ...(platform==='darwin'?['/Library/TeX/texbin','/Applications/calibre.app/Contents/MacOS',
      path.join(home,'Applications/calibre.app/Contents/MacOS')]:['/opt/calibre','/snap/bin']),
     '/usr/bin','/bin','/usr/sbin','/sbin']
  return [...new Set(dirs.filter(p=>p&&path.isAbsolute(p)&&!p.includes(path.delimiter)))]
}
let file,overrides,managedDir,legacyManagedDir
function configure(dir,options={}){
  file=path.join(dir,'tool-paths.json')
  managedDir=options.managedRoot||path.join(dir,'managed-tools')
  legacyManagedDir=path.join(dir,'managed-tools')
  if(path.resolve(legacyManagedDir)===path.resolve(managedDir))legacyManagedDir=''
  overrides=undefined
  if(!windows)process.env.PATH=pathsFor(os.homedir(),process.env).join(path.delimiter)
}
function managedForRoot(name,root){
  if(!root)return []
  const exe=executable(name)
  if(name==='pandoc')return ['pandoc/pandoc-3.9.0.2/','pandoc/pandoc-3.9/','pandoc/'].map(p=>path.join(root,p,exe))
  if(name==='ebook-convert')return [path.join(root,'convert/Calibre2',exe)]
  if(name==='tectonic'||name==='pandoc-crossref')return [path.join(root,name,exe)]
  if(name==='pi'||name==='claude'){
    const entry=npmEntry(name,path.join(root,'agents',name))
    return entry?[entry]:[]
  }
  return []
}
function managedRoots(){return [managedDir,legacyManagedDir].filter(Boolean)}
function managed(name){return managedRoots().flatMap(root=>managedForRoot(name,root))}
function settings(){
  if(!overrides){
    overrides={}
    if(file)try{
      const data=JSON.parse(fs.readFileSync(file,'utf8'))
      for(const name of Object.keys(programs))if(typeof data[name]==='string'&&path.isAbsolute(data[name]))overrides[name]=data[name]
    }catch{}
  }
  return overrides
}
function exists(p){
  try{
    fs.accessSync(p,windows?fs.constants.F_OK:fs.constants.X_OK)
    return fs.statSync(p).isFile()
  }catch{return false}
}
// Resolve npm installations to a known Node entry point, never execute a
// user-supplied command line, cmd wrapper or PowerShell profile.
function npmEntry(name,dir){
  const module=path.join(dir,'node_modules')
  if(name==='pi')for(const pkg of ['@earendil-works/pi-coding-agent','@mariozechner/pi-coding-agent']){
    for(const rel of ['dist/bundle/cli.js','dist/cli.js']){
      const p=path.join(module,pkg,rel)
      if(exists(p))return p
    }
  }
  if(name==='claude')for(const rel of ['claude-code-win32-'+process.arch+'/claude.exe','claude-code/bin/claude.exe','claude-code/cli.js']){
    const p=path.join(module,'@anthropic-ai',rel)
    if(exists(p))return p
  }
}
function invocation(name,result=resolve(name)){
  if(!result.found)throw Error('请在「功能与依赖」中设置 '+name)
  if(['claude','pi'].includes(name)&&/\.[cm]?js$/i.test(result.path)){
    const node=pathsFor(os.homedir(),process.env).map(p=>path.join(p,executable('node'))).find(exists)
    if(!node)throw Error('需要安装 Node.js 才能运行此 CLI')
    return {exe:node,args:[result.path]}
  }
  return {exe:result.path,args:[]}
}
function choose(name,filename){
  if(!file||!Object.hasOwn(programs,name))throw Error('未知工具')
  const npm=windows&&['pi','claude'].includes(name)
  if(npm&&filename&&/\.cmd$/i.test(filename)){
    const entry=npmEntry(name,path.dirname(filename))||npmEntry(name,path.join(path.dirname(filename),'../..'))
    if(!entry)throw Error('找不到对应的 npm 入口，请选择 CLI 的 js 或 exe 文件。')
    filename=entry
  }
  if(filename&&(!path.isAbsolute(filename)||!exists(filename)||(windows&&!/\.exe$/i.test(filename)&&!(npm&&/\.[cm]?js$/i.test(filename)))))throw Error('请选择可执行文件')
  const data={...settings()}
  if(filename)data[name]=filename
  else delete data[name]
  fs.writeFileSync(file+'.tmp',JSON.stringify(data),{mode:0o600})
  fs.renameSync(file+'.tmp',file)
  overrides=data
}
function appBundled(name){
  const exe=executable(name)
  if(name==='pandoc')return ['pandoc/pandoc-3.9.0.2/','pandoc/pandoc-3.9/','pandoc/'].map(p=>path.join(tools,p,exe))
  if(name==='ebook-convert')return [path.join(tools,'convert/Calibre2',exe)]
  if(name==='bsdtar')return windows?[path.join(process.env.SystemRoot||'C:\\Windows','System32','tar.exe')]:mac?['/usr/bin/tar']:[]
  if(name==='tectonic'||name==='pandoc-crossref')return [path.join(tools,name,exe)]
  return []
}
function bundled(name){ return [...managed(name), ...appBundled(name)] }
function resolve(name,env=process.env,home=os.homedir()){
  if(!Object.hasOwn(programs,name))throw Error('未知工具')
  const custom=settings()[name]
  if(custom)return {path:custom,source:'指定路径',found:exists(custom)}
  for(const p of managed(name))if(exists(p))return {path:p,source:'用户安装',found:true}
  for(const p of appBundled(name))if(exists(p))return {path:p,source:name==='bsdtar'?'系统':'随应用提供',found:true}
  for(const dir of pathsFor(home,env)){
    const p=path.join(dir,executable(name))
    if(exists(p))return {path:p,source:'系统',found:true}
    if(windows&&['claude','pi'].includes(name)){
      const script=npmEntry(name,dir)
      if(script)return {path:script,source:'npm',found:true}
    }
  }
  // Local optional installations are kept outside PATH and only resolved when requested.
  if(windows&&['pi','claude'].includes(name)){
    const script=npmEntry(name,path.join(tools,'agents'))
    if(script)return {path:script,source:'应用专用',found:true}
  }
  return {path:'',source:'自动查找',found:false}
}
function command(name,env,home){
  const result=resolve(name,env,home)
  if(!result.found)throw Error(name==='codex'?'未找到 Codex CLI，请先安装并登录':'找不到 '+name+'，请在「功能与依赖」中指定路径。')
  return result.path
}
async function probe(name){
  const result={name,label:programs[name],...resolve(name)}
  if(!result.found)return {...result,status:'未找到',hint:'安装后重新检测，或选择可执行文件'}
  try{
    const {exe,args}=invocation(name,result)
    const {stdout,stderr}=await execute(exe,args.concat(name==='rar'?[]:['--version']),{windowsHide:true,timeout:8000,maxBuffer:65536,cwd:os.tmpdir(),env:{...process.env,PI_SKIP_VERSION_CHECK:'1',CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:'1'}})
    result.version=(stdout||stderr).trim().split(/\r?\n/).find(Boolean)?.slice(0,140)
    result.status='可用'
  }catch(e){
    const version=(String(e.stdout||'')+'\n'+(e.stderr||'')).trim().split(/\r?\n/).find(t=>name==='rar'?/^\s*RAR\s+\d/.test(t):name==='synctex'&&/SyncTeX.*version/i.test(t))
    if(version&&!e.killed)return {...result,version:version.slice(0,140),status:'可用'}
    result.status='未通过检测'
    result.hint=e.killed?'检测超时':'请核对版本和执行权限'
  }
  return result
}
module.exports={invocation,pathsFor,programs,resolve,probe,command,configure,choose,workspaceRoot,tools,executable,settings,managed,managedForRoot,managedRoots,appBundled,bundled,managedRoot:()=>managedDir,npmEntry}
