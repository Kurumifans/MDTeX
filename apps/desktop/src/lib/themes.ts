import type { LanguageMode } from './uiText'

// Keep the two original IDs so saved preferences retain their existing colors.
export const THEME_PRESETS = [
  { id: 'ivory', scheme: 'light', name: { en: 'Ivory', zh: '暖纸' }, description: { en: 'Ivory · light', zh: '米白 · 浅色' } },
  { id: 'slate', scheme: 'dark', name: { en: 'Graphite', zh: '石墨' }, description: { en: 'Neutral gray · dark', zh: '中性灰 · 深色' } },
  { id: 'warm', scheme: 'light', name: { en: 'Sage', zh: '雾绿' }, description: { en: 'Gray green · light', zh: '灰绿 · 浅色' } },
  { id: 'graphite', scheme: 'dark', name: { en: 'Pine', zh: '松墨' }, description: { en: 'Pine green · dark', zh: '松绿 · 深色' } },
] as const

export type ThemeMode = (typeof THEME_PRESETS)[number]['id']
export const THEME_STORAGE_KEY = 'mdtex-theme-mode'

export function getThemePreset(mode: ThemeMode) {
  return THEME_PRESETS.find((preset) => preset.id === mode)!
}

export function getThemeName(mode: ThemeMode, language: LanguageMode) {
  return getThemePreset(mode).name[language]
}

export function getStoredThemeMode(): ThemeMode {
  try {
    const value = typeof window === 'undefined' ? null : window.localStorage.getItem(THEME_STORAGE_KEY)
    return THEME_PRESETS.find((preset) => preset.id === value)?.id ?? 'warm'
  } catch {
    return 'warm'
  }
}
