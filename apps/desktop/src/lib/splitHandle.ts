import { divider } from './divider.ts'

let ratio = 50
let update: ((value: number) => void) | undefined
export const splitRatio = () => ratio
export function restoreSplit(value?: number) {
  if (value === undefined || !Number.isFinite(value)) return
  ratio = Math.min(80, Math.max(20, value))
  update?.(ratio)
}

export function attachSplit(host: HTMLElement) {
  const handle = divider('split-handle', '调整源码宽度', () => {
    const start = ratio
    function move(delta: number) {
      const w = host.getBoundingClientRect().width
      if (!w) return
      const x = w * start / 100 + delta
      set(Math.abs(x - w / 2) <= (ratio === 50 ? 12 : 8) ? 50 : 100 * x / w)
    }
    return { move, finish(delta, commit) { if (commit) move(delta); else set(start) } }
  }, e => {
    if (e.key === 'ArrowLeft') set(ratio - 2)
    else if (e.key === 'ArrowRight') set(ratio + 2)
    else if (e.key === 'Home' || e.key === 'Enter') set(50)
    else return
    e.stopPropagation()
    e.preventDefault()
  })
  const { grip } = handle
  grip.setAttribute('aria-valuemin', '20')
  grip.setAttribute('aria-valuemax', '80')
  grip.title = '拖动调整分栏'
  function set(value: number) {
    if (grip.isConnected) host.dispatchEvent(new Event('split-resize'))
    ratio = Math.max(20, Math.min(80, value))
    host.style.setProperty('--source-width', ratio + '%')
    grip.setAttribute('aria-valuenow', String(Math.round(ratio)))
  }
  update = set
  set(ratio)
  host.append(grip)
  return () => {
    handle.destroy()
    if (update === set) update = undefined
    host.style.removeProperty('--source-width')
  }
}
