const {app,dialog,ipcMain}=require('electron'),fs=require('fs'),path=require('path'),assert=require('node:assert/strict')
const dir=process.env.RUN||fs.mkdtempSync(path.join(require('node:os').tmpdir(),'mdtex-timing-')),record=o=>fs.appendFileSync(path.join(dir,'test.log'),JSON.stringify(o)+'\n')
for(const k of ['appData','sessionData','userData'])app.setPath(k,dir)
for (const k of ['disable-renderer-backgrounding','disable-backgrounding-occluded-windows','disable-background-timer-throttling'])app.commandLine.appendSwitch(k)
let win;app.on("browser-window-created",(_,w)=>{
 if(win){w.show=()=>{};return}win=w;w.setContentSize(+process.env.WIDTH||1100,760);w.show=()=>{if(process.platform==="win32")w.setPosition(-22000,-22000);w.showInactive()};w.focus=()=>{}
})
app.on('web-contents-created',(_,wc)=>{wc.setBackgroundThrottling(false);wc.on('console-message',(_,m)=>{if(m.level==='error')record(m.message.slice(0,240))})})
const host=s=>win.webContents.executeJavaScript(s), pane=()=>win?.contentView.children.findLast(c=>c.getVisible())?.webContents||win?.webContents, js=s=>pane()?.executeJavaScript(s)
const wait=ms=>new Promise(r=>setTimeout(r,ms)),until=async(fn,name)=>{for(let n=0;n<400;n++){if(await fn())return;await wait(35)}throw Error(name||String(fn))}
const fail=e=>{record(String(e.stack||e));app.exit(1)};process.on('uncaughtException',fail);process.on('unhandledRejection',fail)
dialog.showMessageBox=async(_,o)=>{record(o||_);return {response:1}};dialog.showErrorBox=(...a)=>fail(a.join())

const files=['paper.md','paper.tex'].map(x=>path.join(dir,x))
for(const [i,f] of files.entries())fs.writeFileSync(f,(i?'\\documentclass{article}\n\\begin{document}\n':'# ')+'StartTag'+i+'\n\n'+('Text of the document for live updates in MDTeX.\n\n').repeat(60)+(i?'\\end{document}\n':''))
files.reverse();fs.mkdirSync(path.join(dir,'MDTeX'),{recursive:true})
fs.writeFileSync(path.join(dir,'MDTeX','workspace-session.json'),JSON.stringify({enabled:true,files,active:files[0]}))
const start=performance.now()
require(path.join(process.env.APP,'apps/desktop/electron/entry.cjs'))
const mem=()=>+(app.getAppMetrics().reduce((n,m)=>n+(m.memory.privateBytes||m.memory.workingSetSize),0)/1024).toFixed(1)
;(async()=>{
 const visible=async i=>{for(let j=0;j<600;j++){
  if(win&&pane()&&await js('document.body?.innerText.includes("StartTag'+i+'")').catch(()=>false))return
  await wait(3)
 }throw Error('visible '+i)}
 await visible(1)
 const boot=performance.now()-start
 const open=Date.now()-Number(process.env.BENCH_START)
 await until(()=>js("!!document.querySelector('.cm-content')?.cmTile?.root?.view").catch(()=>false),'editing')
 const edit=Date.now()-Number(process.env.BENCH_START)
 await wait(830)
 const single=mem(), times=[]
 const count=Number(process.env.BENCH_ROUNDS||12)
 let peak=single,second
 for(let j=1;j<=count;j++){
 const i=j%2,t=performance.now()
 await host("document.querySelectorAll('.doc .select')["+i+"].click()");await visible(1-i)
 if(j>2)times.push(+(performance.now()-t).toFixed(1))
 if(j===1)second=Math.round(performance.now()-t)
 if(j===2||j%10===0)peak=Math.max(peak,mem())
 await wait(j===1?680:65)
 }
 await wait(count>24?2800:840)
 record({boot:Math.round(boot),open,edit,second,single,peak,both:mem(),times})
 app.quit()
})()
