export type EffectsMode = 'performance' | 'quality'
export const EFFECTS_STORAGE_KEY = 'mdtex-effects-mode'
export function resolveMotionPolicy(mode: EffectsMode, reduced: boolean) {
  return { animate: mode === 'quality' && !reduced, duration: mode === 'quality' && !reduced ? 180 : 0 }
}
export function readEffectsMode(): EffectsMode {
  try { return localStorage.getItem(EFFECTS_STORAGE_KEY) === 'quality' ? 'quality' : 'performance' } catch { return 'performance' }
}
export function motionEnabled() { return document.documentElement.dataset.motion === 'full' }
export function initializeEffects() {
  const mode = readEffectsMode()
  document.documentElement.dataset.effects = mode
  document.documentElement.dataset.motion = resolveMotionPolicy(mode, matchMedia('(prefers-reduced-motion: reduce)').matches).animate ? 'full' : 'none'
}
