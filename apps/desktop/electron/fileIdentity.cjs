'use strict'
const path=require('node:path')
const fs=require('node:fs')
// Keep the original Windows session key. On POSIX a different spelling can
// identify an entirely different file. Never use this UI key to grant access.
function identity(file,platform=process.platform) {
  if(!file)return file
  return platform==='win32'?path.win32.normalize(file).toLowerCase():path.posix.normalize(file)
}
function relativeInside(root,file) {
  const relative=path.relative(root,file)
  return !!relative&&relative!=='..'&&!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative)
}
function allowed(root,file){
  try{
    return relativeInside(path.resolve(root),path.resolve(file))&&
      relativeInside(fs.realpathSync.native(root),fs.realpathSync.native(file))&&fs.statSync(file).isFile()
  }catch{return false}
}
function sameRoot(a,b){
  if(!a||!b)return false
  try{return identity(fs.realpathSync.native(a))===identity(fs.realpathSync.native(b))}catch{return false}
}
// Only disambiguate names which actually collide. Work for same-named files
// on separate drives, workspaces and case-sensitive volumes.
function displayNames(items) {
  const groups=new Map(),out=new Map()
  for(const item of items){
    const name=item.name||path.basename(item.file||'')
    if(!groups.has(name))groups.set(name,[])
    groups.get(name).push(item)
    out.set(item,name)
  }
  for(const [name,group] of groups)if(group.length>1){
    const dirs=group.map(t=>t.file?path.dirname(t.file).split(/[\\/]/).filter(Boolean):[])
    group.forEach((item,i)=>{
      const parts=dirs[i]
      let count=1
      while(count<parts.length&&dirs.some((other,j)=>j!==i&&other.slice(-count).join('/')===parts.slice(-count).join('/')))count++
      out.set(item,name+' · '+(parts.slice(-count).join('/')||String(i+1)))
    })
  }
  return out
}
module.exports={identity,relativeInside,allowed,sameRoot,displayNames}
