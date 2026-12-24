import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/jetbrains-mono'
import '@fontsource-variable/jetbrains-mono/wght-italic.css'
import '@fontsource-variable/stix-two-text'
import '@fontsource-variable/stix-two-text/wght-italic.css'

import './index.css'
import App from './App.tsx'
import { initializeEffects } from './lib/visualEffects'
import { initAppearance } from './lib/appearance'
import './workspace.css'
import './pane.css'
import './lib/markdownTypography.css'
initAppearance()
initializeEffects()

async function start() {
  const api = window.mdtex as { initialMarkdown?: () => Promise<MdtexDocument[] | null> } | undefined
  const first = await api?.initialMarkdown?.()
  const seed = { document: first?.[0] }
  if(window.desk&&window.localStorage.getItem('mdtex-open-session-v1')?.includes('"reviewData":'))await import('./lib/agentReview')
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App seed={seed} />
    </StrictMode>,
  )
}
async function fonts() {
  await Promise.all([
    import('@fontsource-variable/noto-sans-sc/index.css'),
    import('@fontsource-variable/noto-serif-sc/index.css'),
  ])
  if (window.desk?.preparing) {
    const text = document.querySelector('.cm-content')?.textContent?.slice(0, 2400)
    if (text) await document.fonts.load('16px "Noto Sans SC Variable"', text)
  }
}
void start().then(() => {
  const prepare = () => void fonts().catch(() => undefined)
  if (window.desk?.preparing) setTimeout(prepare, 0)
  else requestIdleCallback(prepare, { timeout: 1500 })
})
