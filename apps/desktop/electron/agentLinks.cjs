// Only deliberate clicks can open files. Preview never opens URLs or starts external applications.
const path = require('node:path')
const fs = require('node:fs/promises')
const {engine} = require('./tabs.cjs')
const {readerExtension,describe}=require('./formats.cjs')
const invalid=()=>Error('无法打开此引用，请检查链接或项目目录。')
function inside(dir,child){
  const rel=path.relative(dir,child)
  return rel && !path.isAbsolute(rel) && rel!=='..' && !rel.startsWith('..'+path.sep)
}
async function agentLink(root,current,target){
  if(typeof target!=='string'||!target||target.length>8192)throw invalid()
  if(/^https?:\/\//i.test(target)){
    const url=new URL(target)
    if(!url.hostname||url.username||url.password)throw invalid()
    return {url:url.href}
  }
  const win=process.platform==='win32'
  const mark=/#(label|text|chapter|page)=(.+)$/i.exec(target)
  const suffix=mark||/(?::|#L)(\d{1,8})(?::\d+|[-–]L?(\d+)|C\d+)?$/i.exec(target)
  let file=decodeURIComponent(suffix?target.slice(0,suffix.index):target)
  if(/^file:\/\//i.test(file))file=file.replace(/^file:\/\/(?:localhost)?(?=\/)/i,'')
  if(win)file=file.replace(/^\/(?=[A-Za-z]:[\\/])/,'')
  if(!file&&suffix)file=current
  if(!file||file.startsWith('//')||file.startsWith('\\')||(win&&file.startsWith('/'))||
    /[:\x00-\x1f]/.test(win?file.replace(/^[a-z]:(?=[\\/])/i,''):file))throw invalid()
  const dest=path.resolve(root,file)
  if(!inside(root,dest)||!engine(dest))throw invalid()
  const [base,real]=await Promise.all([fs.realpath(root),fs.realpath(dest)])
  if(!inside(base,real)||readerExtension(real)!==readerExtension(dest)||!(await fs.stat(real)).isFile())throw invalid()
  const ext=readerExtension(dest),plain=describe(dest)?.edit==='text'
  const link={file:dest,line:suffix&&!mark?Number(suffix[1]):0}
  if(!mark){
    if(suffix&&(!plain||!link.line))throw invalid()
    if(suffix?.[2]){
      link.endLine=Number(suffix[2])
      if(link.endLine<link.line)throw invalid()
    }
    return link
  }
  const kind=mark[1].toLowerCase(),value=decodeURIComponent(mark[2])
  if(!value.trim()||value.length>180||/[\x00-\x1f]/.test(value))throw invalid()
  if(kind==='label'&&ext==='.tex'||kind==='text'&&(plain||ext==='.docx'))return {...link,kind,value}
  const fixed=describe(dest)?.loader==='fixed'
  if(!plain&&ext!=='.docx'&&kind===(fixed?'page':'chapter')&&/^[1-9]\d{0,5}$/.test(value))return {...link,kind,value}
  throw invalid()
}
async function preview(link){
  if(!/\.(?:md|markdown|txt|tex)$/i.test(link.file))return {}
  const handle=await fs.open(link.file,'r')
  try{
    const {size}=await handle.stat()
    if(size>2*1024*1024)return {}
    const buf=Buffer.alloc(size)
    if((await handle.read(buf,0,size,0)).bytesRead!==size)return {}
    const {text}=require('./textCodec.cjs').decodeText(buf)
    const {locate}=await import('./citation.mjs')
    return locate(text,link)
  }finally{await handle.close()}
}
module.exports={agentLink,preview}
