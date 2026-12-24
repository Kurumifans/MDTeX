import { bookTools, type Fixed } from './bookTools'
import { pageSource } from './pageSource'
import type { openEpub } from './epub'
function bounds(image: ImageBitmap, crop: boolean) {
  const w = image.width,
    h = image.height,
    full = [0, 0, w, h]
  if (!crop) return full
  const probe = document.createElement('canvas')
  probe.width = probe.height = 256
  const ctx = probe.getContext('2d')!
  ctx.drawImage(image, 0, 0, 256, 256)
  const { data } = ctx.getImageData(0, 0, 256, 256)
  let x = 255,
    y = 255,
    r = 0,
    b = 0
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 50 || Math.min(data[i], data[i + 1], data[i + 2]) > 232) continue
    const col = (i / 4) % 256,
      row = i >> 10
    x = Math.min(x, col)
    y = Math.min(y, row)
    r = Math.max(r, col)
    b = Math.max(b, row)
  }
  if (x >= r || y >= b) return full
  x = Math.max(0, x - 3)
  y = Math.max(0, y - 3)
  return [
    (w * x) / 256,
    (h * y) / 256,
    (w * (Math.min(256, r + 4) - x)) / 256,
    (h * (Math.min(256, b + 4) - y)) / 256,
  ]
}
export async function openFixed(type: string, data: Uint8Array, root: HTMLElement, id: string, initial = 0) {
  const source = await pageSource(type, data),
    count = source.count
  if (!count || count > 12000) {
    source.dispose()
    throw Error('未找到可读页面或页数过多。')
  }
  let current = initial >= 0 && initial < count ? initial : 0
  let navigate: (n: number, f?: number) => void = () => {}
  const entries = Array.from({ length: count }, (_, i) => ({
    label: '第 ' + (i + 1) + ' 页',
    go: () => navigate(i),
  }))
  let queue = Promise.resolve(),
    disposed = false
  const opts: Fixed = { mode: 'single', rtl: false, crop: false, refresh: () => {}, fraction: () => 0 }
  function attach(page: HTMLElement, signal: AbortSignal) {
    const main = page.parentElement!,
      prev = document.querySelector<HTMLButtonElement>('#prev')!,
      next = document.querySelector<HTMLButtonElement>('#next')!
    const nav = document.querySelectorAll('nav button')
    const search = document.getElementById('search')!
    search.hidden = !type.startsWith('dj')
    document.getElementById('query')?.setAttribute('placeholder', '查找已显示页面')
    const tools = bookTools(
      id,
      signal,
      () => current,
      (i, f) => navigate(i, f),
      () => entries[current].label,
      page,
      opts,
    )
    let observer: IntersectionObserver | undefined,
      epoch = 0
    const continuous = () => opts.mode === 'scroll'
    const step = () => (opts.mode === 'spread' ? 2 : 1)
    const update = (n: number) => {
      nav[current]?.classList.remove('current')
      current = n
      main.dataset.chapter = String(n)
      main.dataset.chapters = String(count)
      nav[n]?.classList.add('current')
      document.getElementById('position')!.textContent =
        n + 1 + (step() === 2 && n + 1 < count ? '–' + (n + 2) : '') + ' / ' + count
      prev.disabled = n === 0
      next.disabled = n + step() >= count
    }
    const draw = (figure: HTMLElement) => {
      if (figure.firstChild || figure.dataset.loading) return
      figure.dataset.loading = '1'
      const ticket = epoch
      const valid = () =>
        !disposed && !signal.aborted && ticket === epoch && figure.isConnected && !!figure.dataset.loading
      queue = queue
        .then(async () => {
          if (!valid()) return
          const n = Number(figure.dataset.page) - 1
          const { bitmap, text } = await source.load(n)
          try {
            if (!valid()) return
            const [x, y, w, h] = bounds(bitmap, opts.crop)
            const canvas = document.createElement('canvas')
            const scale = Math.min(1, Math.sqrt(5600000 / (w * h)))
            canvas.width = Math.max(1, w * scale)
            canvas.height = Math.max(1, h * scale)
            canvas.getContext('2d')!.drawImage(bitmap, x, y, w, h, 0, 0, canvas.width, canvas.height)
            canvas.setAttribute('aria-label', entries[n].label)
            if (continuous()) figure.style.aspectRatio = w + '/' + h
            figure.replaceChildren(canvas)
            if (text) {
              const layer = document.createElement('span')
              layer.className = 'scan-text'
              layer.textContent = text
              figure.append(layer)
            }
          } finally {
            bitmap.close()
          }
        })
        .catch(() => {
          if (valid()) figure.textContent = '此页无法显示。'
        })
    }
    const render = (f = 0) => {
      epoch++
      observer?.disconnect()
      page.className = 'epub fixed-book' + (continuous() ? ' continuous' : opts.rtl ? ' rtl' : '')
      page.replaceChildren()
      if (continuous())
        observer = new IntersectionObserver(
          (list) => {
            for (const e of list) {
              const fig = e.target as HTMLElement
              if (e.isIntersecting) draw(fig)
              else {
                delete fig.dataset.loading
                fig.replaceChildren()
              }
            }
          },
          { root: main, rootMargin: '350px 0px' },
        )
      for (
        let i = continuous() ? 0 : current;
        i < (continuous() ? count : Math.min(count, current + step()));
        i++
      ) {
        const figure = document.createElement('figure')
        figure.dataset.page = String(i + 1)
        page.append(figure)
        if (continuous()) {
          figure.style.aspectRatio = '3/4'
          observer!.observe(figure)
        } else draw(figure)
      }
      update(current)
      if (continuous()) {
        const fig = page.children[current] as HTMLElement
        main.scrollTop = fig.offsetTop - page.offsetTop + f * fig.offsetHeight
      } else main.scrollTop = 0
    }
    opts.refresh = () => render()
    opts.fraction = () => {
      const fig = page.children[current] as HTMLElement
      return continuous() && fig
        ? Math.max(0, (main.scrollTop - fig.offsetTop + page.offsetTop) / fig.offsetHeight)
        : 0
    }
    navigate = (n, f = 0) => {
      if (n < 0 || n >= count || signal.aborted) return
      tools.record()
      update(n)
      if (!continuous()) render()
      else {
        const fig = page.children[n] as HTMLElement
        main.scrollTop = fig.offsetTop - page.offsetTop + f * fig.offsetHeight
      }
    }
    main.addEventListener(
      'scroll',
      () => {
        if (!continuous()) return
        let lo = 0,
          hi = count
        const pos = main.scrollTop + page.offsetTop + main.clientHeight * 0.28
        while (lo + 1 < hi) {
          const mid = (lo + hi) >> 1
          if ((page.children[mid] as HTMLElement).offsetTop <= pos) lo = mid
          else hi = mid
        }
        if (lo !== current) update(lo)
      },
      { signal },
    )
    prev.title = '上一页'
    signal.addEventListener('abort',()=>{delete main.dataset.chapters},{once:true})
    next.title = '下一页'
    prev.onclick = () => navigate(Math.max(0, current - step()))
    next.onclick = () => navigate(current + step())
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.target instanceof HTMLInputElement || document.querySelector('dialog[open]')) return
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault()
          ;((e.key === 'ArrowLeft') !== opts.rtl ? prev : next).click()
        }
      },
      { signal },
    )
    window.addEventListener(
      'mdtex-chapter',
      (e) => {
        const n = (e as CustomEvent<number>).detail
        if (Number.isInteger(n) && n !== current) navigate(n)
      },
      { signal },
    )
    signal.addEventListener(
      'abort',
      () => {
        observer?.disconnect()
        epoch++
        prev.onclick = next.onclick = null
        prev.title = '上一章 (←)'
        next.title = '下一章 (→)'
        page.replaceChildren()
        opts.refresh = () => {}
        opts.fraction = () => 0
        navigate = () => {}
      },
      { once: true },
    )
    render()
  }
  root.replaceChildren()
  const reader: ReturnType<typeof openEpub> = {
    entries,
    attach,
    get active() {
      return current
    },
    title: '',
    author: '',
    ready: undefined,
  }
  return {
    reader,
    format: type.startsWith('dj') ? 'DjVu' : type.toUpperCase(),
    dispose() {
      disposed = true
      source.dispose()
    },
  }
}
