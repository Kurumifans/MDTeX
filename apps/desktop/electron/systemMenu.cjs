'use strict'
// Renderer shortcuts respect active dialogs and composition. System edit roles
// and application lifecycle are handled through the native menu.
function template(settings,dispatch){
  const commands=require('./commands.json')
  const item=id=>{
    const c=commands.find(c=>c.id===id)
    const binding=settings.keys?.[id]??c.mac??c.key
    return {label:settings.language==='en'?c.en:c.zh,click:()=>dispatch(id),
      ...(binding?{accelerator:binding.replace('Mod','Command').replace('Ctrl','Control').replace('Arrow',''),registerAccelerator:false}:{} )}
  }
  const sep={type:'separator'}
  const section=(zh,eng,items)=>({label:settings.language==='en'?eng:zh,submenu:items.map(v=>typeof v==='string'?item(v):v)})
  return [
    section('MDTeX','MDTeX',['about','settings',sep,{role:'services'},sep,{role:'hide'},{role:'hideOthers'},{role:'unhide'},sep,{role:'quit'}]),
    section('文件','File',['new','open','quick',sep,'save','saveAs',sep,'library','close']),
    {role:'editMenu'},
    section('查看','View',['palette','find','outline','objects','line',sep,'backward','forward','bookmark','bookmarks',sep,'zoomIn','zoomOut','zoomReset','split','focusMode',{role:'togglefullscreen'}]),
    section('审阅','Review',['agent','changes','prevReview','nextReview']),
    {role:'windowMenu'},
    section('帮助','Help',['shortcuts','dependencies'])
  ]
}
function install(settings,dispatch){
  const {Menu}=require('electron')
  Menu.setApplicationMenu(Menu.buildFromTemplate(template(settings,dispatch)))
}
function macLifecycle(app,win,ready,finished,quit){
  let requested=false
  const show=()=>{if(!win.isDestroyed()&&!finished()){if(win.isMinimized())win.restore();win.show();win.focus()}}
  app.on('activate',show)
  win.on('close',event=>{
    if(finished())return
    event.preventDefault()
    if(!requested)win.hide()
  })
  app.on('before-quit',event=>{
    if(finished()||win.isDestroyed())return
    event.preventDefault()
    if(requested)return
    requested=true
    show()
    const run=()=>Promise.resolve(quit()).finally(()=>{requested=false})
    if(ready())void run()
    else win.webContents.once('did-finish-load',run)
  })
  return show
}
module.exports={template,install,macLifecycle}
