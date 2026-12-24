export type Prefs = {
  keys?:Record<string,string>
  agentSpeed: string
  agentModel: string
  agentEffort: string
  language: 'zh' | 'en'
  effects: 'performance' | 'quality'
  restore: boolean
  remember: boolean
  format: string
  zoom: number
  face: number
  space: number
  width: number
}

export const defaultLayout = { zoom: 100, face: 0, space: 1, width: 1 }
const defaults: Prefs = { ...defaultLayout, agentSpeed:'', agentModel:'', agentEffort:'', language: 'zh', effects: 'performance', format: 'current', restore: true, remember: true }
let current: Prefs = defaults
export function preferences() { return current }
function update(next: Prefs) {
  current = next
  window.dispatchEvent(new Event('preferences-changed'))
}
export function changePreferences(patch: Partial<Prefs>) {
  if (window.desk) {
    const next = window.desk.preferences(patch)
    if (next) update(next)
  } else {
    const next = { ...current, ...patch }
    localStorage.setItem('mdtex-settings', JSON.stringify(next))
    update(next)
  }
}
export function initPreferences() {
  const host=window as Window&{shellPrefs?:{get:()=>Prefs|null}}
  if (window.desk||host.shellPrefs) {
    current = (window.desk?.preferences()??host.shellPrefs?.get()) ?? defaults
    window.addEventListener('desk-preferences', e => update((e as CustomEvent<Prefs>).detail))
  } else {
    try { current = { ...defaults, ...JSON.parse(localStorage.getItem('mdtex-settings') ?? '{}') } }
    catch { current = defaults }
  }
}
