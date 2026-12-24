import { recordOrigin, readingPosition, resumeReading } from './lib/readingPosition'
import { installCommands,commands,execute } from './lib/commands'
import { installMenus } from './lib/menus'

export type AgentTab = { key: string; dirty: boolean; name: string; pending?:number; reviewedFiles?:number; conflict?:boolean; agentOpen: boolean; agentWidth?: number }
export type PaneState = {
  items: { id: string; name: string; path?: string | null; token?: string; dirty: boolean; locked?:boolean; review?:import('./lib/reviewSlot').ReviewInfo; saving?:boolean }[]
  active: string
}
declare global {
  interface Window {
    desk?: {
      preparing?: boolean
      work(req:import('./workbench/ui').CommandRequest):Promise<unknown>
      platform:string
      onWork(fn:(msg:{page:import('./workbench/ui').Page;key?:string})=>void):void
      agentModels():Promise<import('./lib/agentPicker').Model[]>
      subscribe(key:string):void
      progress(fn:(event:{key:string;id:string;status:string;delta:string;offset:number;done?:boolean})=>void):()=>void
      dependencyProgress(fn:(event:{id:string;name:string;phase:string;received:number;total:number;percent:number|null;done?:boolean;message?:string})=>void):()=>void
      agentTab(fn:(tab: AgentTab|null)=>void):()=>void
      agent(action:string,data:unknown):Promise<unknown>
      preferences(
        patch?: Partial<import('./lib/preferences').Prefs>,
      ): import('./lib/preferences').Prefs | null
      onMenu(
        fn: (
          kind: string,
          x: number,
          count: number,
          tab?: {
            key: string
            saved: boolean
            active: boolean
            hasRight: boolean
            conversions?: string[]
          },
        ) => void,
      ): void
      send(action: string, data?: unknown): void
      publish(state: PaneState): void
      listen(handler: (action: string, value: string) => Promise<PaneState>): () => void
    }
  }
}
const bridge = window.desk
export const desk: Window['desk'] = bridge && {
  ...bridge,
  listen(handler) {
    let alive=true
    const report=()=>{void handler('metadata','').then(state=>{if(alive)bridge.publish(state)}).catch(()=>{})}
    window.addEventListener('mdtex-review-changed',report)
    const stop=bridge.listen(async (action, value) => {
      // Position commands must not publish old tab state while an editor is
      // finishing its own debounced update.
      if (action==='closePlan'){
        const {closePlan}=await import('./workbench/changes')
        return {items:[],active:'',plan:await closePlan(JSON.parse(value))}
      }
      if (action === 'agentReload') {
        const state=await handler('snapshot','')
        const row=state.items.find(t=>String(t.id)===String(value))
        if(!row||row.dirty)return state
        resumeReading()
        return handler('close',value)
      }
      if (action === 'agentLine'||action==='agentPeek'||action==='agentBack') {
        const {citation,back}=await import('./lib/citation')
        const preview=action==='agentBack'?back(JSON.parse(value)):await citation(action,JSON.parse(value))
        return { items: [], active: '', preview }
      }
      if (action === 'position') return { items: [], active: '', position: readingPosition() }
      if (action === 'resume') {
        resumeReading(JSON.parse(value))
        return { items: [], active: '' }
      }
      if (['open', 'select', 'new', 'close'].includes(action)) resumeReading()
      return handler(action, value)
    })
    return ()=>{alive=false;stop();window.removeEventListener('mdtex-review-changed',report)}
  },
}
if (desk) {
  document.documentElement.classList.add('pane')
  installMenus()
  installCommands(desk.send)
  window.addEventListener('keydown', e=>{
    if(!e.isComposing&&e.keyCode!==229&&e.key==='Enter'&&e.target instanceof Element&&e.target.closest('.cm-search,#findbar'))recordOrigin()
  },true)
  window.addEventListener('click',e=>{
    if(e.target instanceof Element&&e.target.closest('.cm-search button[name=next],.cm-search button[name=prev],#prevMatch,#nextMatch'))recordOrigin()
  },true)
  desk.onWork?.(({page,key})=>{
    if(page==='settings'||page==='about'||page==='shortcuts')
      void import('./lib/appearance').then(m=>m.showSettings(page==='settings'?'general':page))
    if(['quick','palette','outline','objects','line'].includes(page))
      void import('./workbench/palette').then(m=>m.palette(page))
    if(page==='control'){
      const c=commands.find(c=>c.id===key)
      if(c)execute(c,desk!.send)
    }
    if(page==='library'||page==='bookmark'||page==='bookmarks'||page==='profiles')
      void import('./workbench/library').then(m=>m.library(page))
    if(page==='dependencies')void import('./workbench/dependencies').then(m=>m.dependencies())
    if(page==='changes')void import('./workbench/changes').then(m=>m.changes(key))
  })
}

// Keep warnings visible. Only retire a successful save that is still current.
const confirmations = new WeakMap<HTMLElement, number>()
export function confirmSave(node: HTMLElement, message: string) {
  window.clearTimeout(confirmations.get(node))
  node.textContent = message
  confirmations.set(
    node,
    window.setTimeout(() => {
      if (node.textContent === message) node.textContent = ''
      confirmations.delete(node)
    }, 2000),
  )
}
