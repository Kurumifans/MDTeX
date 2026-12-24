// Run with node scripts/check-native-fallbacks.mjs from the repository root.
// These are minimized examples for the renderer after semantic expansion, not TeX compiler input.
import { createRequire } from 'node:module'
import { diagrams } from '../apps/desktop/src/tex/semantics/diagram.ts'
const katex = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('katex')
const raw = String.raw
const cases = [
  ['2503.19198', raw`x\eqnum{ }`, true, 'eqnum'],
  ['2503.14872', raw`x\begin{equation}y\end{equation}`, false, 'display mode'],
  ['2503.14872', raw`x\begin{eqnarray}y\end{eqnarray}`, false, 'eqnarray'],
  ['2407.08360 / 2207.03512', raw`x\footnote{note}`, true, 'footnote'],
  ['2407.09256', raw`x=\left(\begin{tikzcd}A\arrow{r}&B\end{tikzcd}\right)`, true, 'diagram context'],
  ['2207.12826', raw`\ifx a b\else c\fi`, false, 'ifx'],
  ['2207.01729', raw`\vrule width5pt height5pt depth0pt`, true, 'vrule'],
  ['2407.21238', raw`\text{\tnote{2}}`, false, 'tnote'],
]
for (const [paper, value, displayMode, expected] of cases) {
  const render = (tex) => katex.renderToString(tex, { displayMode, trust: false, strict: 'ignore' })
  let reason = ''
  try {
    if (!diagrams(value, render)) render(value)
  } catch (e) {
    reason = e.message.split(' at position')[0]
  }
  if (!reason.includes(expected)) throw Error('Review changed fallback: ' + paper + ' ' + reason)
  console.log(JSON.stringify({ paper, value, displayMode, reason }))
}
