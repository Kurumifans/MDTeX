import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTexProject, parseTexProject } from '../src/lib/texProject.ts'

const root = { path: 'paper/main.tex', content: '\\begin{document}\n\\input{sections/a}\nAfter.\n\\end{document}' }
test('readable BibTeX databases take priority over generated package-specific BBL', async () => {
  const reads = []
  const source = '\\begin{document}\nSee \\cite{new}.\n\\bibliography {ref, extra.bib}\n\\end{document}'
  const project = await loadTexProject({ path: 'main.tex', content: source }, async (_entry, target) => {
    reads.push(target)
    if (target.endsWith('.bib')) return { path: target, content: '@article{new,title={New title}}' }
    return { path: 'main.bbl', content: '\\providecommand{\\href}[2]{#2}\\begingroup\\begin{thebibliography}{1}\n\\bibitem{old} Old title.\n\\end{thebibliography}' }
  })
  assert.deepEqual(reads, ['ref.bib', 'extra.bib'])
  const parsed = parseTexProject(project)
  assert.deepEqual(parsed.metadata.bibliography, ['ref.bib', 'extra.bib'])
  assert.doesNotMatch(parsed.body, /tex-bib-|Old title/)
  assert.match(parsed.body, /@new/)
})
test('generated bibliography remains available when BibTeX sources are absent', async () => {
  const project = await loadTexProject({ path: 'main.tex', content: '\\begin{document}\nSee \\cite{a}.\n\\bibliography{missing}\n\\end{document}' }, async (_entry, target) => {
    if (target !== 'main.bbl') throw Error('missing')
    return { path: target, content: '\\begin{thebibliography}{1}\n\\bibitem{a} First author.\n\\end{thebibliography}' }
  })
  const parsed = parseTexProject(project)
  assert.match(parsed.body, /id="tex-bib-1"/)
  assert.match(parsed.body, /href="#tex-bib-1"/)
})
test('missing BibTeX and BBL keep the database target for the resource diagnostic', async () => {
  const project = await loadTexProject({ path: 'main.tex', content: '\\begin{document}\n\\bibliography{missing}\n\\end{document}' }, async () => { throw Error('missing') })
  assert.deepEqual(parseTexProject(project).metadata.bibliography, ['missing.bib'])
})
test('project expansion keeps entry coordinates and original child coordinates', async () => {
  const project = await loadTexProject(root, async (entry, target) => {
    assert.equal(entry, root.path)
    assert.equal(target, 'sections/a.tex')
    return { path: 'paper/sections/a.tex', content: 'Child paragraph.\n\nSecond paragraph.' }
  })
  const parsed = parseTexProject(project)
  assert.match(parsed.body, /Child paragraph/)
  assert.match(parsed.body, /After\./)
  const child = parsed.previewAnchors.find(a => a.sourceFile.endsWith('/a.tex') && a.originalLineStart === 3)
  assert.equal(child.sourceLineStart, 2)
  assert.match(parsed.body, /data-original-start="3"/)
})
test('missing and cyclic inputs preserve visible source and structured diagnostics', async () => {
  const cycle = await loadTexProject(root, async () => root)
  assert.equal(cycle.diagnostics[0].code, 'TEX_PROJECT_INPUT')
  assert.match(cycle.source, /\\input/)
  const missing = await loadTexProject(root, async () => { throw Error('not found') })
  assert.match(missing.diagnostics[0].message, /not found/)
  assert.equal(missing.diagnostics[0].sourceLine, 2)
})
test('verbatim, commented, conditional and inline includes are not executed', async () => {
  let calls = 0
  const content = '% \\input{secret}\n\\begin{verbatim}\n\\input{secret}\n\\end{verbatim}\n\\iffalse\n\\input{secret}\n\\fi\nText \\input{secret}'
  const project = await loadTexProject({ path: 'main.tex', content }, async () => { calls++; throw Error('should not read') })
  assert.equal(calls, 0)
  assert.equal(project.source, content)
})
test('project byte limit returns complete original entry, never a truncated body', async () => {
  const project = await loadTexProject(root, async () => ({ path: 'large.tex', content: 'x'.repeat(4_000_001) }))
  assert.equal(project.source, root.content)
  assert.equal(project.diagnostics[0].code, 'TEX_PROJECT_LIMIT')
})
test('unknown environment remains visible and escaped while preamble stays out of preview', () => {
  const parsed = parseTexProject({ entryFile: 'main.tex', files: [], diagnostics: [],
    source: '\\documentclass{article}\n\\begin{document}\n\\begin{unknown}\nImportant <script> data.\n\\end{unknown}\n\\end{document}',
    locations: Array.from({ length: 6 }, (_, i) => ({ file: 'main.tex', line: i + 1, entryLine: i + 1 })) })
  assert.match(parsed.body, /Important &lt;script&gt; data/)
  assert.doesNotMatch(parsed.body, /LaTeX preamble/)
  assert.ok(parsed.diagnostics.some(d => d.code === 'TEX_UNSUPPORTED_STRUCTURE'))
})
