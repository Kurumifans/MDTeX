import {primary} from '../lib/commands'

const id = (key: string) => document.getElementById(key)!
const main = document.querySelector('main')!
const page = id('page')
const filter = id('filter') as HTMLInputElement
const aside = document.querySelector('aside')!
const interactive = (target: EventTarget | null) =>
  target instanceof HTMLElement && !!target.closest('input,textarea,[contenteditable=true]')
let textChapter: (() => number) | undefined
export function setupLayout(chapter: () => number) {
  textChapter = chapter
  id('outline').onclick = () => {
    if (document.body.classList.contains('focus')) id('focus').click()
    aside.hidden = !aside.hidden
    syncOutline()
  }
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.isComposing||e.keyCode===229||document.querySelector('dialog[open]')) return
      const inText = e.target instanceof Element && e.target.closest('.txt .cm-content')
      if (primary(e) && e.key.toLowerCase() === 'b' && (!interactive(e.target) || inText) && !id('outline').hidden) {
        e.preventDefault()
        id('outline').click()
      }
    },
    true,
  )
  filter.oninput = () => {
    let visible = 0
    const term = filter.value.trim().toLocaleLowerCase()
    for (const button of document.querySelectorAll<HTMLButtonElement>('nav button')) {
      button.hidden = !button.title.toLocaleLowerCase().includes(term)
      if (!button.hidden) visible++
    }
    id('empty').hidden = visible > 0
  }
  id('percentage').onclick = () => scroller().scrollTo({ top: 0,left:0 })
  main.addEventListener('scroll', updateProgress, true)
  new ResizeObserver(updateProgress).observe(page)
  new ResizeObserver(updateProgress).observe(main)
}
function scroller() {
  return page.querySelector<HTMLElement>('.cm-scroller') ?? main
}
export function syncOutline() {
  id('outline').setAttribute('aria-pressed', String(!aside.hidden))
  if (!aside.hidden) document.querySelector('nav .current')?.scrollIntoView({ block: 'nearest' })
  updateProgress()
}
let queued = false
export function updateProgress() {
  if (queued) return
  queued = true
  requestAnimationFrame(() => {
    queued = false
    const el = scroller()
    const range = el.dataset.paged?el.scrollWidth-el.clientWidth:el.scrollHeight - el.clientHeight
    const value = range > 1 ? Math.min(1, Math.max(0, (el.dataset.paged?el.scrollLeft:el.scrollTop) / range)) : 0
    id('progress').style.transform = 'scaleX(' + value + ')'
    id('percentage').textContent = Math.round(value * 100) + '%'
    id('percentage').hidden = range <= 1
    if (page.classList.contains('epub') || aside.hidden) return
    let current = 0
    if (range > 1 && el.scrollTop >= range - 1) current = document.querySelectorAll('nav button').length - 1
    else if (el !== main) current = textChapter?.() ?? 0
    else {
      const top = main.getBoundingClientRect().top + 70
      for (const [i, heading] of page.querySelectorAll<HTMLElement>('[data-outline]').entries()) {
        if (heading.getBoundingClientRect().top > top) break
        current = i
      }
    }
    const button = document.querySelector('nav')?.children[current]
    if (button && !button.classList.contains('current')) {
      document.querySelector('nav button.current')?.classList.remove('current')
      button.classList.add('current')
      button.scrollIntoView({ block: 'nearest' })
    }
  })
}
