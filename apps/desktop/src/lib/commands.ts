import definitions from '../../electron/commands.json'
import { preferences } from './preferences'
export const commands=definitions
export const mac=(window.desk?.platform??window.desktop?.platform)==='darwin'
export function primary(e:Pick<KeyboardEvent,'metaKey'|'ctrlKey'>){
  return mac?e.metaKey:e.ctrlKey
}
export type Command=typeof definitions[number]
export function caption(c:Command){return preferences().language==='en'?c.en:c.zh}
export function defaultKey(c:Command){return mac&&c.mac?c.mac:c.key}
export const binding=(c:Command)=>preferences().keys?.[c.id]??defaultKey(c)
export function present(key:string){
  return key.replace('Mod',mac?'⌘':'Ctrl').replace('ArrowLeft','←').replace('ArrowRight','→')
    .replace('Alt',mac?'⌥':'Alt').replace('Shift',mac?'⇧':'Shift').replace('+=','++')
}
export function hint(id:string){
  const command=commands.find(c=>c.id===id)
  return command?present(binding(command)):''
}
export function describeKey(e:KeyboardEvent){
  const parts=[]
  if(primary(e))parts.push('Mod')
  if(mac&&e.ctrlKey)parts.push('Ctrl')
  if(e.altKey)parts.push('Alt')
  if(e.shiftKey&&e.key!=='+')parts.push('Shift')
  let key=e.key
  if(/^Key[A-Z]$/.test(e.code)&&(!/^[a-zA-Z]$/.test(key)||e.altKey&&mac))key=e.code.slice(3)
  if(key==='+')key='='
  if(['Control','Alt','Meta','Shift','Dead','Process'].includes(key))return ''
  parts.push(key.length===1?key.toUpperCase():key)
  return parts.join('+')
}
export function syncHints(){
  for(const [id,action] of Object.entries({lock:'locked',source:'split',save:'save',focus:'focusMode',search:'find','agent-toggle':'agent',layout:'layout'})){
    const b=document.getElementById(id)
    if(!b)continue
    const key=hint(action)
    const name=(b.title||b.getAttribute('aria-label')||'').replace(/\s*\([^()]+\)$/,'')
    if(id==='focus'&&b.getAttribute('aria-pressed')==='true')continue
    b.title=name+(key?' ('+key+')':'')
    if(b.getAttribute('aria-label')?.includes('('))b.setAttribute('aria-label',b.title)
    const aria=key.replace('⌘','Meta').replace('Ctrl','Control').replace('⇧','Shift').replace('⌥','Alt')
    if(aria)b.setAttribute('aria-keyshortcuts',aria)
    else b.removeAttribute('aria-keyshortcuts')
  }
}
const controls=new Set(['search','lock','source','focus','larger','smaller','zoom','layout','agent-toggle'])
export function control(c:Command){return controls.has(c.scope)?document.getElementById(c.scope) as HTMLButtonElement|null:undefined}
type Run=(id:string,value?:unknown)=>void
export function execute(c:Command,run:Run){
  const button=control(c)
  if(button!==undefined){
    if(!button||button.disabled||button.hidden)return false
    button.click()
  }else run(c.id)
  return true
}
// Capture once per document. The system IME and modal controls always win.
// Keep native text editing, editor search and printing in their current context.
export function modalOpen(){
  return !!document.querySelector('dialog[open]')||Array.from(document.querySelectorAll('[role=dialog]:not([hidden])')).some(el=>el.checkVisibility())
}
export function installCommands(run:Run,shell=false){
  const byKey=new Map<string,Command>(),retired=new Set<string>()
  function rebuild(){
    byKey.clear()
    retired.clear()
    for(const c of commands){
      const key=binding(c)
      if(key)byKey.set(key,c)
      if(key!==defaultKey(c)&&defaultKey(c))retired.add(defaultKey(c))
    }
    syncHints()
  }
  rebuild()
  window.addEventListener('preferences-changed',rebuild)
  window.addEventListener('keydown',e=>{
    if(e.defaultPrevented||e.isComposing||e.keyCode===229||e.getModifierState('AltGraph')||
      (!mac&&e.metaKey)||document.body.matches('.printing'))return
    if(!primary(e)&&!e.altKey&&!(mac&&e.ctrlKey)&&!/^F[1-9]/.test(e.key))return
    const key=describeKey(e)
    const number=/^Mod\+[1-9]$/.test(key)
    const c=byKey.get(key)
    if(!number&&!c&&!retired.has(key))return
    if(modalOpen())return
    const target=e.target instanceof Element?e.target:undefined
    if(!shell&&target?.closest('#agent-panel,input,textarea,[contenteditable]')&&
      (c?.id==='find'&&target.closest('.cm-editor')||target.closest('#agent-panel')&&c&&controls.has(c.scope)||
      (c?.id==='backward'||c?.id==='forward')&&target.closest('input,textarea')))return
    if(!shell&&target?.closest('.cm-search,#findbar')&&key==='Mod+G')return
    e.preventDefault()
    e.stopImmediatePropagation()
    if(e.repeat&&!['zoomIn','zoomOut','next','previous'].includes(c?.id||''))return
    if(number)run('number',Number(key.at(-1)))
    else if(c){if(shell)run(c.id);else execute(c,run)}
  },true)
  window.addEventListener('mouseup',e=>{
    if((e.button===3||e.button===4)&&!modalOpen()){
      e.preventDefault()
      run(e.button===3?'backward':'forward')
    }
  },true)
}
