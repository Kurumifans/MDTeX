import { useEffect, useLayoutEffect, useState } from 'react'
import { EFFECTS_STORAGE_KEY, readEffectsMode, resolveMotionPolicy, type EffectsMode } from '../lib/visualEffects'

export function useVisualEffects() {
  const [effects, setEffects] = useState<EffectsMode>(readEffectsMode)
  const [reduced, setReduced] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches)
  useEffect(() => {
    const query = matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => setReduced(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  const animate = resolveMotionPolicy(effects, reduced).animate
  useLayoutEffect(() => {
    document.documentElement.dataset.effects = effects
    document.documentElement.dataset.motion = animate ? 'full' : 'none'
    try { localStorage.setItem(EFFECTS_STORAGE_KEY, effects) } catch { /* Session-only preference when storage is unavailable. */ }
    if (!animate) document.getAnimations().filter(a => (a.id || '').startsWith('mdtex-')).forEach(a => a.cancel())
  }, [effects, animate])
  return { effects, setEffects, animate }
}

// Keep only the outgoing surface, never a second editor. Commands and focus
// restoration still happen immediately when the logical surface closes.
export function usePresence<T>(value: T | null, animate: boolean) {
  const [state, setState] = useState({ seen: value, retained: value })
  if (state.seen !== value) setState({ seen: value, retained: value ?? state.retained })
  useLayoutEffect(() => {
    if (value !== null) return
    const timer = window.setTimeout(() => setState(current => ({ ...current, retained: null })), animate ? 110 : 0)
    return () => clearTimeout(timer)
  }, [value, animate])
  return { value: value ?? (animate ? state.retained : null), closing: value === null }
}
