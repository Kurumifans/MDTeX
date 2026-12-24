import { installCommands, hint } from './lib/commands'
import { initAppearance } from './lib/appearance'
import { fileIcon } from './lib/fileIcon'
import './desktop.css'
type Tab = { key: string; file?: string; name: string; type: string; dirty: boolean; active: boolean; pending?:number; locked?:boolean; conflict?:boolean; saving?:boolean }
declare global {
  interface Window {
    desktop: {
      platform:string
      menuState: (fn: (id: string) => void) => void
      run: (action: string, data?: unknown) => void
      update: (listener: (model: { tabs: Tab[]; max: boolean }) => void) => void
    }
  }
}
if (document.getElementById('shell')) installDesktop()
export function installDesktop() {
  if (!document.querySelector('#bar')) initAppearance()
  const { run, update } = window.desktop
  document.getElementById('shell')!.dataset.platform=window.desktop.platform
  function hintOpen(){
    const open=document.querySelector<HTMLButtonElement>('#shell [data-act=open]')!
    open.title='打开文件 ('+hint('open')+')'
    open.setAttribute('aria-label',open.title)
  }
  hintOpen()
  window.addEventListener('preferences-changed',hintOpen)
  const list = document.querySelector<HTMLElement>('#documents')!
  const max = document.querySelector<HTMLButtonElement>('[data-act=max]')!
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-act]')) {
    b.setAttribute('aria-label', b.title)
    const action = b.dataset.act!
    if (action === 'menu' || action === 'newMenu') {
      b.setAttribute('aria-haspopup', 'menu')
      b.setAttribute('aria-expanded', 'false')
      b.onclick = () => run(action, b.getBoundingClientRect().left)
    } else b.onclick = () => run(action)
  }
  window.desktop.menuState((id) => {
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-act][aria-haspopup="menu"]')) {
      b.setAttribute('aria-expanded', String(id === (b.dataset.act === 'menu' ? 'main-menu' : 'new-menu')))
    }
  })
  document.getElementById('shell')!.addEventListener('pointerdown', (e) => {
    if (e.target instanceof Element && !e.target.closest('[data-act]')) run('dismiss')
  })
  let dragging = ''
  let selected = ''
  const move = (before?: string) => {
    if (dragging) run('move', { key: dragging, before })
    dragging = ''
  }
  list.onwheel = (e) => {
    if (e.deltaY) {
      list.scrollLeft += e.deltaY
      e.preventDefault()
    }
  }
  const back = document.querySelector<HTMLButtonElement>('#back')!
  const forward = document.querySelector<HTMLButtonElement>('#forward')!
  function edges() {
    back.disabled = list.scrollLeft < 1
    forward.disabled = list.scrollWidth - list.clientWidth - list.scrollLeft < 1
  }
  function fit() {
    const extra = back.hidden ? 0 : 2 * (back.offsetWidth + 5)
    const hide = list.scrollWidth <= list.clientWidth + extra
    if (back.hidden !== hide) back.hidden = forward.hidden = hide
    edges()
  }
  const reveal = () => list.querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  window.addEventListener('resize', () => {
    fit()
    reveal()
  })
  list.onscroll = edges
  back.onclick = () => list.scrollBy({ left: -list.clientWidth * 0.7, behavior: 'smooth' })
  forward.onclick = () => list.scrollBy({ left: list.clientWidth * 0.7, behavior: 'smooth' })
  function row(tab: Tab) {
    const div = document.createElement('div')
    div.className = 'doc'
    div.draggable = true
    div.dataset.key = tab.key
    div.onmouseenter = (e) => {
      if (!e.altKey) run('hover', tab.key)
    }
    div.onmousedown = (e) => {
      if (e.button === 2 || (e.button === 0 && e.altKey)) e.preventDefault()
    }
    div.oncontextmenu = (e) => {
      e.preventDefault()
      const rect = div.getBoundingClientRect()
      const x = e.clientX || rect.left
      run('tabMenu', { key: tab.key, x: Math.max(rect.left, x - 16) })
    }
    // Capture first so Alt+click on the close glyph can't discard a tab.
    div.addEventListener(
      'click',
      (e) => {
        if (e.button !== 0 || !e.altKey) return
        e.preventDefault()
        e.stopPropagation()
        run('revealTab', tab.key)
      },
      true,
    )
    div.onmouseleave = () => run('hover', '')
    div.ondragstart = (e) => {
      dragging = tab.key
      e.dataTransfer!.setData('application/x-mdtex-tab', tab.key)
    }
    div.ondragend = () => {
      dragging = ''
      list.querySelector('.before')?.classList.remove('before')
    }
    div.ondragover = (e) => {
      if (dragging) {
        e.preventDefault()
        div.classList.add('before')
      }
    }
    div.ondragleave = () => div.classList.remove('before')
    div.ondrop = (e) => {
      div.classList.remove('before')
      if (dragging) {
        e.stopPropagation()
        e.preventDefault()
        move(tab.key)
      }
    }
    const select = document.createElement('button')
    select.className = 'select'
    select.setAttribute('role', 'tab')
    select.setAttribute('aria-haspopup', 'menu')
    select.title = tab.file || tab.name
    select.onclick = () => run('select', tab.key)
    const name = document.createElement('span')
    name.textContent = tab.name
    select.append(fileIcon(tab.type), name)
    const status=document.createElement('button')
    status.className='tab-status'
    status.hidden=true
    status.onclick=()=>run('changes',tab.key)
    const close = document.createElement('button')
    close.className = 'close'
    close.innerHTML = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6"/><circle cx="6" cy="6" r="2.75"/></svg>'
    close.setAttribute('aria-label', '关闭 ' + tab.name)
    close.onclick = () => run('close', tab.key)
    div.onauxclick = (e) => {
      if (e.button === 1) close.click()
    }
    div.append(select,status,close)
    return div
  }
  update(({ tabs, max: restoring }) => {
    max.classList.toggle('restoring', restoring)
    max.title = restoring ? '还原' : '最大化'
    max.setAttribute('aria-label', max.title)
    const nodes = new Map(
      Array.from(list.children, (c) => [(c as HTMLElement).dataset.key, c as HTMLElement]),
    )
    for (const [i, tab] of tabs.entries()) {
      const old = nodes.get(tab.key)
      const div = old?.dataset.name === tab.name ? old : row(tab)
      nodes.delete(tab.key)
      if (old && old !== div) old.remove()
      div.dataset.name = tab.name
      div.classList.toggle('active', tab.active)
      div.classList.toggle('dirty', tab.dirty)
      const select = div.querySelector('button')!
      select.setAttribute('aria-selected', String(tab.active))
      const status=div.querySelector<HTMLButtonElement>('.tab-status')!
      const description=[tab.conflict?'磁盘版本已变化':'',tab.pending?tab.pending+' 处待审阅':'',tab.locked?'只读':'',tab.saving?'正在保存':tab.dirty?'未保存':''].filter(Boolean)
      status.hidden=!tab.pending&&!tab.conflict
      status.classList.toggle('conflict',!!tab.conflict)
      const badge=(tab.conflict?'!':'')+(tab.pending||'')
      if(status.textContent!==badge)status.textContent=badge
      status.title=description.join(' · ')+'，查看修改'
      status.setAttribute('aria-label',tab.name+'，'+status.title)
      select.setAttribute('aria-label', [...description,tab.name].join(' · '))
      select.title = [...description,tab.file||tab.name].join(' · ')
      if (tab.active && tab.file) select.setAttribute('aria-keyshortcuts', window.desktop.platform==='darwin'?'Meta+Alt+E':'Control+Alt+E')
      else select.removeAttribute('aria-keyshortcuts')
      const close = div.querySelector<HTMLButtonElement>('.close')!
      close.title = (tab.dirty ? '尚未保存 · ' : '') + '关闭标签 ('+hint('close')+')'
      if (list.children[i] !== div) list.insertBefore(div, list.children[i] ?? null)
    }
    nodes.forEach((d) => d.remove())
    const active = tabs.find((t) => t.active)?.key ?? ''
    fit()
    if (selected !== active) reveal()
    selected = active
  })
  document.addEventListener('drop', () => move())
  if (!window.desk) installCommands(run,true)
}
