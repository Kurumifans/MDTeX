import { useLayoutEffect } from 'react'

export function useContextMenu(open: boolean, selector: string, close: () => void) {
  useLayoutEffect(() => {
    if (!open) return
    const root = document.querySelector<HTMLElement>(selector)
    if (!root) return
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const timers = new Map<HTMLElement, ReturnType<typeof setTimeout>>()
    const submenus = Array.from(root.querySelectorAll<HTMLElement>('.context-submenu-group'))
    const fit = (node: HTMLElement, x: number, y: number) => {
      const rect = node.getBoundingClientRect()
      node.style.left = `${Math.max(8, Math.min(x, innerWidth - rect.width - 8))}px`
      node.style.top = `${Math.max(8, Math.min(y, innerHeight - rect.height - 8))}px`
    }
    const box = root.getBoundingClientRect()
    // The editor shell contains the menu; preview menus are their own root.
    fit(root, box.left, box.top)
    root.setAttribute('role', 'menu')
    const buttons = (node: HTMLElement) => Array.from(node.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')).filter(b => b.getClientRects().length > 0 && (node.classList.contains('context-submenu') || !b.closest('.context-submenu')))
    const show = (group: HTMLElement, focus = false) => {
      clearTimeout(timers.get(group))
      submenus.filter(g => g !== group).forEach(g => { g.classList.remove('submenu-open'); g.querySelector('button')?.setAttribute('aria-expanded', 'false') })
      group.classList.add('submenu-open')
      const trigger = group.querySelector<HTMLButtonElement>('button')!
      trigger.setAttribute('aria-expanded', 'true')
      const sub = group.querySelector<HTMLElement>('.context-submenu')!
      const target = trigger.getBoundingClientRect()
      const width = sub.getBoundingClientRect().width
      fit(sub, target.right + width + 8 <= innerWidth ? target.right - 2 : target.left - width + 2, target.top)
      if (focus) buttons(sub)[0]?.focus()
    }
    const bindings = submenus.map(group => {
      const trigger = group.querySelector<HTMLButtonElement>('button')!
      trigger.setAttribute('aria-haspopup', 'menu'); trigger.setAttribute('aria-expanded', 'false')
      group.querySelector('.context-submenu')?.setAttribute('role', 'menu')
      const enter = () => { clearTimeout(timers.get(group)); timers.set(group, setTimeout(() => show(group), 120)) }
      const leave = () => { clearTimeout(timers.get(group)); timers.set(group, setTimeout(() => { group.classList.remove('submenu-open'); trigger.setAttribute('aria-expanded', 'false') }, 220)) }
      const click = () => show(group, true)
      group.addEventListener('pointerenter', enter); group.addEventListener('pointerleave', leave); trigger.addEventListener('click', click)
      return () => { group.removeEventListener('pointerenter', enter); group.removeEventListener('pointerleave', leave); trigger.removeEventListener('click', click) }
    })
    root.querySelectorAll('button').forEach(b => b.setAttribute('role', 'menuitem'))
    buttons(root)[0]?.focus({ preventScroll: true })
    const key = (event: KeyboardEvent) => {
      const focused = document.activeElement as HTMLElement
      const submenu = focused?.closest<HTMLElement>('.context-submenu')
      const group = focused?.closest<HTMLElement>('.context-submenu-group')
      if (event.key === 'Escape' || event.key === 'Tab') { event.preventDefault(); event.stopPropagation(); close(); return }
      if (event.key === 'ArrowRight' && group) { event.preventDefault(); show(group, true); return }
      if (event.key === 'ArrowLeft' && submenu && group) { event.preventDefault(); group.classList.remove('submenu-open'); const trigger = group.querySelector<HTMLButtonElement>('button'); trigger?.setAttribute('aria-expanded', 'false'); trigger?.focus(); return }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
      event.preventDefault(); event.stopPropagation()
      const items = buttons(submenu ?? root)
      const current = items.indexOf(focused as HTMLButtonElement)
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
      items[index]?.focus()
    }
    root.addEventListener('keydown', key)
    const resize = () => close()
    window.addEventListener('resize', resize)
    return () => {
      bindings.forEach(remove => remove()); timers.forEach(clearTimeout)
      root.removeEventListener('keydown', key); window.removeEventListener('resize', resize)
      if (previous?.isConnected && (root.contains(document.activeElement) || document.activeElement === document.body)) previous.focus({ preventScroll: true })
    }
  // close is intentionally read only for this open surface, not on every editor update.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, selector])
}
