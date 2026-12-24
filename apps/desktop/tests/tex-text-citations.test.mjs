import assert from 'node:assert/strict'
import test from 'node:test'
import { parseTexDocumentSource as parse } from '../src/lib/texDocumentAdapter.ts'

test('the reported research paragraph translates all three textual citations', () => {
  const source = String.raw`Recent data-driven studies address complementary parts of this problem. \citet{du2025} used one year of solar activity and, in selected configurations, particle-flux history in an LSTM forecast. \citet{zhao2026} reconstructed proton spectra from contemporaneous neutron-monitor (NM) observations and assessed them using a random daily split. The former tests prediction beyond a chronological training interval; the latter tests spectral reconstruction within an observed solar-cycle sample. The delayed relation between polar fields and positively charged cosmic rays found by \citet{gong2025} further motivates inputs spanning several solar rotations and approximately one year. These approaches suggest that temporal information is valuable, without requiring the same model or input set at every horizon.`
  const parsed = parse(`\\begin{document}\n${source}\n\\bibliography{references}\n\\end{document}`)
  for (const key of ['du2025', 'zhao2026', 'gong2025']) assert.ok(parsed.body.includes(`[@${key}]{.mdtex-citet}`))
  assert.doesNotMatch(parsed.body, /\\citet/)
  assert.ok(!parsed.diagnostics.some(d => d.construct === 'citet'))
  assert.deepEqual(parsed.metadata.bibliography, ['references.bib'])
})

test('textual citation clusters, notes and adjacent punctuation retain citation mode', () => {
  const parsed = parse(String.raw`\begin{document}
\citet[see][p. 2]{du2025, zhao2026}; \citep{gong2025}. \cite{du2025}.
\end{document}`)
  assert.match(parsed.body, /see \[@du2025; @zhao2026\]\{\.mdtex-citet\}, p\. 2;/)
  assert.match(parsed.body, /\[@gong2025\]\./)
  assert.match(parsed.body, /\[@du2025\]\./)
})

test('textual citations inside math and verbatim are preserved for their own renderers', () => {
  const parsed = parse(String.raw`\begin{document}
$\text{\citet{du2025}}$

\begin{verbatim}
\citet{du2025}
\end{verbatim}
\end{document}`)
  assert.doesNotMatch(parsed.body, /mdtex-citet/)
})
