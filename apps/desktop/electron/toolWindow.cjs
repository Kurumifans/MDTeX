'use strict'
const platform=require('./platform.cjs')
const inFlight=new Map()
async function tools(win,dialog,req){
  const name=req.name
  if(req.op==='tools')return Object.keys(platform.programs).map(name=>({
    name,label:platform.programs[name],...platform.resolve(name),custom:!!platform.settings()[name]
  }))
  if(!Object.hasOwn(platform.programs,name))throw Error('未知工具')
  if(req.mode==='choose'){
    const filters=process.platform==='win32'?[{name:'可执行文件',extensions:['pi','claude'].includes(name)?['exe','js','mjs','cjs','cmd']:['exe']}]:undefined
    const pick=await dialog.showOpenDialog(win,{title:platform.programs[name],properties:['openFile'],...(filters?{filters}:{})})
    if(pick.canceled)return null
    platform.choose(name,pick.filePaths[0])
  }else if(req.mode==='reset')platform.choose(name)
  else if(req.mode!=='test')throw Error('未知操作')
  if(name==='codex'&&req.mode!=='test')require('./codexTransport.cjs').release()
  const key=name+'\0'+platform.resolve(name).path
  if(!inFlight.has(key))inFlight.set(key,platform.probe(name).then(v=>({...v,custom:!!platform.settings()[name]})).finally(()=>inFlight.delete(key)))
  return inFlight.get(key)
}
async function repair(win,dialog,req){
  const manager=require('./dependencyManager.cjs')
  let sourcePath=req.sourcePath
  if(req.source==='choose'){
    const pick=await dialog.showOpenDialog(win,{title:'选择 MDTeX 修复源',properties:['openDirectory']})
    if(pick.canceled)return null
    sourcePath=pick.filePaths[0]
  }
  return manager.repair({...req,sourcePath})
}
module.exports={tools,repair}
