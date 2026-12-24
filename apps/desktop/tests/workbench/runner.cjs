const {app,dialog}=require('electron'),fs=require('fs'),path=require('path'),assert=require('node:assert/strict')
const dir=process.env.RUN||fs.mkdtempSync(path.join(require("os").tmpdir(),"mdtex-accept-")),record=o=>fs.appendFileSync(path.join(dir,'test.log'),JSON.stringify(o)+'\n')
for(const k of ['appData','sessionData','userData'])app.setPath(k,dir)
for (const k of ['disable-renderer-backgrounding','disable-backgrounding-occluded-windows','disable-background-timer-throttling'])app.commandLine.appendSwitch(k)
let win;app.on("browser-window-created",(_,w)=>{
 if(win){w.show=()=>{};return}win=w;w.setContentSize(+process.env.WIDTH||1100,760);w.show=()=>{if(process.platform==="win32")w.setPosition(-22000,-22000);w.showInactive()};w.focus=()=>{}
})
app.on('web-contents-created',(_,wc)=>{wc.setBackgroundThrottling(false);wc.on('console-message',(_,m)=>{if(m.level==='error')record(m.message.slice(0,240))})})
const host=s=>win.webContents.executeJavaScript(s), pane=()=>win?.contentView.children.findLast(c=>c.getVisible())?.webContents||win?.webContents, js=s=>pane()?.executeJavaScript(s)
const wait=ms=>new Promise(r=>setTimeout(r,ms)),until=async(fn,name)=>{for(let n=0;n<(process.platform==='linux'?1700:400);n++){if(await fn())return;await wait(35)}throw Error(name||String(fn))}
const fail=e=>{record(String(e.stack||e));console.error(e);app.exit(1)};process.on('uncaughtException',fail);process.on('unhandledRejection',fail)
dialog.showMessageBox=async(_,o)=>{record(o||_);return {response:1}};dialog.showErrorBox=(...a)=>fail(a.join())
const project=path.join(dir,'project'),mod=path.resolve(process.env.APP?path.join(process.env.APP,'apps/desktop/electron'):path.join(__dirname,'../../electron'))
const call=(f,...args)=>js('('+f+')(...'+JSON.stringify(args)+')')
const send=(name,data)=>call((n,x)=>window.desk.send(n,x),name,data)
const invoke=req=>call(req=>window.desk.work(req),req)
const waitFor=(selector)=>until(()=>call(selector=>!!document.querySelector(selector),selector).catch(()=>false),selector)
const click=async selector=>{await waitFor(selector);await call(s=>document.querySelector(s).click(),selector)}
const key=async (keyCode,modifiers=[])=>{
  for(const type of ['keyDown','keyUp'])pane().sendInputEvent({type,keyCode,modifiers})
  await wait(180)
}
const snap=async n=>fs.writeFileSync(path.join(dir,n+'.png'),(await pane().capturePage()).resize({width:1000}).toPNG())
async function tab(i){
  await host("document.querySelectorAll('.doc .select')["+i+"].click()")
  await until(()=>host("document.querySelectorAll('.doc')["+i+"]?.classList.contains('active')").catch(()=>false),'tab '+i)
  await wait(380)
}
function start(files){
  fs.mkdirSync(path.join(dir,'MDTeX'),{recursive:true})
  fs.writeFileSync(path.join(dir,'MDTeX','workspace-session.json'),JSON.stringify({enabled:true,files,active:files[0]}))
  require(path.join(mod,'entry.cjs'))
}
function samples(){
  const {zipSync,strToU8}=require(require.resolve('fflate',{paths:[mod,path.join(mod,'../../../tools/convert')]}))
  fs.mkdirSync(project,{recursive:true})
  const files=['阅读笔记.md','main.tex','notes.epub','记录.txt'].map(x=>path.join(project,x))
  const para=(title,n)=>Array.from({length:n},(_,i)=>title+' '+(i+1)+' · This is a sample paragraph that spans several words.').join('\n\n')
  const md='# Paper notes\n\n'+para('Start',48)+'\n\n<details>\n<summary>附录</summary>\n\n## Hidden heading\n\nA unique folded result.\n\n</details>\n\n## End\n\n'+para('End',25)
  const tex='\\documentclass{article}\n\\begin{document}\n\\section{Intro}\nSee Eq.~\\ref{eq:alpha}.\n\n'+para('Snippet',35)+'\n\n\\section{Result}\n\\begin{equation}\nE=mc^2\\label{eq:alpha}\n\\end{equation}\n\n'+para('Last',24)+'\n\n\\end{document}\n'
  fs.writeFileSync(files[0],md)
  fs.writeFileSync(files[1],tex)
  fs.writeFileSync(files[3],'Line one\r\nLine two\r\n'+para('书',48))
  const epub={
    mimetype:strToU8('application/epub+zip'),
    'META-INF/container.xml':strToU8('<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>'),
    'book.opf':strToU8('<package><metadata><title>Sample</title></metadata><manifest><item id="a" href="a.xhtml"/><item id="b" href="b.xhtml"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>')
  }
  for(const [id,title] of [['a','第一章 天空'],['b','第二章 河流']]){
    epub[id+'.xhtml']=strToU8('<html xmlns="http://www.w3.org/1999/xhtml"><head><title>'+title+'</title></head><body><h1>'+title+'</h1><p>'+para('Chapter',80)+'</p></body></html>')
  }
  fs.writeFileSync(files[2],zipSync(epub))
  fs.writeFileSync(path.join(project,'another.md'),'# More\n\nNeedle-9204 is here.')
  return files
}
const view=()=>call(()=>{
  const v=document.querySelector('.cm-content')?.cmTile?.root?.view
  return [v?.state.selection.main.head,v?.scrollDOM.scrollTop,v?.state.doc.lineAt(v.state.selection.main.head).text,
    document.querySelector('main')?.dataset.chapter,document.body.innerText.includes('A unique folded result')]
})
async function choose(query){
  await waitFor('.wb-palette .wb-result')
  await call(t=>{const b=document.querySelector('.wb-palette input');b.value=t;b.dispatchEvent(new Event('input'))},query)
  record(['query',query,await js("document.querySelector('.wb-body').innerText.slice(0,250)")])
  await click('.wb-result:not(:disabled)')
  await wait(430)
  const err=await js('document.querySelector(".wb-note")?.innerText')
  if(err)throw Error(err)
}
module.exports={dir,project,mod,app,dialog,fs,path,assert,record,wait,until,host,js,call,pane,waitFor,send,invoke,key,click,snap,tab,samples,start,view,choose,win:()=>win}
