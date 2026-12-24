import {primary} from './commands'
import { controlIcon } from './controlIcon'
import { initPreferences } from './preferences'
import { setupSettings, openSettings, type Section } from './settings'
import JSON5 from 'json5'
import {
  presets,
  dark,
  contrast,
  safePalette,
  fromVscode,
  type Palette,
  type ThemeFile,
} from './palette'
import './appearance.css'
declare global {
  interface Window {
    appearancePrefs?: { read: () => string | null; save: (text: string) => boolean }
  }
}
const system = matchMedia('(prefers-color-scheme: dark)')
type Choices = { lightId?: string; darkId?: string; schema: 1; id: string; custom: Record<string, Palette> }
const initial = (): Choices => ({ schema: 1, id: 'auto', custom: {} })
let choices = initial()
const dialog = document.createElement('dialog')
dialog.id = 'appearance'
const pick = (id: string) =>
  Object.hasOwn(presets, id)
    ? presets[id]
    : Object.hasOwn(choices.custom, id)
      ? choices.custom[id]
      : undefined
export const currentPalette = () => pick(choices.id) ?? presets[system.matches ? 'slate' : 'snow']
export const themeName = () => (choices.id === 'auto' ? '跟随系统' : currentPalette().name)
let synced: string | undefined
function sync() {
  try {
    const raw = window.appearancePrefs?.read() ?? localStorage.getItem('mdtex-appearance') ?? 'null'
    if (raw === synced) return
    synced = raw
    const data = JSON.parse(raw)
    if (data?.schema === 1) {
      const next = initial()
      for (const [id, p] of Object.entries(data.custom ?? {}))
        if (/^custom-[a-z0-9-]+$/.test(id)) next.custom[id] = safePalette(p)
      next.lightId = typeof data.lightId === 'string' ? data.lightId : undefined
      next.darkId = typeof data.darkId === 'string' ? data.darkId : undefined
      choices = next
      if (typeof data.id === 'string' && pick(data.id)) choices.id = data.id
    } else {
      const old = localStorage.getItem('mdtex-theme-mode')
      if (old && Object.hasOwn(presets, old)) choices.id = old
    }
  } catch {
    choices = initial()
  }
  apply()
}
function apply() {
  const root = document.documentElement,
    p = currentPalette(),
    isDark = dark(p)
  const accent =
    contrast(p.accent, p.bg) >= 3 ? p.accent : contrast(p.keyword, p.bg) >= 3 ? p.keyword : p.fg
  const mix = (n: number, color = p.fg, bg = p.bg) => `color-mix(in srgb, ${color} ${n}%, ${bg})`
  const colors: Record<string, string> = {
    bg: p.chrome,
    surface: p.bg,
    elevated: p.panel ?? p.bg,
    text: p.fg,
    muted: mix(70),
    accent,
    'accent-soft': mix(13, accent),
    hover: mix(8),
    active: mix(12),
    border: p.border ?? mix(14),
    selection: p.selection ?? mix(25, accent),
    scrollbar: mix(22),
    scrim: isDark ? '#0008' : '#161b222e',
    shadow: '0 12px 42px #0002, 0 2px 8px #0001',
    warning: isDark ? '#ffbe79' : '#905111',
    error: isDark ? '#ff9e99' : '#b62925',
    'warning-soft': mix(12, '#ea982e'),
    'error-soft': mix(12, '#ef5252'),
    keyword: p.keyword,
    comment: p.comment,
    string: p.str,
    number: p.num,
    cursor: p.cursor ?? p.fg,
    line: p.line ?? mix(4),
    'on-solid': contrast(p.fg, '#ffffff') > contrast(p.fg, '#000000') ? '#fff' : '#111',
  }
  for (const [k, v] of Object.entries(colors)) root.style.setProperty('--ui-' + k, v)
  root.style.colorScheme = isDark ? 'dark' : 'light'
  root.dataset.scheme = isDark ? 'dark' : 'light'
  root.dataset.theme = isDark ? 'slate' : 'ivory'
  root.dataset.palette = choices.id
  root.style.setProperty('--editor-selection-bg', colors.selection)
  root.style.setProperty('--editor-cursor', colors.cursor)
  root.style.setProperty('--editor-syntax', p.keyword)
  root.style.setProperty('--editor-active-line-bg', colors.line)
  window.dispatchEvent(new Event('mdtex-appearance'))
  if (dialog.open) draw()
}
function commit(next: Choices) {
  const palette = next.custom[next.id] ?? presets[next.id]
  if (palette) next[dark(palette) ? 'darkId' : 'lightId'] = next.id
  const text = JSON.stringify(next)
  try {
    if (window.appearancePrefs) {
      if (!window.appearancePrefs.save(text)) throw Error()
    } else localStorage.setItem('mdtex-appearance', text)
  } catch {
    message('无法保存外观设置，请检查存储权限。')
    return
  }
  synced = text
  choices = next
  apply()
}
function message(s: string) {
  dialog.querySelector('output')!.textContent = s
}
function draw() {
  const list = dialog.querySelector('.palettes')!
  const oldFocus = (document.activeElement as HTMLElement)?.dataset?.choice
  list.replaceChildren()
  const automatic = dialog.querySelector<HTMLButtonElement>('[data-choice=auto]')!
  automatic.setAttribute('aria-checked', String(choices.id === 'auto'))
  dialog.querySelector('output')!.textContent = ''
  for (const [id, p] of Object.entries({ ...choices.custom, ...presets })) {
    const tile = document.createElement('div')
    tile.className = 'palette-tile'
    const b = document.createElement('button')
    b.dataset.choice = id
    b.setAttribute('aria-pressed', String(id === choices.id))
    b.title = p.name
    const preview = document.createElement('span')
    preview.className = 'palette-sample'
    preview.style.background = p.bg
    preview.style.color = p.fg
    preview.textContent = 'Aa'
    for (const color of [p.keyword, p.str, p.num]) {
      const dot = document.createElement('i')
      dot.style.backgroundColor = color
      preview.append(dot)
    }
    const label = document.createElement('span')
    label.textContent = p.name
    b.append(preview, label)
    b.onclick = () => commit({ ...choices, id })
    tile.append(b)
    if (Object.hasOwn(choices.custom, id)) {
      const del = document.createElement('button')
      del.className = 'remove-theme'
      del.append(controlIcon('close'))
      del.title = '移除 ' + p.name
      del.setAttribute('aria-label', del.title)
      del.onclick = () => {
        const custom = { ...choices.custom }
        delete custom[id]
        commit({ ...choices, custom, id: id === choices.id ? 'auto' : choices.id })
      }
      tile.append(del)
    }
    list.append(tile)
    if (id === oldFocus) b.focus({ preventScroll: true })
  }
}
async function importFiles(files: File[]) {
  if (files.length > 32 || files.some((f) => f.size > 2 * 1024 * 1024)) {
    message('每次最多 32 个文件，单个文件不超过 2 MB。')
    return
  }
  const sources = new Map<string, ThemeFile>()
  const errors: string[] = []
  for (const f of files) {
    try {
      if (sources.has(f.name)) throw Error('文件名重复')
      const obj = JSON5.parse(await f.text())
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw Error()
      sources.set(f.name, obj)
    } catch {
      errors.push(f.name + ' 格式无效或名称重复')
    }
  }
  const used = new Set<string>()
  function merge(name: string, stack: string[] = []): ThemeFile {
    if (stack.includes(name) || stack.length >= 12) throw Error('继承关系循环或过深')
    const data = sources.get(name)
    if (!data) throw Error('请同时选择依赖文件 ' + name)
    if (typeof data.tokenColors === 'string') throw Error('不支持外链的 TextMate 规则文件')
    if (!data.include) return data
    const base = data.include.split(/[/\\]/).at(-1)!
    const parent = merge(base, [...stack, name])
    used.add(base)
    return {
      ...parent,
      ...data,
      name: data.name,
      colors: { ...parent.colors, ...data.colors },
      tokenColors: [
        ...(Array.isArray(parent.tokenColors) ? parent.tokenColors : []),
        ...(Array.isArray(data.tokenColors) ? data.tokenColors : []),
      ],
    }
  }
  const custom = { ...choices.custom }
  const parsed = new Map<string, Palette>()
  for (const name of sources.keys()) {
    try {
      parsed.set(name, fromVscode(merge(name), name))
    } catch (e) {
      errors.push(name + ' · ' + (e as Error).message)
    }
  }
  let first = ''
  for (const [name, p] of parsed) {
    if (used.has(name)) continue
    const id =
      Object.keys(custom).find((k) => custom[k].name === p.name) ?? 'custom-' + crypto.randomUUID()
    custom[id] = p
    first ||= id
  }
  if (first) {
    commit({ ...choices, id: first, custom })
    dialog.querySelector('.palettes')!.scrollTop = 0
  }
  if (errors.length) message(errors.join('；'))
}
export function showAppearance() { showSettings() }
export function quickTheme(trigger: HTMLElement) {
  const current = currentPalette()
  const previous = dark(current) ? choices.lightId : choices.darkId
  const target = previous && pick(previous) ? previous : dark(current) ? 'snow' : 'slate'
  commit({ ...choices, id: target })
  trigger.title = '切换配色'
}
export function showSettings(section: Section = 'general') {
  if (dialog.open) return
  window.dispatchEvent(new Event('mdtex-dismiss'))
  openSettings(dialog, section)
  dialog.showModal()
  dialog.focus()
  draw()
}
export function initAppearance() {
  initPreferences()
  dialog.tabIndex = -1
  dialog.setAttribute('aria-label', '设置')
  dialog.innerHTML = `<div class="appearance-top"><h2>外观</h2><button class="dismiss" aria-label="关闭"></button></div>
 <div class="appearance-auto"><span>跟随系统</span><button data-choice="auto" aria-label="跟随系统" role="switch"><i></i></button></div>
 <div class="palettes"></div><output role="status"></output>
 <div class="appearance-bottom"><button class="import-theme" title="JSON / JSONC / .code-theme">导入 VS Code 主题…</button></div><input type="file" hidden multiple accept=".json,.jsonc,.code-theme">`
  dialog.querySelector('.dismiss')!.append(controlIcon('close'))
  setupSettings(dialog)
  document.body.append(dialog)
  dialog.querySelector<HTMLButtonElement>('.dismiss')!.onclick = () => dialog.close()
  dialog.querySelector<HTMLButtonElement>('[data-choice=auto]')!.onclick = () =>
    commit({ ...choices, id: choices.id === 'auto' ? (system.matches ? 'slate' : 'snow') : 'auto' })
  const input = dialog.querySelector<HTMLInputElement>('input[type=file]')!
  dialog.querySelector<HTMLButtonElement>('.import-theme')!.onclick = () => input.click()
  input.onchange = () => {
    const files = Array.from(input.files ?? [])
    input.value = ''
    void importFiles(files).catch(() => message('无法读取主题文件。'))
  }
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) {
      const r = dialog.getBoundingClientRect()
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
        dialog.close()
    }
  })
  system.addEventListener('change', () => {
    if (choices.id === 'auto') apply()
  })
  window.addEventListener('desk-appearance',sync)
  window.addEventListener('focus', () => {
    // Desktop already broadcasts changes to every renderer. A synchronous
    // preferences round trip on focus stalls tab activation.
    if (!window.appearancePrefs && !dialog.open) sync()
  })
  window.addEventListener('keydown', (e) => {
    if (!window.desktop && primary(e) && e.key === ',' && !document.querySelector('dialog[open]')) {
      e.preventDefault()
      showAppearance()
    }
  })
  sync()
}
