import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { motionEnabled } from '../lib/visualEffects'
import { previewTarget } from '../lib/sourcePreviewNavigation'
import { edge, focusLine, linkReading, place, sourceView, unit } from '../lib/readingSync'

type Props = {
  enabled: boolean
  onEnabledChange: (enabled: boolean) => void
  preview: RefObject<HTMLDivElement | null>
  documentRoot: RefObject<HTMLDivElement | null>
  rendered: string
  source: string
  language: string
}

// The document owns the setting; this view only owns its live event bindings.
export function ScrollSyncControl({ preview, documentRoot, source, rendered, language, enabled, onEnabledChange }: Props) {
  const releaseLeft = useRef<number | null>(null)
  const releaseAnimation = useRef<Animation | null>(null)
  const track = useRef<HTMLDivElement>(null)
  const [geometry, setGeometry] = useState({ top: 0, left: 0, height: 0, thumbTop: 0, thumbHeight: 24, max: 0, value: 0 })
  const [dragOffset, setDragOffset] = useState(0)
  const drag = useRef<{ x: number; y: number; scroll: number; axis: 'x' | 'y' | null } | null>(null)
  const getLeft = () => preview.current?.closest('.workspace')?.querySelector<HTMLElement>('.cm-scroller')

  useEffect(() => {
    const cancel = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && drag.current) {
        event.preventDefault()
        drag.current = null
        setDragOffset(0)
      }
    }
    window.addEventListener('keydown', cancel)
    return () => window.removeEventListener('keydown', cancel)
  }, [])

  useEffect(() => {
    const left = preview.current?.closest('.workspace')?.querySelector<HTMLElement>('.cm-scroller')
    const workspace = left?.closest('.workspace') as HTMLElement | null
    if (!left || !workspace) return
    left.classList.add('mdtex-sync-scroller')
    const update = () => {
      const rect = left.getBoundingClientRect(), parent = workspace.getBoundingClientRect()
      const height = left.clientHeight
      const max = Math.max(0, left.scrollHeight - height)
      const thumbHeight = Math.min(height, Math.max(28, height * height / Math.max(1, left.scrollHeight)))
      setGeometry({ top: rect.top - parent.top, left: rect.right - parent.left - 12, height,
        thumbTop: max ? left.scrollTop / max * (height - thumbHeight) : 0, thumbHeight, max, value: left.scrollTop })
    }
    const resize = new ResizeObserver(update)
    resize.observe(left)
    if (left.firstElementChild) resize.observe(left.firstElementChild)
    const mutation = new MutationObserver(update)
    mutation.observe(left, { childList: true, subtree: true, characterData: true })
    left.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    update()
    return () => {
      resize.disconnect(); mutation.disconnect()
      left.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
      left.classList.remove('mdtex-sync-scroller')
    }
  }, [preview])

  useEffect(() => {
    const view = sourceView(), right = preview.current, root = documentRoot.current
    if (!enabled || !view || !right || !root) return
    const doc = view.state.doc
    if (doc.toString() !== source.replace(/\r\n?/g, '\n')) return
    // Index source spans once per published preview. Measure only the visible
    // candidate and binary-search probes, not every offscreen formula.
    const blocks = [...root.querySelectorAll<HTMLElement>('mdtex-anchor')].flatMap(marker => {
      const first = Number(marker.dataset.sourceStart), last = Number(marker.dataset.sourceEnd)
      if (marker.dataset.kind === 'raw' || !Number.isInteger(first) || !Number.isInteger(last) ||
          first < 1 || last < first || last > doc.lines) return []
      return [{ marker, from: doc.line(first).from, to: doc.line(last).to }]
    })
    if (!blocks.length) return
    type Block = (typeof blocks)[number]
    const rect = (b: Block) =>
      (previewTarget(root,b.marker) ?? b.marker.parentElement ?? b.marker).getBoundingClientRect()
    function preceding(before: (b: Block) => boolean) {
      let lo = 0, hi = blocks.length
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (before(blocks[mid])) lo = mid + 1
        else hi = mid
      }
      return blocks[Math.max(0, lo - 1)]
    }
    const link = linkReading(view, right, {
      read() {
        if (view.state.doc !== doc) return
        const pin = edge(right)
        if (pin !== undefined) return pin
        const y = right.getBoundingClientRect().top + right.clientHeight * focusLine
        const b = preceding(b => rect(b).top <= y)
        const box = rect(b)
        return b.from + unit((y - box.top) / Math.max(1,box.height)) * (b.to - b.from)
      },
      write(pos) {
        if (view.state.doc !== doc) return
        const b = preceding(b => b.from <= pos)
        const box = rect(b)
        const y = box.top - right.getBoundingClientRect().top + right.scrollTop
        place(right, pos, y + box.height * unit((pos-b.from)/Math.max(1,b.to-b.from)))
      },
    }, track.current)
    const resize = new ResizeObserver(() => link.refresh())
    resize.observe(root)
    return () => { resize.disconnect(); link.destroy() }
  }, [enabled, source, rendered, preview, documentRoot])

  useLayoutEffect(() => {
    if (releaseLeft.current === null) return
    const thumb = track.current?.querySelector<HTMLElement>('.scroll-sync-thumb')
    const from = releaseLeft.current
    releaseLeft.current = null
    if (!thumb || !motionEnabled()) return
    const offset = from - thumb.getBoundingClientRect().left
    releaseAnimation.current = thumb.animate([{ transform: `translateX(${offset}px)` }, { transform: 'translateX(0)' }], { duration: 170, easing: 'cubic-bezier(.2,.8,.2,1)', id: 'mdtex-scroll-release' })
  }, [enabled, dragOffset])
  useEffect(() => () => releaseAnimation.current?.cancel(), [])

  const ready = enabled ? dragOffset <= -12 : dragOffset >= 8
  const label = language === 'zh' ? (enabled ? '向左拖动解除同步' : '向中线拖动同步滚动') : (enabled ? 'Drag left to unlink scrolling' : 'Drag toward divider to sync scrolling')
  return <div ref={track} className={`scroll-sync-track${dragOffset !== 0 ? ' is-dragging' : ''}${enabled ? ' is-linked' : ''}${ready ? ' is-ready' : ''}`}
    style={{ top: geometry.top, left: geometry.left + (enabled ? 6 : 0), height: geometry.height }}
    onPointerDown={event => {
      if (event.target !== event.currentTarget) return
      const left = getLeft()
      if (left) left.scrollTop += (event.clientY - event.currentTarget.getBoundingClientRect().top < geometry.thumbTop ? -1 : 1) * left.clientHeight * 0.9
    }}>
    {geometry.max > 0 && <div className="scroll-sync-thumb" role="scrollbar" tabIndex={0}
      aria-label={label} aria-orientation="vertical" aria-valuemin={0} aria-valuemax={Math.round(geometry.max)} aria-valuenow={Math.round(geometry.value)}
      title={label} style={{ top: geometry.thumbTop, height: geometry.thumbHeight, transform: `translateX(${dragOffset}px)` }}
      onPointerDown={event => {
        if (event.button !== 0) return
        releaseAnimation.current?.cancel()
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { x: event.clientX, y: event.clientY, scroll: getLeft()?.scrollTop ?? 0, axis: null }
      }}
      onPointerMove={event => {
        const start = drag.current, left = getLeft()
        if (!start || !left) return
        const dx = event.clientX - start.x, dy = event.clientY - start.y
        if (!start.axis && Math.max(Math.abs(dx), Math.abs(dy)) >= 5) start.axis = Math.abs(dx) > Math.abs(dy) * 1.4 ? 'x' : 'y'
        if (start.axis === 'x') setDragOffset(Math.max(-24, Math.min(12, dx)))
        if (start.axis === 'y') left.scrollTop = start.scroll + dy * geometry.max / Math.max(1, geometry.height - geometry.thumbHeight)
      }}
      onPointerUp={event => {
        if (drag.current?.axis === 'x') releaseLeft.current = event.currentTarget.getBoundingClientRect().left
        if (drag.current?.axis === 'x' && ready) onEnabledChange(!enabled)
        drag.current = null; setDragOffset(0)
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
      }}
      onPointerCancel={() => { drag.current = null; setDragOffset(0) }}
      onKeyDown={event => {
        const left = getLeft()
        if (!left) return
        if (event.key === 'ArrowRight') { event.preventDefault(); onEnabledChange(true) }
        else if (event.key === 'ArrowLeft') { event.preventDefault(); onEnabledChange(false) }
        else if (event.key === 'Escape') { drag.current = null; setDragOffset(0) }
        else if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key)) {
          event.preventDefault()
          left.scrollTop = event.key === 'Home' ? 0 : event.key === 'End' ? geometry.max : left.scrollTop + (event.key.endsWith('Up') ? -1 : 1) * (event.key.startsWith('Page') ? left.clientHeight * 0.9 : 40)
        }
      }}
    />}
    {dragOffset !== 0 && <span className="scroll-sync-hint" role="status" style={{ top: geometry.thumbTop }}>
      {ready ? (language === 'zh' ? (enabled ? '松开解除同步' : '松开同步滚动') : (enabled ? 'Release to unlink' : 'Release to sync')) : label}
    </span>}
  </div>
}
