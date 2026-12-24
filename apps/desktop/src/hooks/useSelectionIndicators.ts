import { useLayoutEffect } from 'react'

// Measure only on activation/resize, rather than during animation frames.
export function useSelectionIndicators(identity: string) {
  useLayoutEffect(() => {
    const groups = Array.from(document.querySelectorAll<HTMLElement>('.mode-switch, .subview-switch, .app-command-segmented'))
    const update = () => groups.forEach(group => {
      const active = group.querySelector<HTMLElement>('button.active')
      if (!active) return
      group.style.setProperty('--indicator-x', `${active.offsetLeft}px`)
      group.style.setProperty('--indicator-y', `${active.offsetTop}px`)
      group.style.setProperty('--indicator-width', `${active.offsetWidth}px`)
      group.style.setProperty('--indicator-height', `${active.offsetHeight}px`)
      group.classList.add('has-indicator')
    })
    update()
    const observer = new ResizeObserver(update)
    groups.forEach(group => observer.observe(group))
    return () => observer.disconnect()
  }, [identity])
}
