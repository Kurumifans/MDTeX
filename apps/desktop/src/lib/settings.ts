import {agentPicker,type Model} from './agentPicker'
import { changePreferences, preferences } from './preferences'
import { version } from '../../package.json'
import './settings.css'

const pages = {
  general: ['常规', 'M4 7h5m4 0h7M4 17h10m4 0h2M9 5v4h4V5zM14 15v4h4v-4z'],
  appearance: ['外观', 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 3v18M15 7v10M18 10v4'],
  layout: ['阅读与排版', 'M3 18 9 5l6 13M5 14h8M16 11h5m-5 4h5m-5 4h5'],
  editor: ['Markdown', 'M3 5h18v14H3zM6 15V9l3 3 3-3v6m5-6v6m-2-2 2 2 2-2'],
  agent: ['AI 助手', 'M4 4h16v13H9l-5 4zM8 9l3 2-3 2m5 0h3'],
  shortcuts: ['快捷键', 'M2 5h20v14H2zM6 9h1m4 0h1m4 0h1M6 12h1m4 0h1m4 0h1M8 15h8'],
  about: ['关于', 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 11v5m0-9v.5'],
}
export type Section = keyof typeof pages
export function openSettings(dialog: HTMLDialogElement, page: Section) {
  if(!dialog.open){
    const query=dialog.querySelector<HTMLInputElement>('.settings-search')
    if(query){query.value='';query.dispatchEvent(new Event('input'))}
  }
  if(page==='shortcuts')void import('../workbench/shortcuts').then(m=>m.shortcuts(dialog))
  if(page==='agent')dialog.dispatchEvent(new Event('load-models'))
  dialog.querySelector('h2')!.textContent = pages[page][0]
  for (const b of dialog.querySelectorAll<HTMLElement>('[data-section]'))
    b.setAttribute('aria-current', String(b.dataset.section === page))
  for (const pane of dialog.querySelectorAll<HTMLElement>('[data-page]'))
    pane.hidden = pane.dataset.page !== page
  dialog.querySelector('.pref-body')!.scrollTop = 0
}
export function setupSettings(dialog: HTMLDialogElement) {
  const top = dialog.querySelector('.appearance-top')!
  top.remove()
  const theme = document.createElement('div')
  theme.dataset.page = 'appearance'
  theme.append(...dialog.childNodes)
  const toggle = (key: string, label: string) =>
    `<div class="pref-row">${label}<button role="switch" aria-label="${label}" data-pref="${key}"><i></i></button></div>`
  dialog.innerHTML = `<div class="pref-side"><strong>设置</strong><input class="settings-search" type="search" placeholder="搜索设置" aria-label="搜索设置"><small id="pref-empty" hidden>没有匹配项</small>
    ${Object.entries(pages).map(([key,[label,icon]]) =>
      `<button data-section="${key}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icon}"/></svg>${label}</button>`).join('')}
    </div>
    <div class="pref-content"><div class="pref-body">
    <div data-page="general">
      ${toggle('restore','启动时恢复上次打开的文件')}
      ${toggle('remember','记忆阅读位置')}
      <label class="pref-row">默认新建格式<select aria-label="默认新建格式">
      <option value="current">跟随当前文档</option><option value="tex">LaTeX</option>
      <option value="markdown">Markdown</option><option value="txt">纯文本</option><option value="docx">Word 文档</option>
      </select></label>
      <div class="pref-row">文件关联<button class="pref-link" id="associations">${window.desk?.platform==='darwin'?'在访达中设置':window.desk?.platform==='linux'?'在文件管理器中设置':'Windows 默认应用'} ↗</button></div>
      <div class="pref-row">外部工具<button class="pref-link" id="md-tools">功能与依赖 ›</button></div>
      <div class="pref-row">工作区<button class="pref-link" id="md-workspaces">标签组、书签与迁移 ›</button></div>
      <button class="pref-link reset-general">恢复常规默认值</button>
    </div>
    <div data-page="layout" id="layout-options"><div class="pref-row">应用范围<button class="pref-link" id="md-profiles">全局、工作区与文稿 ›</button></div></div>
    <div data-page="editor">
      <label class="pref-row">编辑器语言<select id="md-language"><option value="zh">简体中文</option><option value="en">English</option></select></label>
      <label class="pref-row">显示效果<select id="md-effects"><option value="performance">性能优先</option><option value="quality">质量优先</option></select></label>
    </div>
    <div data-page="agent"><div class="pref-row">助手与连接<button class="pref-link" id="md-provider">Agent 与 API ›</button></div><div class="pref-row">Codex 默认模型与推理强度<button class="agent-chip" aria-haspopup="dialog" disabled>CLI 默认</button></div></div>
    <div data-page="shortcuts"><input class="key-filter" type="search" aria-label="搜索快捷键" placeholder="搜索命令或快捷键"><div class="no-match" hidden>没有匹配的快捷键</div><div class="shortcut-list"></div></div>
    <div data-page="about"><img src="./app-icon.png" width="74" height="74" alt=""><strong>MDTeX</strong><span>版本 ${version}</span></div>
    </div></div>`
  dialog.querySelector('.pref-content')!.prepend(top)
  dialog.querySelector('.pref-body')!.append(theme)
  for (const button of dialog.querySelectorAll<HTMLButtonElement>('[data-section]'))
    button.onclick = () => openSettings(dialog, button.dataset.section as Section)
  const search=dialog.querySelector<HTMLInputElement>('.settings-search')!
  const keywords={general:'文件 关联 迁移 书签 工具 依赖 恢复 tab',appearance:'字体 色彩 颜色 主题 配色 vscode',layout:'缩放 字体 模板 间距 宽度 工作区',agent:'cli codex chatgpt api pi antigravity claude 模型',shortcuts:'键位 命令 hotkey',editor:'语言 效果',about:'版本'}
  search.oninput=()=>{
    const q=search.value.trim().toLowerCase()
    let first:HTMLButtonElement|undefined,current=false
    for(const b of dialog.querySelectorAll<HTMLButtonElement>('[data-section]')){
      const id=b.dataset.section as Section
      const pane=dialog.querySelector<HTMLElement>('[data-page="'+id+'"]')
      b.hidden=!!q&&![pages[id][0],id,pane?.textContent,keywords[id]].join(' ').toLowerCase().includes(q)
      if(!b.hidden){
        first??=b
        if(b.getAttribute('aria-current')==='true')current=true
      }
    }
    dialog.querySelector<HTMLElement>('#pref-empty')!.hidden=!!first
    if(dialog.open&&first&&!current)openSettings(dialog,first.dataset.section as Section)
  }
  search.onkeydown=e=>{
    if(e.isComposing)return
    if(e.key==='Escape'&&search.value){e.preventDefault();e.stopPropagation();search.value='';search.dispatchEvent(new Event('input'))}
    if(e.key==='Enter')dialog.querySelector<HTMLButtonElement>('[data-section]:not([hidden])')?.click()
  }
  const select = dialog.querySelector('select')!
  select.onchange = () => changePreferences({ format: select.value })
  const language = dialog.querySelector<HTMLSelectElement>('#md-language')!
  const effects = dialog.querySelector<HTMLSelectElement>('#md-effects')!
  language.onchange = () => changePreferences({ language: language.value === 'en' ? 'en' : 'zh' })
  effects.onchange = () => changePreferences({ effects: effects.value === 'quality' ? 'quality' : 'performance' })
  const filter = dialog.querySelector<HTMLInputElement>('.key-filter')!
  filter.oninput = () => {
    const normalize = (value: string) => value.toLowerCase().replace(/\s/g, '')
    let found = false
    for (const row of dialog.querySelectorAll<HTMLElement>('[data-page=shortcuts] .pref-row')) {
      row.hidden = !normalize(row.textContent ?? '').includes(normalize(filter.value))
      if (!row.hidden) found = true
    }
    dialog.querySelector<HTMLElement>('.no-match')!.hidden = found
  }
  let models:Model[]=[]
  const chip=dialog.querySelector<HTMLButtonElement>('.agent-chip')!
  const picker=agentPicker(chip,true,(key,value)=>{
    if(key==='model'){
      const model=models.find(m=>m.id===value)
      changePreferences({agentModel:value,agentEffort:model?.defaultEffort||'',...(!model?.fast?{agentSpeed:''}:{})})
    }else if(key==='speed')changePreferences({agentSpeed:value})
    else changePreferences({agentEffort:value})
  })
  dialog.addEventListener('load-models',async()=>{
    models=await window.desk?.agentModels()??[]
    chip.disabled=!models.length
    refresh()
  })
  dialog.addEventListener('close',picker.close)
  const refresh = () => {
    const prefs = preferences()
    for (const button of dialog.querySelectorAll<HTMLButtonElement>('[data-pref]')) {
      const key = button.dataset.pref as 'restore' | 'remember'
      button.setAttribute('aria-checked', String(prefs[key]))
      button.onclick = () => changePreferences({ [key]: !prefs[key] })
    }
    picker.update({models,speed:prefs.agentSpeed,model:prefs.agentModel,effort:prefs.agentEffort})
    language.value = prefs.language
    effects.value = prefs.effects
    select.value = prefs.format
  }
  dialog.querySelector<HTMLButtonElement>('.reset-general')!.onclick = () =>
    changePreferences({ restore: true, remember: true, format: 'current' })
  dialog.querySelector<HTMLButtonElement>('#md-workspaces')!.onclick=()=>{dialog.close();window.desk?.send('library')}
  dialog.querySelector<HTMLButtonElement>('#md-profiles')!.onclick=()=>{dialog.close();window.desk?.send('profiles')}
  dialog.querySelector<HTMLButtonElement>('#md-tools')!.onclick=()=>{dialog.close();window.desk?.send('dependencies')}
  dialog.querySelector<HTMLButtonElement>('#md-provider')!.onclick=()=>{dialog.close();void import('../workbench/providers').then(m=>m.providers())}
  dialog.querySelector<HTMLButtonElement>('#associations')!.onclick = () => window.desk?.send('associations')
  window.addEventListener('preferences-changed', refresh)
  refresh()
}
