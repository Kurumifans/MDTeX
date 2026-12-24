import {preferences} from '../lib/preferences'
import {dismissMenus} from '../lib/menus'
import './workbench.css'
export type Page='control'|'settings'|'shortcuts'|'about'|'bookmark'|'changes'|'quick'|'palette'|'outline'|'objects'|'line'|'dependencies'|'library'|'profiles'|'bookmarks'
export type Tab={key:string;name:string;file?:string;active:boolean;type:string;dirty:boolean;pending?:number;locked?:boolean;conflict?:boolean;saving?:boolean;reason?:string}
export type CommandRequest=
  | {op:'documents'|'reviews'|'tools'|'library'|'formats'|'cancelSearch'}
  | {op:'dependencies'}
  | {op:'providers';data?:object}
  | {op:'providerModels';data:{id:string;url?:string;api?:string;key?:string}}
  | {op:'compare';key:string}
  | {op:'conflict';key:string;mode:'copy'|'reload';version:string}
  | {op:'decision';key:string;action:'jump'|'accept'|'reject';version:string;id:string;task:string}
  | {op:'batch';action:'save'|'accept'|'reject'|'undo';targets:{key:string;version:string}[];task?:string}
  | {op:'tool';name:string;mode:'choose'|'reset'|'test'}
  | {op:'dependencyRepair';kind:'application'|'tool';name?:string;source?:'builtin'|'choose';sourcePath?:string}
  | {op:'dependencyInstall';name:string;installRoot?:string}
  | {op:'dependencyInstallLocation'}
  | {op:'dependencyOpenFolder';name:string}
  | {op:'dependencyUninstall';name:string}
  | {op:'dependencyInstallCancel';installId:string}
  | {op:'navigate';key:string;target?:object}
  | {op:'recent';key:string}
  | {op:'project';query:string;content?:boolean}
  | {op:'projectOpen';ticket:string}
  | {op:'manage';action:string;data?:unknown}
export async function request<T=void>(req:CommandRequest):Promise<T>{
  if(!window.desk)throw Error('工作台不可用')
  const value=await window.desk.work(req)
  if(value&&typeof value==='object'&&'error' in value)throw Error(String(value.error))
  return value as T
}
export const tr=(zh:string,en:string)=>preferences().language==='en'?en:zh
export function el<K extends keyof HTMLElementTagNameMap>(tag:K,cls='',text=''){
  const node=document.createElement(tag)
  if(cls)node.className=cls
  if(text)node.textContent=text
  return node
}
export function btn(text:string,run:()=>unknown,cls=''){
  const button=el('button',cls,text)
  button.type='button'
  button.onclick=()=>{void run()}
  return button
}
let active:HTMLDialogElement|undefined
export function frame(title:string,kind=''){
  active?.close()
  dismissMenus()
  const box=el('dialog','wb '+kind)
  box.id='mdtex-workbench'
  active=box
  box.setAttribute('aria-label',title)
  const header=el('div','wb-head'),body=el('div','wb-body'),footer=el('div','wb-foot')
  const close=()=>box.close()
  const x=btn('×',close,'wb-x')
  x.title=tr('关闭','Close')
  x.setAttribute('aria-label',x.title)
  header.append(el('strong','',title),x)
  const note=el('div','wb-note')
  note.setAttribute('role','status')
  const warn=(e:unknown)=>{note.textContent=e instanceof Error?e.message:String(e)}
  const guard=async(fn:()=>unknown)=>{
    if(box.hasAttribute('aria-busy'))return
    box.setAttribute('aria-busy','true')
    try{await fn()}catch(e){warn(e)}
    finally{box.removeAttribute('aria-busy')}
  }
  box.append(header,body,note,footer)
  box.addEventListener('cancel',e=>{if(box.hasAttribute('aria-busy'))e.preventDefault()})
  box.addEventListener('keydown',e=>e.stopPropagation())
  const deactivate=()=>{if(!box.hasAttribute('aria-busy'))box.close()}
  window.addEventListener('desk-deactivate',deactivate)
  box.addEventListener('close',()=>{
    window.removeEventListener('desk-deactivate',deactivate)
    if(active===box)active=undefined
    box.remove()
  },{once:true})
  box.onpointerdown=e=>{
    const r=box.getBoundingClientRect()
    if(e.target===box&&(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom))deactivate()
  }
  document.body.append(box)
  box.showModal()
  return {box,body,header,footer,note,guard,warn,close}
}
export type Frame=ReturnType<typeof frame>
