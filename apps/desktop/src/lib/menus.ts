import {hint,mac} from './commands'
import { controlIcon } from './controlIcon'
import { showSettings } from './appearance'
import './menus.css'
import { fileIcon } from './fileIcon'

const icons = {
  linkImage: 'M9 15l6-6M10 8l3-3a4.25 4.25 0 0 1 6 6l-3 3M14 16l-3 3a4.25 4.25 0 0 1-6-6l3-3',
  viewImage: 'M4 3h16v18H4zM4 16l5-6 5 6 2-3 4 5M14 8h1',
  resize: 'M4 10V4h6M4 4l6 6M20 14v6h-6m6 0-6-6',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
  external: 'M14 4h6v6m0-6-10 10M10 5H4v15h15v-6',
  move: 'M12 4H4v16h16v-8M10 14l1-4 7-7 3 3-7 7Z',
  syntax: 'M7 6l-6 6 6 6m10-12 6 6-6 6M14 3l-4 18',
  remove: 'M3 6h18M6 6l1 15h10l1-15M9 6V3h6v3m-5 4v7m4-7v7',
  convert: 'M4 7h16l-4-4M20 17H4l4 4M4 7v4m16 6v-4',
  bookmark: 'M6 4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17l-6-4-6 4Z',
  back: 'M15 5l-7 7 7 7',
  forward: 'M9 5l7 7-7 7',
  scroll: 'M5 3h14M5 21h14M5 7h14v10H5Z',
  single: 'M5 3h14v18H5Z',
  pages: 'M3 5h18v14H3zM12 5v14',
  problems: 'M12 3 1.8 21h20.4L12 3ZM12 9v5m0 3v.4',
  proof: 'M5 3h10l4 4v14H5ZM9 10l5 3-5 3Z',
  tools: 'M5 5h14M5 12h14M5 19h14M9 3v4M15 10v4M9 17v4',
  print: 'M7 8V3h10v5M6 17H3v-7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v7h-3M7 14h10v7H7zM17 11h1',
  library: 'M4 4v16M8 4v16m4-16v16m3-15 5 14',
  about: 'M12 11v6m0-10v.5M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',
  export: 'M12 15V3m-5 5 5-5 5 5M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7',
  revealTab: 'M3 18V5a1 1 0 0 1 1-1h5l3 3h7a2 2 0 0 1 2 2v1M3 19l2.5-8H22l-2.5 8H3Z',
  copyPath:
    'M9 8h10a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1ZM5 16H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1',
  closeRight: 'M4 5v14M9 5h12v14H9zM13 10l4 4m0-4-4 4',
  close: 'M6 6l12 12M18 6 6 18',
  others: 'M6 8H4v12h12v-2M8 4h12v12H8ZM12 8l4 4m0-4-4 4',
  theme: 'M12 3a9 9 0 1 0 9 9 9 9 0 0 0-9-9Zm0 0v18',
  saveAs: 'M10 21H4V3h11l4 4v2M8 3v6h7V3M13 18l7-7 2 2-7 7-3 1Z',
}
type Format = 'tex' | 'markdown' | 'txt' | 'docx'
export type Item = [
  icon: keyof typeof icons | Format,
  label: string,
  hint: string,
  run: (() => void) | null,
  checked?: boolean,
]
type Trigger = HTMLElement | number
let current:
  | { sub?: HTMLElement; panel: HTMLElement; trigger: Trigger; owner: string; previous: Element | null }
  | undefined

// Titlebar and document menus are rendered in the same WebContentsView.
export function dismissMenus() {
  window.dispatchEvent(new Event('mdtex-dismiss'))
}
function close(restore = false) {
  if (!current) return
  const { panel, trigger, previous } = current
  current.sub?.remove()
  current = undefined
  panel.remove()
  if (typeof trigger !== 'number') trigger.setAttribute('aria-expanded', 'false')
  else window.desk?.send('menuState', '')
  if (restore) {
    const target = typeof trigger === 'number' ? previous : trigger
    if (target instanceof HTMLElement && target.isConnected) target.focus({ preventScroll: true })
  }
}
function menuIcon(icon: Item[0]) {
  if (!Object.hasOwn(icons, icon)) return fileIcon(icon)
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS(svg.namespaceURI, 'path')
  path.setAttribute('d', icons[icon as keyof typeof icons])
  svg.append(path)
  return svg
}

export function toggleMenu(owner: string, label: string, trigger: Trigger, groups: Item[][]) {
  const closing = owner !== 'tab-menu' && owner !== 'image-menu' && current?.owner === owner
  dismissMenus()
  if (
    closing ||
    document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]:not(#application-menu)')
  )
    return
  const panel = document.createElement('div')
  panel.id = owner
  panel.className = 'action-menu'
  panel.setAttribute('role', 'menu')
  panel.setAttribute('aria-label', label)
  current = { panel, trigger, owner, previous: document.activeElement }
  for (const group of groups) {
    if (!group.length) continue
    if (panel.childElementCount) {
      const rule = document.createElement('hr')
      rule.setAttribute('role', 'separator')
      panel.append(rule)
    }
    for (const [icon, name, hint, run, checked] of group) {
      const button = document.createElement('button')
      button.type = 'button'
      button.tabIndex = -1
      button.setAttribute('role', checked === undefined ? 'menuitem' : 'menuitemcheckbox')
      if (checked !== undefined) button.setAttribute('aria-checked', String(checked))
      button.dataset.item = icon
      const text = document.createElement('span')
      text.textContent = name
      const shortcut = document.createElement('kbd')
      if (checked === undefined) shortcut.textContent = mac?hint.replace(/Ctrl/g,'⌘'):hint
      else if (checked) shortcut.append(controlIcon('check'))
      button.append(menuIcon(icon), text, shortcut)
      button.disabled = !run
      if (run) {
        button.onclick = () => {
          close(true)
          run()
        }
      }
      panel.append(button)
    }
  }
  document.body.append(panel)
  let left = 0,
    top = document.getElementById('shell') ? 50 : 4
  if (typeof trigger === 'number') {
    left = trigger
    window.desk?.send('menuState', owner)
  } else {
    const rect = trigger.getBoundingClientRect()
    left = rect.left
    top = rect.bottom + 7
    if (top + panel.offsetHeight > innerHeight - 8) top = rect.top - panel.offsetHeight - 7
    trigger.setAttribute('aria-expanded', 'true')
  }
  panel.style.left = Math.max(8, Math.min(left, innerWidth - panel.offsetWidth - 8)) + 'px'
  panel.style.top = Math.max(4, Math.min(top, innerHeight - panel.offsetHeight - 6)) + 'px'
  panel.querySelector<HTMLButtonElement>('button:enabled')?.focus({ preventScroll: true })
}
const documents: [Format, string, string, string][] = [
  ['tex', 'LaTeX', '.tex', 'newTex'],
  ['markdown', 'Markdown', '.md', 'newMarkdown'],
  ['txt', '纯文本', '.txt', 'newText'],
  ['docx', 'Word 文档', '.docx', 'newWord'],
]
export function documentMenu(trigger: HTMLElement, saveAs: () => void, extra: Item[], copyLabel = '另存为…') {
  toggleMenu('filemenu', '文档菜单', trigger, [[['saveAs', copyLabel, hint('saveAs'), saveAs]], extra])
}

export function newMenu(trigger: Trigger) {
  const items: Item[] = documents.map(([type, label, ext, action]) => [
    type,
    label,
    ext,
    () => window.desk?.send(action),
  ])
  toggleMenu('new-menu', '新建文稿', trigger, [items])
}
const targets: Record<string, [string, string, string]> = {
  md: ['md', 'Markdown', '.md'],
  txt: ['txt', '纯文本', '.txt'],
  docx: ['docx', 'Word 文档', '.docx'],
  epub: ['epub', 'EPUB 电子书', '.epub'],
  azw3: ['epub', 'Kindle 电子书', '.azw3'],
  pdf: ['print', 'PDF 文档', '.pdf'],
}
function attachConversions(key: string, formats: string[]) {
  attachSubmenu(
    'convert',
    '转换为',
    formats.map((fmt) => {
      const [icon, name, ext] = targets[fmt]
      return [icon as Item[0], name, ext, () => window.desk?.send('convert', { key, format: fmt })]
    }),
    formats,
  )
}

export function imageMenu(x: number, y: number, groups: Item[][], children: Record<string, Item[]>) {
  toggleMenu('image-menu', '图片', x, groups)
  if (current?.owner !== 'image-menu') return
  const panel = current.panel
  panel.style.top = Math.max(6, Math.min(y, innerHeight - panel.offsetHeight - 6)) + 'px'
  for (const [key, items] of Object.entries(children)) attachSubmenu(key, '图片', items)
}
function attachSubmenu(item: string, label: string, items: Item[], formats?: string[]) {
  const panel = current?.panel
  const trigger = panel?.querySelector<HTMLButtonElement>('[data-item="' + item + '"]')
  if (!panel || !trigger) return
  trigger.setAttribute('aria-haspopup', 'menu')
  trigger.setAttribute('aria-expanded', 'false')
  trigger.querySelector('kbd')!.replaceChildren(menuIcon('forward'))
  function show(focus: boolean) {
    if (!current || panel !== current.panel || !trigger) return
    if (current.sub && trigger.getAttribute('aria-expanded') !== 'true') {
      current.sub.remove()
      current.sub = undefined
      panel?.querySelector('[aria-expanded=true]')?.setAttribute('aria-expanded', 'false')
    }
    if (!current.sub) {
      const box = document.createElement('div')
      box.className = 'action-menu'
      box.id = item + '-menu'
      box.setAttribute('role', 'menu')
      box.setAttribute('aria-label', label)
      for (const [index, [icon, name, ext, run, checked]] of items.entries()) {
        const b = document.createElement('button')
        b.type = 'button'
        b.tabIndex = -1
        if (formats) b.dataset.format = formats[index]
        b.disabled = !run
        b.setAttribute('role', checked === undefined ? 'menuitem' : 'menuitemcheckbox')
        if (checked !== undefined) b.setAttribute('aria-checked', String(checked))
        const title = document.createElement('span'),
          hint = document.createElement('kbd')
        title.textContent = name
        if (checked) hint.append(controlIcon('check'))
        else hint.textContent = ext
        b.append(menuIcon(icon as Item[0]), title, hint)
        b.onclick = () => {
          close(true)
          run?.()
        }
        box.append(b)
      }
      current.sub = box
      document.body.append(box)
      const r = trigger.getBoundingClientRect(),
        bounds = panel.getBoundingClientRect()
      const x =
        bounds.right + box.offsetWidth + 6 < innerWidth ? bounds.right - 2 : bounds.left - box.offsetWidth + 2
      box.style.left = Math.max(6, x) + 'px'
      box.style.top = Math.max(4, Math.min(r.top - 6, innerHeight - box.offsetHeight - 6)) + 'px'
      trigger.setAttribute('aria-expanded', 'true')
    }
    if (focus) current.sub.querySelector<HTMLButtonElement>('button:enabled')?.focus()
  }
  trigger.onclick = () => show(true)
  trigger.onpointerenter = () => show(false)
  trigger.onkeydown = (e) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault()
      show(true)
    }
  }
  for (const b of panel.querySelectorAll('button'))
    if (b !== trigger)
      b.addEventListener('pointerenter', () => {
        if (current?.sub && trigger.getAttribute('aria-expanded') === 'true') {
          current.sub.remove()
          current.sub = undefined
          trigger.setAttribute('aria-expanded', 'false')
        }
      })
}
export function installMenus() {
  const desk = window.desk
  if (!desk) return
  window.addEventListener('mdtex-dismiss', () => close())
  window.addEventListener(
    'pointerdown',
    (e) => {
      if (!current || !(e.target instanceof Node)) return
      if (e.target instanceof Element && e.target.closest('#shell [aria-haspopup]')) return
      const { panel, trigger } = current
      if (
        !current.sub?.contains(e.target) &&
        !panel.contains(e.target) &&
        (typeof trigger === 'number' || !trigger.contains(e.target))
      )
        close()
    },
    true,
  )
  window.addEventListener(
    'keydown',
    (e) => {
      if (!current) return
      const sub = current.sub
      if (sub && (e.key === 'ArrowLeft' || e.key === 'Escape')) {
        e.preventDefault()
        e.stopImmediatePropagation()
        sub.remove()
        current.sub = undefined
        const b = current.panel.querySelector<HTMLButtonElement>('[aria-expanded=true]')
        b?.setAttribute('aria-expanded', 'false')
        b?.focus()
        return
      }
      if (e.key === 'Escape' || e.key === 'Tab') {
        e.preventDefault()
        e.stopImmediatePropagation()
        close(true)
        return
      }
      if (e.ctrlKey || e.metaKey || e.altKey) {
        close(true)
        return
      }
      const buttons = Array.from((sub ?? current.panel).querySelectorAll<HTMLButtonElement>('button:enabled'))
      const index = buttons.findIndex((b) => b === document.activeElement)
      const key = e.key
      if (!['Home', 'End', 'ArrowDown', 'ArrowUp'].includes(key)) return
      e.preventDefault()
      e.stopImmediatePropagation()
      const next =
        key === 'Home' ? 0 : key === 'End' ? buttons.length - 1 : index + (key === 'ArrowDown' ? 1 : -1)
      buttons[(next + buttons.length) % buttons.length]?.focus()
    },
    true,
  )
  desk.onMenu((kind, x, count, tab) => {
    if (kind === 'tabMenu' && tab) {
      const target = (action: string) => () => desk.send(action, tab.key)
      toggleMenu('tab-menu', '标签页菜单', x, [
        [
          ['revealTab', mac?'在访达中显示':'在文件管理器中显示', 'Alt + 单击', tab.saved ? target('revealTab') : null],
          ['copyPath', '复制文件路径', '', tab.saved ? target('copyPath') : null],
          ...(tab.conversions?.length ? [['convert', '转换为', '', () => {}] as Item] : []),
        ],
        [
          ['close', '关闭标签页', tab.active ? hint('close') : '', target('close')],
          ['others', '关闭其他标签页', '', count > 1 ? target('others') : null],
          ['closeRight', '关闭右侧标签页', '', tab.hasRight ? target('closeRight') : null],
        ],
      ])
      if (tab.conversions?.length) attachConversions(tab.key, tab.conversions)
      return
    }
    if (kind === 'dismiss') return dismissMenus()
    if (kind === 'newMenu') return newMenu(x)
    const send = (name: string) => () => desk.send(name)
    const tabs: Item[] = []
    if (count) tabs.push(['close', '关闭标签页', hint('close'), send('close')])
    if (count > 1) tabs.push(['others', '关闭其他标签页', '', send('others')])
    toggleMenu('main-menu', 'MDTeX', x, [
      [ ['syntax','命令面板…',hint('palette'),send('palette')],['revealTab','快速打开…',hint('quick'),send('quick')],['library','工作区…','',send('library')] ],
      [ ['bookmark','阅读书签…',hint('bookmarks'),send('bookmarks')],['problems','文稿修改…',hint('changes'),send('changes')], ['forward','下一处修改',hint('nextReview'),send('nextReview')] ],
      tabs,
      [
        ['tools', '设置…', hint('settings'), () => showSettings()],
        ['about', '关于 MDTeX', '', () => showSettings('about')],
      ],
    ])
  })
}
