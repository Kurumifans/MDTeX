import test from 'node:test'
import assert from 'node:assert/strict'
import { parseTexDocumentSource } from '../src/lib/texDocumentAdapter.ts'
import { loadTexProject, parseTexProject } from '../src/lib/texProject.ts'
import { maskTexCommentEnvironments } from '../src/lib/texComments.ts'

test('comments do not define macros, bibliography, document boundaries or visible objects', () => {
  const source = ['\\begin{comment}', '\\begin{document}', '\\title{Hidden}', '\\newcommand{\\bad}{BAD}', '\\bibliography{secret}', '\\end{comment}',
    '\\begin{document}', 'Before.', '\\begin{comment}', '\\end{document}', '$bad$ \\cite{hidden}', '\\end{comment}', 'After.', '\\end{document}'].join('\n')
  const parsed = parseTexDocumentSource(source)
  assert.match(parsed.body, /Before\./); assert.match(parsed.body, /After\./)
  assert.doesNotMatch(parsed.body, /Hidden|BAD|bad|hidden|comment/)
  assert.equal(parsed.metadata.title, null)
  assert.deepEqual(parsed.metadata.bibliography, [])
  assert.equal(parsed.katexMacros['\\bad'], undefined)
  assert.equal(parsed.compatibilityDebug.blocks.find(a => a.markdown.includes('After'))?.sourceLineEnd, 13)
})
test('commented dependencies never trigger filesystem reads or image probes', async () => {
  const source = '\\begin{document}\n\\begin{comment}\n\\input{secret}\n\\bibliography{hidden}\n\\includegraphics{private}\n\\end{comment}\nVisible.\n\\end{document}'
  const project = await loadTexProject({ path: 'main.tex', content: source }, async () => { assert.fail('Unexpected read') }, async () => { assert.fail('Unexpected probe') })
  assert.match(parseTexProject(project).body, /Visible/)
  assert.equal(project.locations.length, source.split('\n').length)
})
test('unclosed comments are diagnosed without exposing the excluded tail', () => {
  const parsed = parseTexDocumentSource('\\begin{document}\nBefore.\n\\begin{comment}\nSecret.\n\\end{document}')
  assert.match(parsed.body, /Before/); assert.doesNotMatch(parsed.body, /Secret/)
  assert.equal(parsed.diagnostics.find(d => d.code === 'TEX_UNCLOSED_COMMENT').line, 3)
})
test('literal listings and percent-commented markers do not start exclusion', () => {
  for (const env of ['verbatim', 'verbatim*', 'lstlisting', 'minted']) {
    const source = `\\begin{${env}}\n\\begin{comment}\nKeep\n\\end{${env}}\nAfter`
    assert.equal(maskTexCommentEnvironments(source).lines.join('\n'), source)
  }
  const source = '% \\begin{comment}\nKeep'
  assert.equal(maskTexCommentEnvironments(source).lines.join('\n'), source)
})
test('plain delimiters discard arbitrary unbalanced text and preserve later lines', () => {
  const result = maskTexCommentEnvironments('A\n\\comment\n{ $ % \\input{bad}\n\\begin{comment}\n\\endcomment\nB')
  assert.equal(result.lines.join('\n'), 'A\n\n\n\n\nB')
  assert.equal(result.unclosedLine, null)
})
