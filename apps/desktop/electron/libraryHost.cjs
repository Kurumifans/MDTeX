'use strict'
const fs=require('node:fs')
const path=require('node:path')
const {atom,readJson,overrides}=require('./library.cjs')
const {changed}=require('./documentState.cjs')
const {valid}=require('./session.cjs')
const {identity}=require('./fileIdentity.cjs')
const convert=item=>require('./conversion/index.cjs').options(item)
async function manage(host,req){
  const {db,workspace,win,dialog,tabs,command,activate,create,closeTabs,render,action,navigateTo,refresh}=host
  const item=tabs.get(tabs.active),doc=item?.file
  const prefs=workspace.settings
  const saveGlobal=patch=>workspace.save(tabs.items,tabs.active,workspace.enabled,patch)
  const v=req.data||{}
  const status=()=>({...db.view(doc,prefs),conversions:item?convert(item):[]})
  async function chooseRoot(){
    const pick=await dialog.showOpenDialog(win,{properties:['openDirectory'],title:'选择书签对应的项目文件夹',defaultPath:db.root()||(doc&&path.dirname(doc))})
    return pick.canceled?undefined:pick.filePaths[0]
  }
  const id=v.id
  switch(req.action){
    case 'list':return status()
    case 'addMark':return db.mark(item,v.name).id
    case 'jump':{
      const m=db.marked(id)
      if(!m||!valid(m.file))throw Error('未找到书签')
      if(!(await fs.promises.stat(m.file).catch(()=>null))?.isFile())throw Error('文稿已移动或无法访问，书签仍已保留')
      return navigateTo({file:m.file,position:m.position})
    }
    case 'remove':db.remove(v.kind,id);break
    case 'root':{
      const dir=await chooseRoot()
      if(!dir)return
      db.setRoot(dir)
      break
    }
    case 'profile':{
      if(v.scope==='global')saveGlobal(v.reset?{face:0,space:1,width:1,zoom:100}:overrides(v.values,true))
      else db.profile(v.scope,doc,v.values,v.reset===true,v.noAgent===true)
      break
    }
    case 'saveSpace':db.putSpace(tabs.items,tabs.active,v.name,id);break
    case 'leave':db.activate('');break
    case 'switch':{
      const target=db.space(id)
      if(!target?.files?.length||!target.files.every(valid)||!target.files.includes(target.selected))throw Error('工作区记录无效')
      if(require('./codexAgent.cjs').active())throw Error('请在助手任务结束后切换工作区')
      const absent=[]
      for(const file of target.files){
        const st=await fs.promises.stat(file).catch(()=>null)
        if(!st?.isFile())absent.push(path.basename(file))
      }
      if(absent.length)throw Error('未切换。找不到 '+absent.slice(0,3).join('、')+(absent.length>3?' 等 '+absent.length+' 份文稿':''))
      const old=tabs.items.slice()
      for(const pane of new Set(old.map(t=>t.pane).filter(Boolean)))await command(pane,'snapshot')
      const wanted=new Set(target.files.map(f=>identity(f)))
      const toClose=old.filter(t=>!wanted.has(identity(t.file)))
      if(!v.merge&&toClose.some(t=>changed(t)||!t.file))throw Error('有未保存或待审阅的文稿。可选择「合并打开」保留当前标签。')
      const targetItem=tabs.reserve(target.selected)
      try{
        await activate(targetItem)
        if(tabs.active!==targetItem.key)throw Error('尚未就绪，请重试')
      }catch(e){
        if(!old.includes(targetItem)&&!targetItem.pane)tabs.forget(targetItem)
        if(item&&tabs.get(item.key)&&tabs.active!==item.key)await activate(item)
        render()
        throw e
      }
      for(const file of target.files)tabs.reserve(file)
      if(!v.merge&&toClose.length){
        if(toClose.some(changed))throw Error('文稿已变化，已保留原标签')
        await closeTabs(toClose)
        if(toClose.some(t=>tabs.get(t.key)))throw Error('已取消切换，保留原标签')
      }
      if(!v.merge)for(const file of target.files)tabs.move(tabs.byFile(file).key)
      db.activate(id)
      saveGlobal({})
      render()
      break
    }
    case 'addTemplate':db.savePreset('templates',v);break
    case 'addOutput':db.savePreset('outputs',v);break
    case 'template':{
      const t=db.template(id)
      if(!t)throw Error('找不到模板')
      await create(t.format,t.text)
      return true
    }
    case 'convert':{
      const t=db.output(id)
      if(!t||!item||!convert(item).includes(t.format))throw Error('当前文稿无法使用该转换预设')
      await action('convert',{key:item.key,format:t.format})
      return true
    }
    case 'export':case 'import':{
      const flags=v.flags
      if(!['theme','layout','marks','keys','templates','outputs'].some(k=>flags?.[k]===true))throw Error('请至少选择一项')
      const filters=[{name:'MDTeX',extensions:['json']}]
      if(req.action==='export'){
        const root=flags.marks&&await chooseRoot()
        if(flags.marks&&!root)return
        const data=db.portable(flags,db.settings(doc,prefs),root)
        const pick=await dialog.showSaveDialog(win,{title:'导出 MDTeX 设置',defaultPath:'MDTeX-settings.json',filters})
        if(pick.canceled||!pick.filePath)return
        if(!/\.json$/i.test(pick.filePath)||tabs.byFile(pick.filePath))throw Error('请选择单独的 JSON 文件')
        atom(pick.filePath,JSON.stringify(data,null,2))
        return {exported:true,marks:data.marks?.length,skipped:flags.marks?status().marks.length-data.marks.length:0}
      }
      const pick=await dialog.showOpenDialog(win,{title:'导入 MDTeX 设置',properties:['openFile'],filters})
      if(pick.canceled)return
      const data=readJson(pick.filePaths[0])
      const root=flags.marks&&data?.marks?.length&&await chooseRoot()
      if(flags.marks&&data?.marks?.length&&!root)return
      const result=db.importData(data,flags,root,saveGlobal)
      refresh(result.theme)
      return result
    }
    default:throw Error('不支持的工作区操作')
  }
  refresh()
  return true
}
module.exports={manage}
