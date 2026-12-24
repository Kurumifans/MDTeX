import {recordOrigin} from '../lib/readingPosition'
import {primary} from '../lib/commands'
import { toggleMenu } from '../lib/menus'
import { updateProgress } from './layout'
import './bookTools.css'
export type Mode = 'scroll' | 'single' | 'spread'
type Mark = { index: number; fraction: number; label: string }
export type Fixed = { mode: Mode; rtl: boolean; crop: boolean; refresh: () => void; fraction: () => number }
type Items = Parameters<typeof toggleMenu>[3][number]
export function bookTools(
  id: string,
  signal: AbortSignal,
  index: () => number,
  go: (n: number, f: number) => void,
  title: () => string,
  page: HTMLElement,
  fixed?: Fixed,
) {
  const main = page.parentElement!,
    trigger = document.getElementById('book-tools')!
  const key = 'mdtex-book-v1:' + id
  let marks: Mark[] = [],
    mode: Mode = fixed?.mode ?? 'scroll'
  try {
    const state = JSON.parse(localStorage.getItem(key) || '{}')
    if (Array.isArray(state.marks)) marks = state.marks
    if (['scroll', 'single', 'spread'].includes(state.mode)) mode = state.mode
    if (fixed) {
      fixed.mode = mode
      fixed.rtl = !!state.rtl
      fixed.crop = !!state.crop
    }
  } catch {
    /* use defaults */
  }
  const save = () => {
    try {
      localStorage.setItem(key, JSON.stringify({ marks, mode, rtl: fixed?.rtl, crop: fixed?.crop }))
    } catch {
      const bar = document.getElementById('warning')!
      bar.textContent = '无法保存书签。'
      bar.hidden = false
    }
  }
  const past: Mark[] = [],
    future: Mark[] = []
  const paged = () => !fixed && mode !== 'scroll'
  const fraction = () =>
    fixed
      ? fixed.fraction()
      : paged()
        ? main.scrollLeft / Math.max(1, main.scrollWidth - main.clientWidth)
        : main.scrollTop / Math.max(1, main.scrollHeight - main.clientHeight)
  const snapshot = () => ({ index: index(), fraction: fraction(), label: title().slice(0, 32) })
  const near = (a: Mark, b: Mark) => a.index === b.index && Math.abs(a.fraction - b.fraction) < 0.005
  let replay = false
  function record() {
    if (replay || index() < 0) return
    recordOrigin(true)
    const now = snapshot()
    if (!past.length || !near(past.at(-1)!, now)) past.push(now)
    if (past.length > 100) past.shift()
    future.length = 0
  }
  function travel(from: Mark[], to: Mark[]) {
    const dest = from.pop()
    if (!dest) return
    to.push(snapshot())
    replay = true
    try {
      go(dest.index, dest.fraction)
    } finally {
      replay = false
    }
  }
  function controls() {
    const n = Number(main.dataset.chapters)
    if (!n) return
    const prev = document.querySelector<HTMLButtonElement>('#prev')!,
      next = document.querySelector<HTMLButtonElement>('#next')!
    prev.disabled = index() === 0 && (!paged() || main.scrollLeft <= 2)
    next.disabled =
      index() === n - 1 && (!paged() || main.scrollLeft + main.clientWidth >= main.scrollWidth - 2)
    prev.title = paged() ? '上一页 (←)' : '上一章 (←)'
    next.title = paged() ? '下一页 (→)' : '下一章 (→)'
  }
  main.addEventListener('scroll', controls, { signal, passive: true })
  const size = new ResizeObserver(controls)
  size.observe(main)
  signal.addEventListener('abort', () => size.disconnect(), { once: true })
  function seek(f: number) {
    if (paged())
      main.scrollLeft =
        Math.round((f * (main.scrollWidth - main.clientWidth)) / main.clientWidth) * main.clientWidth
    else main.scrollTop = f * Math.max(0, main.scrollHeight - main.clientHeight)
    controls()
    updateProgress()
  }
  function layout() {
    if (fixed) {
      fixed.mode = mode
      fixed.refresh()
      return
    }
    if (paged()) main.dataset.paged = mode
    else delete main.dataset.paged
    main.scrollLeft = 0
  }
  function turn(dir: number) {
    if (!paged()) return false
    const max = main.scrollWidth - main.clientWidth
    if (dir < 0 ? main.scrollLeft <= 2 : main.scrollLeft >= max - 2) return false
    const x = main.scrollLeft + dir * main.clientWidth
    main.scrollLeft = Math.max(0, Math.min(max, x))
    controls()
    return true
  }
  const add = () => {
    const now = snapshot(),
      pos = marks.findIndex((m) => near(m, now))
    if (pos >= 0) marks.splice(pos, 1)
    else marks.push(now)
    save()
  }
  const open = () => {
    const modes: Items = (['scroll', 'single', 'spread'] as const).map((option, i) => [
      option === 'spread' ? 'pages' : option,
      ['连续滚动', '单页', '双页'][i],
      '',
      () => {
        const f = fraction()
        mode = option
        layout()
        if (!fixed) seek(f)
        save()
      },
      mode === option,
    ])
    if (fixed)
      modes.push(
        [
          'pages',
          '从右向左',
          '',
          () => {
            fixed.rtl = !fixed.rtl
            layout()
            save()
          },
          fixed.rtl,
        ],
        [
          'tools',
          '裁切白边',
          '',
          () => {
            fixed.crop = !fixed.crop
            layout()
            save()
          },
          fixed.crop,
        ],
      )
    const now = snapshot()
    const nav: Items = [
      ['back', '后退', 'Alt+←', past.length ? () => travel(past, future) : null],
      ['forward', '前进', 'Alt+→', future.length ? () => travel(future, past) : null],
    ]
    const group: Items = [
      ['bookmark', marks.some((m) => near(m, now)) ? '移除书签' : '添加书签', 'Ctrl+D', add],
    ]
    for (const m of marks.slice().sort((a, b) => a.index - b.index || a.fraction - b.fraction))
      group.push(['bookmark', m.label, Math.round(m.fraction * 100) + '%', () => go(m.index, m.fraction)])
    toggleMenu('reading-options', '阅读与书签', trigger, [modes, nav, group])
  }
  trigger.onclick = open
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.isComposing || e.keyCode===229 || e.target instanceof HTMLInputElement || document.querySelector('dialog[open]')) return
      if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault()
        e.stopImmediatePropagation()
        if (e.key === 'ArrowLeft') travel(past, future)
        else travel(future, past)
      }
      if (primary(e) && !e.shiftKey && e.key.toLowerCase() === 'd') {
        e.preventDefault()
        add()
      }
      if ((paged() || (fixed?.mode !== 'scroll' && fixed)) && ['PageDown', 'PageUp'].includes(e.key)) {
        e.preventDefault()
        document.getElementById(e.key === 'PageDown' ? 'next' : 'prev')?.click()
      }
    },
    { signal, capture: true },
  )
  let last = 0
  main.addEventListener(
    'wheel',
    (e) => {
      if ((e.target instanceof Element && e.target.closest('.scan-text.search-hit')) || (!paged() && (!fixed || fixed.mode === 'scroll')) || e.ctrlKey || !e.deltaY) return
      e.preventDefault()
      if (performance.now() - last > 190) {
        last = performance.now()
        document.getElementById(e.deltaY > 0 ? 'next' : 'prev')?.click()
      }
    },
    { signal, passive: false },
  )
  signal.addEventListener(
    'abort',
    () => {
      trigger.onclick = null
      delete main.dataset.paged
      main.scrollLeft = 0
    },
    { once: true },
  )
  return { record, seek, turn, layout, paged }
}
