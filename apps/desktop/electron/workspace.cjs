const { app, BrowserWindow, WebContentsView, session, ipcMain, dialog, shell, clipboard } = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const {changed,taskSummary,status}=require('./documentState.cjs')
const { formats, engine, paths, TabList } = require('./tabs.cjs')
const { tabContext, closeTargets, locateTab } = require('./tabActions.cjs')
// Favor compact renderer code and heaps without disabling GPU composition.
if (!app.commandLine.hasSwitch('js-flags')) app.commandLine.appendSwitch('js-flags', '--optimize-for-size')
const base = app.getPath('appData')
app.setName('MDTeX')
const dir = path.join(base, 'MDTeX')
fs.mkdirSync(dir, { recursive: true })
app.setPath('userData', dir)
app.setPath('sessionData', dir)
const platformPaths=require('./platform.cjs')
const packagedManagedRoot=process.platform==='win32'&&!process.env.VITE_DEV_SERVER_URL
  ? path.join(path.resolve(platformPaths.workspaceRoot,'../..'),'managed-tools') : null
require('./platform.cjs').configure(dir,packagedManagedRoot?{managedRoot:packagedManagedRoot}: {})
const workspace = require('./session.cjs').sessionStore(dir)
let library
function catalogue(){return library??=require('./library.cjs').createLibrary(dir)}
if(fs.existsSync(path.join(dir,'workspaces-v1.json')))catalogue()
const effective=file=>library?library.settings(file,workspace.settings):workspace.settings
const tabs = new TabList(),
  panes = new Map(),
  requests = new Map(),
  sessions = new Set()
const height = 46
let integrated = false
let win,
  tex,
  markdown,
  shown,
  md,
  reader,
  readerHost,
  native,
  sequence = 0,
  finishing = false,
  clock = 0,
  ready = false
let queue = Promise.resolve()
let tabMenuRequest = 0
// Electron development launches carry an extra app path before the first file.
const pending = paths(process.argv.slice(process.defaultApp ? 2 : 1))

// Reader views stay private until committed. Shared editors can start in the
// background only when the entire engine is absent. Never park a live draft.
const { quota, rank, strategy, version, fresh, readRange, IdleQueue, MiB } = require('./prefetch.cjs')
const pool = new Map(),
  skipped = new Set(),
  transitions = new Map()
let attempts = 0
let idle,
  busy = 0,
  job
const liveLimit = () => (tabs.items.length >= 6 && tabs.items.length <= 15 ? 6 : 5)
function dropWarm(key) {
  const entry = pool.get(key)
  if (!entry) return
  pool.delete(key)
  skipped.delete(key)
  entry.pane.reader.release(entry.id)
  if (!entry.slice && !entry.pane.wc.isDestroyed())
    void command(entry.pane, 'release', entry.id).catch(() => {})
}
function trimWarm() {
  for (const key of pool.keys()) {
    const item = tabs.get(key)
    if (!item || item.pane) dropWarm(key)
  }
  const live = tabs.items.filter((t) => t.pane)
  const spare = Math.min(quota(tabs.items.length), liveLimit() - live.length)
  while (pool.size && pool.size > spare) dropWarm(pool.keys().next().value)
}
async function warmOne(hint) {
  if (busy || finishing || !shown || win.isDestroyed() || win.isMinimized()) return false
  trimWarm()
  const live = tabs.items.filter((t) => t.pane)
  const budget = quota(tabs.items.length)
  const bytes = live.reduce((sum, t) => sum + (t.bytes ?? 0), 0)
  const memory = require('node:os').freemem()
  if (memory < 768 * MiB || bytes > 96 * MiB) {
    for (const key of pool.keys()) dropWarm(key)
    return false
  }
  const urgent = hint && tabs.get(hint)?.file && !tabs.get(hint).pane && !pool.has(hint)
  const available = Math.min(
    Math.max(urgent ? 1 : 0, budget - live.filter((t) => t.stamp).length),
    liveLimit() - live.length,
  )
  if (!urgent && (available <= pool.size || attempts >= budget)) return false
  if (available <= 0 && !pool.size) return false
  const item = rank(tabs.items, tabs.active, hint, transitions).find(
    (t) => !pool.has(t.key) && !skipped.has(t.key),
  )
  if (!item || (available <= pool.size && item.key !== hint)) return false
  // Electron reports Windows private bytes in KiB. Also budget speculative
  // content separately so the policy works when private memory is unavailable.
  const privateKiB = app.getAppMetrics().reduce((n, m) => n + (m.memory.privateBytes ?? 0), 0)
  const reserved = Array.from(pool.values()).reduce((n, v) => n + v.cost, 0)
  if (privateKiB > 640 * 1024) {
    for (const key of pool.keys()) dropWarm(key)
    return false
  }
  if (!budget || reserved >= 32 * MiB) return false
  const { file, key } = item
  const kind = engine(file)
  const stat = await fs.promises.stat(file).catch(() => null)
  if (busy || finishing || tabs.get(key) !== item || item.pane || Date.now() < idle.until) return true
  const mode = stat?.isFile() && strategy(file, stat.size)
  skipped.add(key)
  attempts++
  if (!mode) return true
  const position = item.position ?? workspace.lookup(file)
  const stamp = version(stat)
  if (mode === 'range' || (kind === 'tex' && tex) || (kind === 'markdown' && markdown)) {
    await readRange(file, stat.size, position).catch(() => {})
    return true
  }
  if (available <= pool.size) dropWarm(pool.keys().next().value)
  const current = { kind, key, dependencies: new Map() }
  job = current
  current.done = (async () => {
    if (kind === 'reader') {
      const slice = mode === 'slice'
      const cost = slice ? 256 * 1024 : stat.size * 4
      if (reserved + cost > 32 * MiB) return
      const pane = await sharedReader()
      const id = pane.reader.add(file, null, position, true)
      const s = pane.reader.docs.get(id)
      const entry = { pane, id, stamp, size: stat.size, cost, slice }
      pool.set(key, entry)
      if (slice) s.sample = await reader.peek(s)
      else await command(pane, 'prepare', id)
      if (
        finishing ||
        tabs.get(key) !== item ||
        item.pane ||
        !panes.has(pane.wc) ||
        pool.get(key) !== entry
      ) {
        if (pool.get(key) === entry) dropWarm(key)
        else if (!slice && !pane.wc.isDestroyed()) void command(pane, 'release', id).catch(() => {})
      }
      return
    }
    const pane = await editor(kind, file)
    if (kind === 'tex') await command(pane, 'open', pane.native.ticket(file))
    if (item.pane === pane && !changed(item)) {
      item.stamp = stamp
      item.dependencies = current.dependencies
      item.bytes = stat.size
      if (position) await command(pane, 'resume', JSON.stringify(position))
    }
  })().catch(() => dropWarm(key))
  await current.done
  job = null
  if (!finishing) trimWarm()
  return true
}
async function promote(item) {
  const entry = pool.get(item.key)
  if (!entry) return false
  const { pane, stamp, size } = entry
  if (pane.wc.isDestroyed() || pane.wc.isCrashed() || !(await fresh(item.file, stamp))) {
    dropWarm(item.key)
    return false
  }
  pool.delete(item.key)
  item.bytes = size
  pane.reader.docs.get(entry.id).preparing = false
  await mountReader(pane, entry.id)
  await showCurrent(pane)
  return true
}
async function validateEditor(item) {
  if (!item.stamp) return true
  const { stamp, dependencies, pane } = item
  const ok =
    (await fresh(item.file, stamp)) &&
    (await Promise.all(Array.from(dependencies, ([file, v]) => fresh(file, v)))).every(Boolean)
  delete item.stamp
  delete item.dependencies
  if (ok || item.dirty) return true
  const index = tabs.items.indexOf(item)
  const sleeping = { ...item }
  await command(pane, 'close', item.id)
  Object.assign(item, sleeping)
  tabs.release(item, index)
  return false
}

const { local, missing, fixedDrives } = require('./missing.cjs')
const restored = new Set()
let scanTimer
function toast(text) {
  if (!win || win.isDestroyed() || finishing) return
  if (win.webContents.isLoadingMainFrame()) win.webContents.once('did-finish-load', () => toast(text))
  else win.webContents.send('desk:notice', text)
}
function checkRestored() {
  const candidates = tabs.items.filter((t) => restored.has(t.key) && local(t.file) && !t.pane && !t.dirty)
  let drives
  const batch = async () => {
    if (finishing || !candidates.length) return
    if (busy || Date.now() < idle.until) {
      scanTimer = setTimeout(batch, 550)
      return
    }
    for (const t of candidates.splice(0, 3)) {
      if (finishing || t.pane || t.dirty || tabs.get(t.key) !== t) continue
      const failure = await fs.promises.stat(t.file).then(
        () => null,
        (e) => e,
      )
      if (failure?.code !== 'ENOENT') continue
      drives ??= fixedDrives().catch(() => new Set())
      if (await missing(t.file, await drives)) {
        schedule(async () => {
          if (t.pane || t.dirty || tabs.get(t.key) !== t || !(await missing(t.file, await drives))) return
          dropWarm(t.key)
          tabs.forget(t)
          restored.delete(t.key)
          workspace.save(tabs.items, tabs.active)
          render()
        }, false)
      }
    }
    if (!finishing && candidates.length) scanTimer = setTimeout(batch, 170)
  }
  scanTimer = setTimeout(batch, 1600)
}
async function restoreTarget(file) {
  const order = new Set([file, ...workspace.recent.slice().reverse(), ...workspace.files])
  for (const candidate of order) {
    if (!candidate) continue
    try {
      if (candidate !== file && !local(candidate)) continue
      await open(candidate)
      return
    } catch (e) {
      if (!['ENOENT', 'EACCES', 'EPERM', 'ENOTDIR', 'EIO', 'ENODEV', 'EBUSY', 'ENXIO'].includes(e.code))
        throw e
    }
  }
  reveal(await editor('tex'))
}
function error(e) {
  if (e.code === 'ENOENT') return toast('找不到文件，可能已被移动或删除')
  if (['EACCES', 'EPERM', 'ENODEV', 'EBUSY', 'EIO'].includes(e.code)) return toast('文件暂时无法访问')
  if (win && !win.isDestroyed())
    void dialog.showMessageBox(win, {
      type: 'error',
      title: 'MDTeX',
      message: '操作未完成',
      detail: e.message || String(e),
    })
}
function schedule(fn, trim = true, selecting) {
  busy++
  idle?.defer(450)
  queue = queue
    .then(async () => {
      if (finishing) return
      const item = tabs.get(tabs.active)
      const capture = item?.pane && shown === item.pane && !shown.wc.isDestroyed()
        ? command(shown, 'position').then(({ position }) => {
            item.position = position
            workspace.remember(item.file, position)
          })
        : null
      // A different renderer can validate and mount a prepared document
      // concurrently. Drain both tasks before the next queued selection.
      const target = selecting && (tabs.get(selecting)?.pane ?? pool.get(selecting)?.pane)
      if (capture && target && target !== shown) {
        const results = await Promise.allSettled([capture, Promise.resolve().then(fn)])
        for (const result of results) if (result.status === 'rejected') throw result.reason
      } else {
        if (capture) await capture
        await fn()
      }
      if (trim && !finishing && tabs.coldCandidates(liveLimit()).length) planEviction()
    })
    .catch(error)
    .finally(() => {
      busy--
      if (!finishing) {
        trimWarm()
        idle?.defer(360)
      }
    })
  return queue
}
function agentTab() {
  const item=tabs.get(tabs.active)
  return item?.file && item.pane===shown && shown.active===item.key ? item : undefined
}
function refreshPreferences(appearance=false){
  const settings=workspace.settings
  if(!integrated&&win&&!win.isDestroyed()){
    win.webContents.send('desk:preferences',settings)
    if(appearance)win.webContents.send('desk:appearance')
  }
  if(process.platform==='darwin')refreshMenu()
  for(const pane of panes.values()){
    if(pane.wc.isDestroyed())continue
    if(appearance)pane.wc.send('desk:appearance')
    scopedPreferences(pane,true)
  }
}
function scopedPreferences(pane,force=false){
  const file=tabs.get(pane.active)?.file
  if(!force&&(!library||pane.profileFile===file))return
  pane.profileFile=file
  const data=effective(file)
  const signature=[data.zoom,data.face,data.width,data.space,data.agentModel,data.agentEffort,data.agentSpeed].join('|')
  if(force||pane.profileSignature!==signature)pane.wc.send('desk:preferences',data)
  pane.profileSignature=signature
}
function announceAgent(){
  if(!shown || shown.wc.isDestroyed())return
  scopedPreferences(shown)
  const item=agentTab()
  const dock=item && workspace.dock(item.file)
  const info=taskSummary(tabs.items)
  const label=item&&tabs.label(item)
  const token=item ? [item.key,item.file,item.dirty,item.conflict,info.pending,info.reviewedFiles,label,dock.agentOpen,dock.agentWidth].join('|') : '-'
  if(shown.agentToken===token)return
  shown.agentToken=token
  shown.wc.send('desk:agentTab',item?{...dock,...info,key:item.key,dirty:item.dirty,conflict:item.conflict,name:label}:null)
}
async function patchActive(item){
  const {pane,file,id}=item
  if(tabs.active!==item.key||pane!==shown||pane.active!==item.key)return 'fallback'
  const current=documentWatch.guard(file)
  let payload,commit
  if(pane.native){
    const snapshot=await pane.native.stage(file,documentWatch.confirmed)
    if(snapshot===false)return 'pending'
    if(!snapshot)return 'fallback'
    payload={patch:snapshot.patch}
    commit=snapshot.commit
  }else if(/\.(md|markdown|txt)$/i.test(file)){
    const bytes=await require('./documentWatch.cjs').stableBytes(file,8*1024*1024,documentWatch.confirmed)
    if(bytes===false)return 'pending'
    if(!bytes)return 'fallback'
    if(pane.reader){
      const doc=pane.reader.docs.get(id)
      if(!doc||doc.type!=='txt'||doc.pending||doc.chunks)return 'fallback'
      const codec=require('./textCodec.cjs').decodeText(bytes)
      payload={text:codec.text,info:codec.info}
      commit=()=>{doc.bytes=bytes;doc.codec=codec;delete doc.digest}
    }else{
      const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)
      if(text.includes('\0'))throw Error('文件不是有效文本')
      payload={text}
    }
  }else return 'fallback'
  if(!current()||item.file!==file||tabs.get(item.key)!==item)return 'pending'
  const state=await command(pane,'diskUpdate',JSON.stringify({id,...payload}))
  if(state.disk==='applied')commit?.()
  return state.disk
}
let reloading=false
const documentWatch=require('./documentWatch.cjs').monitor(async files=>{
  const notice=await refreshAgentFiles(files)
  if(notice&&!finishing)toast(notice)
})
app.once('will-quit',()=>documentWatch.dispose())
async function refreshAgentFiles(files){
  let notice=''
  await schedule(async()=>{
    if(job)await job.done
    reloading=true
    try{
    const current=tabs.active
    for(const file of files){
      const item=tabs.byFile(file)
      if(!item)continue
      dropWarm(item.key)
      const pane=item.pane
      if(!pane)continue
      if(!fs.existsSync(file)){item.conflict=true;notice='源文件已移动或删除，已保留打开的内容。';continue}
      try{
        const result=await patchActive(item)
        if(result==='applied'){delete item.conflict;continue}
        if(result==='pending'){documentWatch.defer(file);continue}
        if(result==='dirty'){item.conflict=true;notice='已保留未保存的编辑，请对照磁盘版本。';continue}
        const slot=tabs.items.indexOf(item), saved={...item}
        const state=await command(pane,'agentReload',item.id)
        if(state.items.some(t=>String(t.id)===String(saved.id))){
          item.conflict=true
          notice='已保留未保存的编辑，请对照磁盘版本。'
          continue
        }
        pane.reader?.release(saved.id)
        delete saved.conflict
        delete saved.stamp
        delete saved.dependencies
        if(pane.displayed===saved.key)pane.displayed=null
        tabs.release(saved,slot)
      }catch{notice='文件发生变化，请检查磁盘版本。';documentWatch.retry(file)}
    }
    if(current&&tabs.get(current)&&!tabs.get(current).pane){
      tabs.active=current
      await activate(tabs.get(current))
    }
    }finally{reloading=false;render()}
  })
  return notice
}
ipcMain.handle('desk:models',e=>panes.has(e.sender)&&e.senderFrame===e.sender.mainFrame?require('./codexAgent.cjs').models():[])
ipcMain.on('desk:subscribe',(e,key)=>{
  const pane=panes.get(e.sender)
  if(pane&&e.senderFrame===e.sender.mainFrame)pane.subscription=typeof key==='string'?key:''
})
// Serialize tab activation with open/close. Existing inactive editors are
// addressed by id without stealing focus. Only a cold tab needs materializing.
async function editorAccess(target,patch,valid){
  let result,failure
  await schedule(async()=>{
    try{
      const item=tabs.get(target.key)
      if(!valid()||!item||item.file!==target.file)throw Error('标签页已关闭或更名')
      if(!item.pane){
        const previous=tabs.get(tabs.active)
        try{await activate(item)}
        finally{if(previous&&previous!==item&&tabs.get(previous.key))await activate(previous)}
      }
      if(!valid()||tabs.get(target.key)!==item||item.file!==target.file||!item.pane)throw Error('无法载入对应的编辑器')
      const {id,pane}=item
      if(patch.changes&&item.conflict)throw Error('请先处理这份文稿的磁盘冲突')
      if(patch.changes&&item.dirty&&!item.tasks?.length)item.manual=true
      const reply=await command(pane,'agentBuffer',JSON.stringify({id,...patch}))
      result=reply.buffer
    }catch(e){failure=e}
  },false)
  if(failure)throw failure
  if(!result)throw Error('文稿不可用')
  return result
}
function agentStream(s,item){
  let timer,last='',version=''
  function send(final){
    clearTimeout(timer);timer=null
    if(finishing||!shown?.subscription||shown.wc.isDestroyed())return
    if(final){shown.wc.send('desk:progress',{done:true});return}
    if(agentTab()?.key!==item.key||shown.subscription!==item.key||item.file!==s.file)return
    const text=s.stream||''
    const offset=text.startsWith(last)?last.length:0
    const signature=s.status+'|'+text
    if(version===signature)return
    version=signature;last=text
    shown.wc.send('desk:progress',{key:item.key,id:s.id,status:s.status,offset,delta:text.slice(offset)})
  }
  return {notify(){timer??=setTimeout(()=>send(false),35)},done(){send(true)}}
}
// Entries only exist after a successful, explicit jump. Never persist document excerpts.
const navigation=require('./navigation.cjs').navigation({
  tabs,current:()=>tabs.get(tabs.active),activate,render,
  restore:(item,position)=>command(item.pane,'agentBack',JSON.stringify(position))
})
const recentFiles=new Map()
function rememberClosed(item){
  if(!item.file||!workspace.settings.remember)return
  const token=require('./session.cjs').key(item.file)
  recentFiles.delete(token)
  recentFiles.set(token,item.file)
  if(recentFiles.size>30)recentFiles.delete(recentFiles.keys().next().value)
}
let projectSearch
const search=()=>projectSearch??=require('./workbenchSearch.cjs').searchSession()
function searchRoot(){
  const file=tabs.get(tabs.active)?.file
  if(!file)return
  return library?.availableRoot(file)||path.dirname(file)
}
async function navigateTo({key,file,target,position}){
  const before=tabs.get(tabs.active)
  const origin=before&&{key:before.key,file:before.file,position:before.position}
  const row=file?tabs.byFile(file):tabs.get(key)
  if(!row&&!file)throw Error('目标文稿已关闭')
  if(target&&(typeof target!=='object'||JSON.stringify(target).length>2048))throw Error('无效的定位请求')
  try{
    if(row&&before!==row)await activate(row)
    else if(!row&&file)await openMany([file])
    const active=tabs.get(tabs.active)
    if(!active||active!==(row||tabs.byFile(file))||!shown)throw Error('文稿尚未就绪')
    if(position)await command(shown,'agentBack',JSON.stringify(position))
    else if(target)await command(shown,'agentLine',JSON.stringify(target))
    if(origin&&(target||position||before!==active))navigation.push(origin,active)
    return {ok:true}
  }catch(e){
    if(before&&tabs.get(before.key)&&tabs.active!==before.key)await activate(before)
    throw e
  }
}
let reviewService
function reviews(){
  return reviewService??=require('./reviewHost.cjs').service({
    tabs,win,dialog,render,activate,command,current:()=>tabs.get(tabs.active),push:navigation.push,
    async reload(item){
      const before=tabs.active,slot=tabs.items.indexOf(item),file=item.file
      const clean={key:item.key,file,name:item.name,position:item.position,dirty:false}
      await remove(item)
      tabs.items.splice(slot,0,clean)
      await activate(clean)
      if(before!==item.key&&tabs.get(before))await activate(tabs.get(before))
    }
  })
}
function showWork(page,key){
  if(!shown||shown.wc.isDestroyed())return
  dismissMenus()
  shown.wc.focus()
  shown.wc.send('desk:work',{page,key})
}
async function queued(run){
  let value,failed
  await schedule(async()=>{try{value=await run()}catch(e){failed=e}},false)
  if(failed)throw failed
  return value
}
ipcMain.handle('desk:work',async(e,req)=>{
  const valid=()=>ready&&!finishing&&shown?.wc===e.sender&&panes.has(e.sender)&&e.senderFrame===e.sender.mainFrame
  try{
    if(!valid()||typeof req?.op!=='string')throw Error('文稿窗口已切换')
    const run=fn=>queued(()=>{if(!valid())throw Error('目标窗口已变化');return fn()})
    switch(req.op){
      case 'formats':return require('./formats.json')
      case 'manage':return await run(()=>require('./libraryHost.cjs').manage({
        db:catalogue(),workspace,win,dialog,tabs,command,activate,create,closeTabs,render,action,navigateTo,refresh:refreshPreferences
      },req))
      case 'providers':{
        const agent=require('./codexAgent.cjs')
        if(!req.data)return agent.endpoints.list()
        if(agent.active())throw Error('任务期间不能更改 Agent 设置')
        const result=agent.saveConnection(req.data)
        for(const p of panes.values())if(!p.wc.isDestroyed())p.wc.send('desk:progress',{done:true})
        return result
      }
      case 'providerModels':{
        const agent=require('./codexAgent.cjs')
        if(agent.active())throw Error('任务期间不能检测 Agent 模型')
        return await agent.endpoints.discover(req.data?.id,req.data||{})
      }
      case 'tools':case 'tool':
        if(req.op==='tool'&&req.mode!=='test'&&require('./codexAgent.cjs').active())throw Error('任务期间不能更改工具路径')
        return await require('./toolWindow.cjs').tools(win,dialog,req)
      case 'dependencies':
        return await require('./dependencyManager.cjs').checkAll()
      case 'dependencyRepair':
        if(require('./codexAgent.cjs').active())throw Error('任务期间不能修复依赖')
        return await require('./toolWindow.cjs').repair(win,dialog,req)
      case 'dependencyInstall':
        if(require('./codexAgent.cjs').active())throw Error('任务期间不能安装依赖')
        {
          const manager=require('./dependencyManager.cjs')
          const progress=data=>{try { e.sender.send('desk:dependency-progress', data) } catch {}}
          try {
            return await manager.installOnlineTool(req.name, progress, { installRoot: req.installRoot })
          } catch (error) {
            if (!/\b(?:EPERM|EACCES|permission|权限)\b/i.test(String(error?.message||error))) throw error
            const root=path.resolve(req.installRoot||require('./platform.cjs').managedRoot())
            const choice=await dialog.showMessageBox(win,{type:'warning',title:'需要临时权限',message:'当前目录没有写入权限',detail:`npm 需要在以下目录创建依赖文件：\n${root}\n\n是否临时请求管理员权限并重试？安装结束后会撤销这次权限。`,buttons:['取消','临时授权并重试'],defaultId:1,cancelId:0})
            if(choice.response!==1)throw error
            await manager.grantTemporaryManagedRoot(root)
            try { return await manager.installOnlineTool(req.name, progress, { installRoot: req.installRoot }) }
            finally { await manager.revokeTemporaryManagedRoot(root) }
          }
        }
      case 'dependencyInstallLocation': {
        const platform=require('./platform.cjs')
        const defaultPath=platform.managedRoot()
        const choice=await dialog.showMessageBox(win,{type:'question',title:'依赖安装位置',message:'选择依赖安装位置',detail:`默认路径：${defaultPath}`,buttons:['默认路径','选择其他目录','取消'],defaultId:0,cancelId:2})
        if(choice.response===0)return {path:defaultPath,default:true}
        if(choice.response!==1)return null
        const pick=await dialog.showOpenDialog(win,{title:'选择依赖安装目录',defaultPath,properties:['openDirectory']})
        return pick.canceled?null:{path:pick.filePaths[0],default:false}
      }
      case 'dependencyOpenFolder': {
        const result=require('./platform.cjs').resolve(req.name)
        if(!result.found||!result.path)return null
        shell.showItemInFolder(result.path)
        return {path:result.path}
      }
      case 'dependencyUninstall':
        if(require('./codexAgent.cjs').active())throw Error('任务期间不能卸载依赖')
        {
          const choice=await dialog.showMessageBox(win,{type:'warning',title:'卸载依赖',message:`确定卸载 ${req.name} 吗？`,detail:'MDTeX 管理的依赖会移入回滚备份。系统安装的工具只会移除路径关联，不会删除系统文件。',buttons:['取消','卸载'],defaultId:0,cancelId:0})
          if(choice.response!==1)return null
        }
        return await require('./dependencyManager.cjs').uninstallTool(req.name)
      case 'dependencyInstallCancel':
        return require('./dependencyManager.cjs').cancelOnlineInstall(req.installId)
      case 'documents':return {tabs:tabs.model(),...navigation.flags(),root:searchRoot(),
        recent:workspace.settings.remember?[...recentFiles].reverse().filter(([,file])=>!tabs.byFile(file)).map(([key,file])=>({key,file})):[]}
      case 'navigate':return await run(()=>navigateTo({key:req.key,target:req.target}))
      case 'recent':return await run(()=>{
        const file=recentFiles.get(req.key)
        if(!file||!workspace.settings.remember)throw Error('此项已失效')
        return navigateTo({file})
      })
      case 'project':{
        const key=tabs.active
        const result=await search().find(key,searchRoot(),req.query,req.content===true)
        if(!valid()||key!==tabs.active)throw Error('项目已切换')
        return result
      }
      case 'cancelSearch':projectSearch?.cancel();return true
      case 'projectOpen':return await run(()=>{
        const {file,at,quote}=search().take(tabs.active,req.ticket)
        return navigateTo({file,target:at?{line:at,quote}:undefined})
      })
      case 'reviews':return await run(()=>reviews().list())
      case 'compare':return await run(()=>reviews().compare(req.key))
      case 'conflict':return await run(()=>reviews().resolve(req))
      case 'decision':return await run(()=>reviews().decision(req))
      case 'batch':return await run(()=>reviews().batch(req))
      default:throw Error('不支持的工作台请求')
    }
  }catch(err){return {error:err.message||'无法处理这项操作'}}
})
ipcMain.handle('desk:agent',async (e,action,data)=>{
  const item=agentTab()
  const valid=()=>item && agentTab()===item && e.sender===shown.wc && e.senderFrame===e.sender.mainFrame && data?.key===item.key
  if(!valid())return null
  try{
    const agent=require('./codexAgent.cjs')
    agent.setDefaults(effective(item.file))
    let s=agent.session(item.file)
    if(action!=='status'&&data.id!==s.id)return {error:'对话已切换，请重新打开侧栏'}
    if(action==='openLink'||action==='previewLink'){
      const root=s.root
      const links=require('./agentLinks.cjs')
      const link=await links.agentLink(root,item.file,data.value)
      if(!valid()||s.root!==root||data.id!==s.id)return null
      if(link.url){
        if(action==='openLink')await shell.openExternal(link.url)
        return {ok:true}
      }
      const {file,...target}=link
      const located=target.line||target.kind
      const query=JSON.stringify({...target,docx:/\.docx$/i.test(file)})
      if(action==='previewLink'){
        const result={ok:true,name:path.relative(root,file).split(path.sep).join('/'),...target}
        if(located){
          if(tabs.byFile(file)===item)Object.assign(result,(await command(shown,'agentPeek',query)).preview)
          else if(!tabs.byFile(file)?.dirty)Object.assign(result,await links.preview(link))
        }
        return valid()&&s.root===root&&data.id===s.id?result:null
      }
      let outcome={error:'无法定位原文，请检查文稿路径和引用。'}
      await schedule(async()=>{
        if(!valid()||s.root!==root||data.id!==s.id)return
        const previous={key:item.key,file:item.file,position:item.position}
        const same=tabs.byFile(file)===item
        try{
          if(!same)await openMany([file])
          const active=agentTab()
          if(!active||active!==tabs.byFile(file))throw Error('无法切换至目标文稿')
          if(located)await command(shown,'agentLine',query)
          if(previous.position&&(located||!same)){
            navigation.push(previous,active)
          }
          outcome={ok:true}
        }catch(err){
          outcome={error:String(err.message).replace(/^Error:\s*/,'').slice(0,120)}
          if(!same&&agentTab()!==item&&tabs.get(previous.key))await activate(tabs.get(previous.key))
        }
      })
      return outcome
    }
    if(action==='provider')s=agent.changeProvider(s,data.value)
    else if(action==='folder'&&!s.busy){
      const pick=await dialog.showOpenDialog(win,{title:'选择当前文稿所在的项目',defaultPath:s.root,properties:['openDirectory']})
      if(!valid())return null
      if(!pick.canceled)agent.choose(s,pick.filePaths[0])
    } else if(action==='clear'&&!s.busy){
      const id=s.id
      const result=await dialog.showMessageBox(win,{type:'question',title:agent.view(s).providers[s.provider],message:'清除“'+tabs.label(item)+'”在此助手中的全部对话？',detail:s.provider==='codex'?'将删除此文稿的本地对话及对应的 Codex 原生会话和子会话，无法撤销。':'将删除 MDTeX 中此助手的文稿对话及分支。其他助手和服务商记录不受影响。',buttons:['取消','清除历史'],defaultId:0,cancelId:0})
      if(!valid()||s.id!==id||item.file!==s.file)return null
      if(result.response===1)await agent.update(s,'clear')
    } else if(['new','switch','model','effort','speed','editMode'].includes(action))agent.update(s,action,data.value)
    else if(action==='network'&&s.provider==='codex')agent.setNetworking(data.value==='on')
    else if(action==='stop')agent.stop(s)
    else if(['send','edit','regenerate'].includes(action)){
      if(data.root!==s.root)return {error:'工作目录已变化，请重新打开侧栏'}
      const project=()=>tabs.items.filter(t=>t.file&&agent.inside(s.root,t.file))
      for(const pane of new Set(project().map(t=>t.pane).filter(Boolean)))await command(pane,'snapshot')
      if(!valid()||s.file!==item.file||data.root!==s.root||data.id!==s.id||agent.session(item.file)!==s)return null
      const unsaved=project().filter(t=>t.dirty).map(t=>path.relative(s.root,t.file))
      const stream=agentStream(s,item)
      const buffers=require('./editorBridge.cjs').project(s.root,project(),editorAccess)
      agent.run(s,data.text,project().map(t=>t.file),files=>{
        documentWatch.changed(files)
        return files.some(file=>tabs.byFile(file)?.dirty)?'已保留未保存的编辑，请对照磁盘版本。':''
      },unsaved,stream.notify,action==='send'?undefined:{action,at:data.at,length:data.length},buffers).finally(stream.done)
    }
    return agent.view(s)
  }catch(error){return {error:error.message||'无法启动 Agent'}}
})
function render() {
  if (!win || win.isDestroyed() || finishing) return
  if(!reloading)documentWatch.sync(tabs.items)
  announceAgent()
  const model=tabs.model()
  const title=model.find(t=>t.active)?.name
  win.setTitle(title ? title + ' — MDTeX' : 'MDTeX')
  win.webContents.send('desk:render', { tabs: model, max: win.isMaximized(),...navigation.flags() })
}
function bounds() {
  const [width, h] = win.getContentSize()
  return { x: 0, y: height, width, height: Math.max(1, h - height) }
}
function dismissMenus() {
  if (shown && !shown.wc.isDestroyed()) shown.wc.send('desk:menu', 'dismiss')
  if (win && !win.isDestroyed()) win.webContents.send('desk:menuState', '')
}
function reveal(pane) {
  dismissMenus()
  if (shown !== pane) {
    if (shown && !shown.wc.isDestroyed()) shown.wc.send('desk:deactivate')
    shown?.view.setVisible(false)
    shown = pane
    for (const other of panes.values())
      if (other !== pane && other.view.getVisible()) other.view.setVisible(false)
    pane.view.setBounds(bounds())
    pane.view.setVisible(true)
  }
  pane.wc.focus()
  render()
}
function apply(pane, state) {
  if (!state || !Array.isArray(state.items) || !panes.has(pane.wc)) return
  if (!pane.hidden) tabs.update(pane, state)
  pane.ready?.()
  pane.ready = null
  if (!pane.hidden) render()
}
function command(pane, action, data = '') {
  if (!pane || pane.wc.isDestroyed() || pane.wc.isCrashed()) throw Error('文档视图不可用。')
  const serial = ++sequence
  return new Promise((resolve, reject) => {
    requests.set(serial, { pane, action, resolve, reject })
    pane.wc.send('desk:command', serial, action, data)
  })
}
ipcMain.handle('desk:first-markdown', (event) => {
  const pane = panes.get(event.sender)
  if (!pane?.firstFile || event.senderFrame !== event.sender.mainFrame) return null
  const file = pane.firstFile
  delete pane.firstFile
  return file
})
ipcMain.on('desk:state', (event, state) => {
  const pane = panes.get(event.sender)
  if (pane && event.senderFrame === event.sender.mainFrame) apply(pane, state)
})
ipcMain.on('desk:reply', (event, id, state, failure) => {
  const req = requests.get(id)
  if (!req || req.pane.wc !== event.sender || event.senderFrame!==event.sender.mainFrame) return
  requests.delete(id)
  if (failure) return req.reject(Error(failure))
  if (!['closePlan','agentLine','agentPeek','agentBack', 'position', 'resume', 'prepare', 'release', 'convertSource', 'convertPrint'].includes(req.action)) apply(req.pane, state)
  req.resolve(state)
})
function preventReload(wc) {
  wc.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && (process.platform==='darwin'?input.meta&&!input.control:input.control&&!input.meta) && input.alt && !input.shift &&
        !input.isComposing && input.key.toLowerCase() === 'e' && (wc === win.webContents || wc === shown?.wc)) {
      e.preventDefault()
      if (ready && !input.isAutoRepeat) handleTabAction('revealTab', tabs.active)
      return
    }
    if (input.key === 'F5' || ((input.control||input.meta) && !input.alt && !input.shift && input.key.toLowerCase() === 'r')) e.preventDefault()
  })
}
async function load(wc, file) {
  if (process.env.VITE_DEV_SERVER_URL) await wc.loadURL(new URL(file, process.env.VITE_DEV_SERVER_URL).href)
  else await wc.loadFile(path.join(__dirname, '..', 'dist', file))
}
async function createPane(kind, file, draft, background) {
  const ses =
    kind === 'tex'
      ? session.fromPath(path.join(base, 'MDTeX-Native-Preview'))
      : kind === 'reader'
        ? session.fromPath(path.join(base, 'MDTeX-Reader'))
        : session.defaultSession
  if (!sessions.has(ses)) {
    ses.registerPreloadScript({ type: 'frame', filePath: path.join(__dirname, 'panePreload.cjs') })
    sessions.add(ses)
  }
  const [html, preload] =
    kind === 'tex'
      ? ['native', 'nativePreload']
      : kind === 'markdown'
        ? ['index', 'preload']
        : ['reader', 'readerPreload']
  const underneath = !!background || (job && job.kind === kind && kind !== 'reader')
  const embedded = integrated && kind === 'reader'
  // The host owns its window. Other editors cover only its document area.
  const view = embedded
    ? {
        webContents: win.webContents,
        getVisible: () => shown?.wc === win.webContents,
        setBounds() {},
        setVisible(visible) {
          win.webContents.send('desk:foreground', visible)
        },
      }
    : new WebContentsView({
        webPreferences: {
          session: ses,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          preload: path.join(__dirname, preload + '.cjs'),
          additionalArguments: [
            '--mdtex-pane',
            ...(underneath ? ['--mdtex-warm'] : []),
            ...(background ? ['--mdtex-empty'] : []),
          ],
        },
      })
  const wc = view.webContents
  const pane = { kind, id: wc.id, view, wc, hidden: !!background }
  panes.set(wc, pane)
  // Start disk IO in parallel with renderer creation. Only this frame
  // can collect the result once. A failed read uses the normal open path.
  if (kind === 'markdown' && file)
    pane.firstFile = md.readOpenableDocuments([file], true).catch(() => null)
  // An initially invisible child lays out at Chromium's default size. Keep
  // speculative views under the active view until their first real layout.
  view.setVisible(!shown || (!!underneath && shown.wc !== win.webContents))
  if (embedded) {
    /* already attached */
  } else if (underneath) win.contentView.addChildView(view, 0)
  else win.contentView.addChildView(view)
  view.setBounds(bounds())
  wc.setWindowOpenHandler(({ url }) => {
    if(kind==='tex' && /^https:\/\/(?:doi\.org\/10\.\d{4,9}\/|arxiv\.org\/abs\/)/i.test(url)) void shell.openExternal(url)
    if (kind === 'markdown' && /^(https?:|mailto:)/i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  wc.on('will-navigate', (e) => e.preventDefault())
  if (!embedded) preventReload(wc)
  wc.once('destroyed', () => {
    panes.delete(wc)
    for (const [id, req] of requests)
      if (req.pane === pane) {
        requests.delete(id)
        req.reject(Error('文档视图已关闭。'))
      }
  })
  if (kind === 'tex')
    pane.native = await (native ??= require('./native.cjs')).start({
      window: win,
      contents: wc,
      observe(file, stat) {
        if (job?.kind === 'tex') job.dependencies.set(file, version(stat))
      },
      choose: () => schedule(choose),
    })
  if (kind === 'reader') {
    pane.reader = (reader ??= require('./reader.cjs')).attach(win, wc)
    if (!background) pane.reader.add(file, draft, tabs.byFile(file)?.position ?? workspace.lookup(file))
    wc.on('ipc-message', (_, channel, id) => {
      if (channel !== 'reader:sample' || finishing || wc.isDestroyed()) return
      const item = tabs.byFile(pane.reader.pathFor(id))
      if (!item) return
      tabs.active = item.key
      reveal(pane)
    })
  }
  let timeout
  const started = new Promise((resolve, reject) => {
    pane.ready = resolve
    timeout = setTimeout(() => reject(Error('文档视图未能启动：' + html)), 45000)
    wc.once('render-process-gone', (_, d) => {
      const reason = Error('文档视图已停止：' + d.reason)
      for (const [id, req] of requests)
        if (req.pane === pane) {
          requests.delete(id)
          req.reject(reason)
        }
      reject(reason)
      if (!finishing && !pane.hidden) error(reason)
    })
  })
  try {
    await Promise.all([load(wc, html + '.html'), started])
    if (underneath && shown !== pane && !wc.isDestroyed()) view.setVisible(false)
    return pane
  } catch (e) {
    dispose(pane)
    throw e
  } finally {
    clearTimeout(timeout)
  }
}
function dispose(pane) {
  if (!panes.has(pane.wc)) return
  if (pane.reader) readerHost = null
  pane.ready?.()
  if (pane === shown) shown = null
  if (pane.wc === win.webContents) return
  win.contentView.removeChildView(pane.view)
  panes.delete(pane.wc)
  tabs.update(pane, { items: [], active: '' })
  if (!pane.wc.isDestroyed()) pane.wc.close({ waitForBeforeUnload: false })
}
let eviction
function planEviction() {
  clearTimeout(eviction)
  eviction = setTimeout(
    () =>
      schedule(async () => {
        for (const item of tabs.coldCandidates(liveLimit())) {
          const { pane } = item
          if (pane === shown && pane.active === item.key) continue
          // Ask the live editor before discarding a possibly debounced change.
          try {
            await command(pane, 'snapshot')
            if (!item.file || changed(item) || !tabs.get(item.key) || item.key === tabs.active) continue
            const slot = tabs.items.indexOf(item)
            const sleeping = { ...item }
            delete sleeping.stamp
            delete sleeping.dependencies
            await closeDocument(pane, item.id)
            if (!tabs.get(sleeping.key)) {
              if (pane.displayed === sleeping.key) pane.displayed = null
              tabs.release(sleeping, slot)
            }
          } catch {
            /* A busy editor stays resident. */
          }
        }
        render()
      }, false),
    1200,
  )
  eviction.unref()
}
async function activate(item) {
  if (!item) return
  if (job && (job.key === item.key || (item.file && job.kind !== 'reader' && job.kind === engine(item.file))))
    await job.done
  if (!item.pane || (item.stamp && !(await validateEditor(item)))) return open(item.file)
  if (tabs.active && tabs.active !== item.key) {
    transitions.set(tabs.active, item.key)
    attempts = 0
  }
  item.used = ++clock
  const { pane, id, key } = item
  const switching = pane.active !== key
  if (switching) {
    await command(pane, 'select', id)
    if (pane.active !== key) throw Error('请先完成当前编辑。')
  }
  tabs.active = key
  reveal(pane)
  if (switching || pane.displayed !== key) {
    const position = item.position ?? workspace.lookup(item.file)
    if (position) await command(pane, 'resume', JSON.stringify(position))
    pane.displayed = key
  }
}
async function showCurrent(pane) {
  const item = tabs.get(pane.active)
  if (item) await activate(item)
  else if (!tabs.items.length) {
    tabs.active = null
    reveal(await editor('tex'))
  }
}
async function editor(kind, firstFile) {
  if (kind === 'markdown')
    return (markdown ??= createPane('markdown', firstFile).catch((e) => {
      markdown = null
      throw e
    }))
  return (tex ??= createPane('tex').catch((e) => {
    tex = null
    throw e
  }))
}
async function sharedReader(file, draft) {
  if (!readerHost)
    readerHost = createPane('reader', file, draft, !file && !draft)
      .then((pane) => {
        pane.hidden = false
        return pane
      })
      .catch((e) => {
        readerHost = null
        throw e
      })
  return readerHost
}
async function mountReader(pane, id) {
  try {
    await command(pane, 'open', id)
  } catch (e) {
    pane.reader.release(id)
    throw e
  }
}
async function openReader(file, draft) {
  if (!readerHost) return sharedReader(file, draft)
  const pane = await sharedReader()
  const id = pane.reader.add(file, draft, tabs.byFile(file)?.position ?? workspace.lookup(file))
  await mountReader(pane, id)
  return pane
}
async function closeDocument(pane, id) {
  await command(pane, 'close', id)
  pane.reader?.release(id)
  if (!integrated && pane.reader && pane.reader.docs.size === 0 && !finishing) {
    setTimeout(() => {
      if (!finishing && pane !== shown && !busy && !job && panes.has(pane.wc) && pane.reader.docs.size === 0)
        dispose(pane)
    }, 1300).unref()
  }
}
async function open(file) {
  const item = tabs.byFile(file)
  const kind = engine(file)
  if (job && (job.key === item?.key || (kind !== 'reader' && job.kind === kind))) await job.done
  if (item?.pane) return activate(item)
  if (item && (await promote(item))) return
  const stat = await fs.promises.stat(file)
  if (!stat.isFile()) throw Error('请选择文件：' + file)
  if (kind === 'reader') {
    const pane = await openReader(file)
    await showCurrent(pane)
  } else {
    const pane = await editor(kind, file)
    if (!tabs.byFile(file)?.pane) await command(pane, 'open', pane.native ? pane.native.ticket(file) : file)
    if (!tabs.byFile(file)?.pane) throw Error('无法载入 ' + file + '，原有标签页已保留。')
    await activate(tabs.byFile(file))
  }
  const row = tabs.byFile(file)
  if (row) row.bytes = stat.size
}
async function openMany(files) {
  if (!files.length) return
  for (const file of files) tabs.reserve(file)
  const last = files.at(-1)
  render()
  try {
    await open(last)
  } catch (e) {
    const failed = tabs.byFile(last)
    if (e.code === 'ENOENT' && failed && !failed.pane && !restored.has(failed.key)) {
      tabs.forget(failed)
      render()
    }
    throw e
  }
  void md.rememberOpenedDirectory(last).catch(error)
}
async function choose() {
  const choice = await dialog.showOpenDialog(win, {
    title: '打开文档',
    defaultPath: await md.getDefaultOpenPath(),
    filters: [
      { name: '所有支持的文档', extensions: Array.from(formats.keys(), (x) => x.slice(1)) },
      { name: 'LaTeX', extensions: ['tex'] },
      { name: 'Markdown', extensions: ['md', 'markdown'] },
      { name: '纯文本', extensions: ['txt'] },
      { name: 'Word', extensions: ['docx'] },
      { name: '电子书', extensions: require('./readerLaunch.cjs').bookExtensions.map(ext=>ext.slice(1)) },
    ],
    properties: ['openFile', 'multiSelections'],
  })
  if (!choice.canceled) await openMany(paths(choice.filePaths))
}
async function create(kind,template='') {
  if (job?.kind === kind) await job.done
  if (kind === 'txt' || kind === 'docx') {
    const used = new Set(tabs.items.map((t) => t.name))
    let name = '未命名.' + kind
    for (let n = 2; used.has(name); n++) name = '未命名 ' + n + '.' + kind
    const pane = await openReader(null, { type: kind, name })
    await showCurrent(pane)
    await command(pane, 'beginEditing')
    return
  }
  const pane = await editor(kind)
  await command(pane, 'new',template)
  await showCurrent(pane)
  await command(pane, 'beginEditing')
}

async function ask(item) {
  if (!changed(item)) return 'clean'
  if (item.pending||item.conflict){showWork('changes',item.key);return 'cancel'}
  await activate(item)
  if (tabs.active !== item.key) return 'cancel'
  const { response } = await dialog.showMessageBox(win, {
    type: 'question',
    message: '要保存对“' + tabs.label(item) + '”的修改吗？',
    buttons: ['保存', '不保存', '取消'],
    defaultId: 0,
    cancelId: 2,
    noLink: true,
  })
  if (response === 1) return 'discard'
  if (response === 2) return 'cancel'
  await command(item.pane, 'save')
  return tabs.get(item.key)?.dirty ? 'cancel' : 'saved'
}
async function remove(item) {
  const pane = item.pane
  if (!pane) tabs.forget(item)
  else await closeDocument(pane, item.id)
}
async function closeTabs(items, quit = false) {
  if (job) await job.done
  const before = tabs.active
  const slot = tabs.items.findIndex((t) => t.key === before)
  const targets = new Set(items.map((t) => t.key))
  const discard = []
  // Read the live buffers including any edits still waiting for a debounce.
  for (const pane of new Set(items.map((t) => t.pane).filter(Boolean))) await command(pane, 'snapshot')
  const earlier=tabs.items.filter(t=>targets.has(t.key)&&changed(t))
  let plan
  if(shown&&(earlier.length>1||earlier.some(t=>t.pending||t.conflict))){
    const rows=earlier.map(t=>({key:t.key,name:tabs.label(t),dirty:t.dirty,reason:status(t),pending:t.pending,conflict:t.conflict}))
    plan=(await command(shown,'closePlan',JSON.stringify(rows))).plan
    if(plan?.review){showWork('changes',plan.review);return}
    if(!Array.isArray(plan?.discard))return
  }
  for (const item of tabs.items.filter((t) => targets.has(t.key))) {
    let answer
    if(plan&&earlier.includes(item)){
      if(plan.discard.includes(item.key))answer='discard'
      else if(!changed(item))answer='clean'
      else{
        if(status(item)){showWork('changes',item.key);return}
        await activate(item)
        if(tabs.active!==item.key||status(item))return
        await command(item.pane,'save')
        answer=changed(item)?'cancel':'saved'
      }
    }else answer=await ask(item)
    if (answer === 'cancel') return
    if (answer === 'discard') discard.push(item)
  }
  // Defer all discards until every closing tab has been approved.
  if (quit) {
    // Keep paths even when the user discards this session's changes to an
    // existing file. Untitled drafts do not have a path until Save succeeds.
    const open = tabs.items.slice()
    for (const item of discard) await remove(item)
    for (const pane of panes.values()) if (!pane.hidden) await command(pane, 'flush')
    if (tabs.items.some((t) => t.dirty)) return
    for (const item of open) workspace.remember(item.file, item.position)
    workspace.save(open, before)
    finishing = true
    clearTimeout(scanTimer)
    idle?.stop()
    clearTimeout(eviction)
    for (const pane of [...panes.values()]) dispose(pane)
    win.destroy()
    return
  }
  for (const item of items) {
    workspace.remember(item.file, item.position)
    dropWarm(item.key)
    skipped.delete(item.key)
    transitions.delete(item.key)
    if (tabs.get(item.key)){ await remove(item);rememberClosed(item) }
  }
  workspace.save(tabs.items, before)
  const next = tabs.get(before) ?? tabs.items[Math.max(0, Math.min(slot, tabs.items.length - 1))]
  if (next) await activate(next)
  else {
    tabs.active = null
    reveal(await editor('tex'))
  }
  render()
}
function validStep(value){
  const {validTask}=require('./documentState.cjs')
  return value&&validTask(value.task)&&validTask(value.id)
}
async function action(name, value) {
  const current = tabs.get(tabs.active)
  const type = current?.pane?.reader?.docs.get(current.id)?.type ?? current?.pane?.kind
  const nextType = ['markdown', 'txt', 'docx'].includes(type) ? type : 'tex'
  if (name === 'next' || name === 'previous') idle?.hover(tabs.relative(name === 'next' ? 2 : -2)?.key)
  else if (name === 'select') idle?.hover('')
  if (name === 'menu' || name === 'newMenu') {
    const x = Number.isFinite(value) ? value : 10
    shown?.wc.focus()
    shown?.wc.send('desk:menu', name, x, tabs.items.length)
    return
  }
  dismissMenus()
  switch (name) {
    case 'find':case 'locked':case 'split':case 'focusMode':case 'zoomIn':case 'zoomOut':case 'zoomReset':case 'layout':case 'agent':
      return showWork('control',name)
    case 'settings':case 'about':case 'shortcuts':case 'bookmark':
    case 'changes':case 'palette':case 'quick':case 'outline':case 'objects':case 'line':case 'dependencies':case 'library':case 'profiles':case 'bookmarks':
      return showWork(name,typeof value==='string'?value:undefined)
    case 'backward':case 'forward':
      return navigation.move(name==='forward')
    case 'nextReview':case 'prevReview':
      if(!tabs.items.some(t=>t.pending))return toast('没有待审阅的修改')
      return reviews().step(name==='nextReview'?1:-1,validStep(value)?value.task:undefined,validStep(value)?value.id:undefined)
    case 'saveAs':
      if(current?.pane)return command(current.pane,'saveAs')
      return
    case 'convert': {
      const item=tabs.get(value?.key)
      return require('./conversion/index.cjs').start({
        win,dialog,toast,command,activate,inUse:file=>tabs.byFile(file),
        done(file){
          schedule(async()=>{
            await open(file)
            const created=tabs.byFile(file)
            if(created&&tabs.get(item.key)){
              const next=tabs.items[tabs.items.indexOf(item)+1]
              if(next!==created)tabs.move(created.key,next?.key)
              render()
            }
          })
        }
      },item,value?.format)
    }
    case 'associations':
      if(process.platform==='win32')return shell.openExternal('ms-settings:defaultapps')
      if(current?.file)shell.showItemInFolder(current.file)
      return toast(process.platform==='darwin'?'在访达的「显示简介」中选择打开方式，再点「全部更改」。':'在文件管理器中打开文稿属性，选择默认打开程序。')
    case 'open':
      return choose()
    case 'drop':
      if (Array.isArray(value)) return openMany(paths(value))
      break
    case 'new':
      return create(workspace.settings.format === 'current' ? nextType : workspace.settings.format)
    case 'newAlternate':
      return create(current?.pane?.kind === 'markdown' ? 'tex' : 'markdown')
    case 'newTex':
      return create('tex')
    case 'newText':
      return create('txt')
    case 'newWord':
      return create('docx')
    case 'newMarkdown':
      return create('markdown')
    case 'next':
    case 'previous':
      return activate(tabs.relative(name === 'next' ? 1 : -1))
    case 'number':
      return activate(value === 9 ? tabs.items.at(-1) : tabs.items[value - 1])
    case 'select':
      return activate(tabs.get(value))
    case 'move':
      tabs.move(value.key, value.before)
      render()
      break
    case 'close': {
      const item = value ? tabs.get(value) : current
      if (item) return closeTabs([item])
      if(process.platform==='darwin')win.hide()
      break
    }
    case 'others':
    case 'closeRight': {
      const items = closeTargets(tabs, value === undefined ? tabs.active : value, name)
      if (items.length) return closeTabs(items)
      break
    }
    case 'quit':
      return closeTabs([...tabs.items], true)
    case 'save':
      if(current?.pending||current?.conflict)return showWork('changes',current.key)
      if (current?.pane) return command(current.pane, 'save')
      break
    case 'theme':
      if (shown) return command(shown, 'theme')
      break
    case 'focus':
      shown?.wc.focus()
      break
  }
}
ipcMain.on('desk:shellPrefs',e=>{e.returnValue=e.sender===win?.webContents&&e.senderFrame===e.sender.mainFrame?workspace.settings:null})
ipcMain.on('desk:preferences', (event, patch) => {
  if (!panes.has(event.sender) || event.senderFrame !== event.sender.mainFrame) {
    event.returnValue = null
    return
  }
  try {
    if (patch && typeof patch === 'object') {
      const restore = typeof patch.restore === 'boolean' ? patch.restore : workspace.enabled
      const file=tabs.get(panes.get(event.sender)?.active)?.file
      const delta=library?library.patch(file,patch):patch
      if(Object.keys(delta).length)workspace.save(tabs.items, tabs.active, restore, delta)
      if(!workspace.settings.remember)recentFiles.clear()
      refreshPreferences()
    }
    event.returnValue = effective(tabs.get(panes.get(event.sender)?.active)?.file)
  } catch (e) {
    event.returnValue = null
    error(e)
  }
})
// These commands need neither a position snapshot nor an editor activation.
function handleTabAction(name, key) {
  tabMenuRequest++
  idle?.hover('')
  dismissMenus()
  const item = tabs.get(key)
  if (!item) return
  if (name === 'revealTab') {
    void locateTab(item, shell, toast)
  } else if (name === 'copyPath' && item.file) {
    try {
      clipboard.writeText(item.file)
    } catch {
      toast('无法复制文件路径')
    }
  }
}

ipcMain.on('desk:action', (event, name, value) => {
  if (!win || win.isDestroyed() || event.sender.isDestroyed() || event.senderFrame !== event.sender.mainFrame) return
  if (event.sender !== win.webContents && !panes.has(event.sender)) return
  if (name === 'agentDock') {
    const item = agentTab()
    if (!item || finishing || event.sender !== shown.wc || value?.key !== item.key) return
    workspace.setDock(item.file, value.open, value.width)
    announceAgent()
    try { workspace.save(tabs.items, tabs.active) } catch (e) { error(e) }
    return
  }
  if (name === 'dismiss') {
    tabMenuRequest++
    return dismissMenus()
  }
  if (name === 'tabMenu') {
    if (!ready || event.sender !== win.webContents || !Number.isFinite(value?.x)) return
    idle?.hover('')
    const request = ++tabMenuRequest
    // A switch or close can publish its tab list before revealing its final
    // pane. Let that finish before placing the menu, without loading the tab.
    void queue.then(() => {
      if (request !== tabMenuRequest || finishing || !shown || shown.wc.isDestroyed()) return
      const context = tabContext(tabs, value.key)
      if (!context) return
      shown.wc.focus()
      context.conversions=require('./conversion/index.cjs').options(tabs.get(value.key))
      shown.wc.send('desk:menu', name, value.x, tabs.items.length, context)
    }).catch(error)
    return
  }
  if (name === 'revealTab' || name === 'copyPath') {
    if (ready && (event.sender === win.webContents || event.sender === shown?.wc))
      handleTabAction(name, value)
    return
  }
  if(name==='origin'){
    const pos=require('./session.cjs').location(value)
    const here=tabs.get(tabs.active)
    if(pos&&here?.pane===shown&&shown?.wc===event.sender)navigation.push(here,here,pos)
    return
  }
  if (name === 'activity') {
    if (event.sender === shown?.wc) idle?.defer()
    return
  }
  if (name === 'hover') {
    if (event.sender === win.webContents && typeof value === 'string') idle?.hover(value)
    return
  }
  if (name === 'min') return win.minimize()
  if (name === 'max') return win.isMaximized() ? win.unmaximize() : win.maximize()
  if (name=== 'menuState') {
    if (event.sender === shown?.wc) win.webContents.send('desk:menuState', value)
    return
  }
  if (ready) schedule(() => action(name, value), true, name === 'select' ? value : undefined)
})
function incoming(args, cwd) {
  const files = paths(args, cwd)
  if (!ready) {
    pending.push(...files)
    return
  }
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  schedule(() => openMany(files))
}
let showMac
function refreshMenu(){
  require('./systemMenu.cjs').install(workspace.settings,name=>{
    showMac?.()
    if(ready&&!finishing)schedule(()=>action(name))
  })
}
async function start() {
  require('./appearance.cjs')
  md = require('./main.cjs')
  const first = pending.at(-1) ?? workspace.active ?? workspace.files[0]
  integrated = !!first && engine(first) === 'reader'
  const readerSession = integrated ? session.fromPath(path.join(base, 'MDTeX-Reader')) : undefined
  if (readerSession) {
    readerSession.registerPreloadScript({ type: 'frame', filePath: path.join(__dirname, 'panePreload.cjs') })
    sessions.add(readerSession)
    readerSession.registerPreloadScript({
      type: 'frame',
      filePath: path.join(__dirname, 'workspacePreload.cjs'),
    })
  }
  win = new BrowserWindow({
    width: 1220,
    height: 890,
    minWidth: 800,
    minHeight: 490,
    frame: process.platform==='darwin',
    ...(process.platform==='darwin'?{titleBarStyle:'hidden',trafficLightPosition:{x:14,y:16}}:{}),
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#202020',
    icon: path.join(
      __dirname,
      process.platform === 'win32' ? '../dist/app-icon.ico' : '../dist/app-icon.png',
    ),
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      session: readerSession,
      additionalArguments: integrated ? ['--mdtex-pane', '--mdtex-empty', '--mdtex-integrated'] : [],
      preload: path.join(__dirname, integrated ? 'readerPreload.cjs' : 'workspacePreload.cjs'),
    },
  })
  // Windows pins must reference the branded launcher, not the shared Electron runtime.
  const launcher = path.resolve(__dirname, '../../../../../MDTeX.exe')
  if (process.platform === 'win32' && fs.existsSync(launcher)) {
    win.setAppDetails({
      appId: launcher,
      appIconPath: launcher,
      appIconIndex: 0,
      relaunchCommand: '"' + launcher + '"',
      relaunchDisplayName: 'MDTeX',
    })
  }
  md.registerIpcHandlers({
    window: win,
    markdownTab: (wc, id) => tabs.items.find(t => t.pane?.wc === wc && t.pane.kind === 'markdown' && t.id === id),
    texPath: (sender, token) => panes.get(sender)?.native?.pathFor(token),
    // Only explicit opens in openMany change the dialog directory, never a refresh or session restore.
    background: () => true,
    choose: () => schedule(choose),
  })
  win.on('blur', dismissMenus)
  win.on('resize', () => {
    dismissMenus()
    if (shown) shown.view.setBounds(bounds())
  })
  win.on('restore', () => idle?.defer())
  win.on('maximize', render)
  win.on('unmaximize', render)
  if(process.platform==='darwin'){
    showMac=require('./systemMenu.cjs').macLifecycle(app,win,()=>ready,()=>finishing,()=>schedule(()=>action('quit')))
    refreshMenu()
  }else win.on('close', (e) => {
    if (!finishing) {
      e.preventDefault()
      if (ready) schedule(() => action('quit'))
      else app.exit()
    }
  })
  preventReload(win.webContents)
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.on('page-title-updated', (e) => e.preventDefault())
  win.show()
  for (const file of workspace.files) restored.add(tabs.reserve(file).key)
  for (const file of workspace.recent) {
    const item = tabs.byFile(file)
    if (item) item.used = ++clock
  }
  const opening = pending.splice(0)
  const target = opening.at(-1) ?? workspace.active ?? workspace.files[0]
  ready = true
  const rescan=()=>documentWatch.sweep()
  win.on('focus',rescan)
  const power=require('electron').powerMonitor
  power.on('resume',rescan)
  win.once('closed',()=>power.removeListener('resume',rescan))

  const shell = integrated ? sharedReader() : load(win.webContents, 'workspace.html')
  const loading = (async () => {
    try {
      if (opening.length) await openMany(opening)
      else if (target) await restoreTarget(target)
      else reveal(await editor('tex'))
    } catch (e) {
      if (!shown) reveal(await editor('tex'))
      error(e)
    }
  })()
  queue = loading.catch(error)
  const shellReady = shell.then(render)
  await Promise.all([shellReady, loading])
  idle = new IdleQueue(warmOne)
  idle.defer(390)
  checkRestored()
}
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', (_, args, cwd) => incoming(args, cwd))
  app.on('open-file', (event, file) => {
    event.preventDefault()
    incoming([file])
  })
  app.on('window-all-closed', () => app.quit())
  app
    .whenReady()
    .then(start)
    .catch((e) => {
      error(e)
      win?.show()
    })
}
