import { hint,syncHints,primary } from './commands'
// OpenAI mark from Simple Icons 13.21.0
import knot from './openai.svg?raw'
import buttons from './documentTools.html?raw'
import settings from './typeset.html?raw'
import { dismissMenus } from './menus'
import { showSettings, quickTheme } from './appearance'
import { changePreferences, defaultLayout, preferences } from './preferences'
import './documentBar.css'

const id = (key: string) => document.getElementById(key)!
type Actions = {
  save(): void
  lock(): void
  search(): void
  measure(): void
  zoom?(scale: number): void
  source?(): void
}

export function paintLock(locked: boolean) {
  const button = id('lock')
  button.setAttribute('aria-pressed', String(locked))
  button.title = (locked ? '解除只读锁定' : '锁定为只读') + ' ('+hint('locked')+')'
  button.querySelector('path')!.setAttribute('d', locked
    ? 'M7 10V7a5 5 0 0 1 10 0v3M12 14.5v2'
    : 'M7 10V7a5 5 0 0 1 10 0M12 14.5v2')
}

export function paintSource(source: boolean) {
  const button = id('source')
  button.setAttribute('aria-pressed', String(source))
  button.title = (source ? '返回正文' : '源码与实时预览')+' ('+hint('split')+')'
  button.setAttribute('aria-label', button.title)
}

// All four editors share the same controls. The document engine owns the
// content, permission checks, and save behavior for the active tab.
export function installBar(page: HTMLElement, actions: Actions) {
  const host = document.querySelector<HTMLElement>('.document-tools')!
  host.innerHTML = buttons
  id('layout-options').insertAdjacentHTML('beforeend', settings)
  const panel = id('typeset')
  const layout = id('layout')
  const focus = id('focus')
  const events = new AbortController()
  const signal = events.signal
  if (actions.source) {
    host.insertAdjacentHTML('afterbegin', '<button id="source" aria-label="源码与实时预览 (F7)" title="源码与实时预览 (F7)" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM12 4v16M8 9l-3 3 3 3m7-5h4m-4 4h3"/></svg></button>')
    id('source').onclick = () => { dismissMenus(); actions.source?.() }
    id('lock').hidden = id('save').hidden = false
  }
  id('save').onclick = () => { dismissMenus(); actions.save() }
  id('lock').onclick = () => { dismissMenus(); actions.lock() }
  id('theme').onclick = () => { dismissMenus(); quickTheme(id('theme')) }
  id('search').onclick = () => { dismissMenus(); actions.search() }
  const agent = document.createElement('button')
  agent.id = 'agent-toggle'
  agent.title = 'AI 助手'
  agent.setAttribute('aria-label', agent.title)
  agent.hidden = true
  agent.innerHTML = knot
  host.insertBefore(agent,id('theme'))
  let tab: import('../desk').AgentTab|null = null
  let agentPanel: ReturnType<typeof import('./agentPanel').sidebar> | undefined
  async function loadPanel(key: string) {
    const module = await import('./agentPanel')
    if (signal.aborted || tab?.key !== key) return
    return agentPanel ??= module.sidebar(agent)
  }
  agent.onclick = async () => {
    dismissMenus()
    if (!tab) return
    const panel = await loadPanel(tab.key)
    if (panel && tab) panel.toggle(tab)
  }
  window.addEventListener('tex-diagnostic-question',async event=>{
    const value=(event as CustomEvent<string>).detail
    if(!tab||typeof value!=='string')return
    const panel=await loadPanel(tab.key)
    if(!panel||!tab)return
    if(!tab.agentOpen)panel.toggle(tab)
    panel.compose(value)
  },{signal})
  const unsubscribe = window.desk?.agentTab(next=>{
    tab=next
    document.documentElement.classList.toggle('review-multiple',(next?.reviewedFiles||0)>1)
    agent.hidden=!tab
    if (agentPanel) agentPanel.activate(tab)
    else if (next?.agentOpen) void loadPanel(next.key).then(panel=>panel?.activate(tab))
  })
  signal.addEventListener('abort',()=>{unsubscribe?.();agentPanel?.destroy()})
  const groups = Array.from(panel.querySelectorAll<HTMLElement>('[data-option]'))
  const zoom = (value: number) => changePreferences({ zoom: Math.max(60, Math.min(240, value)) })
  for (const group of groups) {
    const key = group.dataset.option!
    group.querySelectorAll('button').forEach((button, i) => {
      button.onclick = () => changePreferences({ [key]: i })
    })
  }
  function refresh() {
    const prefs = preferences()
    for (const group of groups) {
      const key = group.dataset.option as 'face' | 'width' | 'space'
      page.dataset[key] = String(prefs[key])
      group.querySelectorAll('button').forEach((button, i) =>
        button.setAttribute('aria-pressed', String(i === prefs[key])))
    }
    id('zoom').textContent = prefs.zoom + '%'
    if (actions.zoom) actions.zoom(prefs.zoom)
    else page.style.setProperty('--paper-scale', String(prefs.zoom / 100))
    actions.measure()
  }
  window.addEventListener('preferences-changed', refresh, { signal })
  refresh()
  id('defaults').onclick = () => changePreferences(defaultLayout)
  id('zoom').onclick = () => zoom(100)
  id('smaller').onclick = () => zoom(preferences().zoom - 10)
  id('larger').onclick = () => zoom(preferences().zoom + 10)
  layout.onclick = () => showSettings('layout')
  focus.onclick = () => {
    dismissMenus()
    const on = document.body.classList.toggle('focus')
    focus.setAttribute('aria-pressed', String(on))
    focus.title = on ? '退出专注模式 (Esc)' : '专注模式 ('+hint('focusMode')+')'
    actions.measure()
  }
  syncHints()
  window.addEventListener('keydown', e => {
    if (e.isComposing || e.defaultPrevented || document.querySelector('dialog[open]') ||
        document.body.matches('.landing,.printing')) return
    if (e.key === 'Escape') {
      if (!document.querySelector('#findbar:not([hidden]),.cm-search,.action-menu,[role=dialog]') &&
               document.body.classList.contains('focus')) focus.click()
      return
    }
    if(window.desk)return
    if (e.key === 'F7' && actions.source) {
      e.preventDefault()
      if (!e.repeat) id('source').click()
      return
    }
    if (e.key === 'F8') { e.preventDefault(); focus.click(); return }
    if (!primary(e) || e.altKey) return
    const key = e.key.toLowerCase()
    if (key === 'f' && !e.shiftKey && actions.source && !document.activeElement?.closest('.cm-editor')) {
      e.preventDefault()
      id('search').click()
      return
    }
    const shortcuts: Record<string,string> = { e: 'lock', '=': 'larger', '+': 'larger', '-': 'smaller', '0': 'zoom' }
    const target = shortcuts[key]
    if (!target || id(target).hidden) return
    e.preventDefault()
    e.stopPropagation()
    if (key !== 'e' || !e.repeat) id(target).click()
  }, { signal, capture: true })
  return () => {
    events.abort()
    host.replaceChildren()
    panel.remove()
  }
}
