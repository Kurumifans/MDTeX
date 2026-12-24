import assert from 'node:assert/strict'
import test from 'node:test'
import { parseTexDocumentSource as parse } from '../src/lib/texDocumentAdapter.ts'
import { loadTexProject, parseTexProject } from '../src/lib/texProject.ts'

const reportedParagraph = String.raw`Sections~\ref{sec:data} and~\ref{sec:models} describe the data, prediction tasks, and models. Section~\ref{sec:results} presents the comparisons, Section~\ref{sec:product} introduces the continuous product and solar scenarios, and Sections~\ref{sec:discussion} and~\ref{sec:conclusions} give the physical interpretation and conclusions.`

test('the reported forward section references register all heading targets', () => {
  const names = ['data', 'models', 'results', 'product', 'discussion', 'conclusions']
  const source = `\\begin{document}\n${reportedParagraph}\n\n${names.map(name => `\\section{${name}}\n\\label{sec:${name}}`).join('\n\n')}\n\\end{document}`
  const parsed = parse(source)
  for (const [index, name] of names.entries()) {
    assert.ok(parsed.body.includes(`@sec:sec:${name}`))
    assert.ok(parsed.body.includes(`data-label="sec:sec:${name}" data-number="${index + 1}"`))
  }
  assert.doesNotMatch(parsed.body, /\[ref:|\\ref/)
  assert.equal(parsed.compatibilityDebug.normalizedLabels.filter(label => label.kind === 'sec').length, 6)
})

test('section hierarchy resets children and unnumbered sections have no invented target', () => {
  const parsed = parse(String.raw`\begin{document}
\section{One}\label{first}
\subsection{Sub}\label{sub}
\subsubsection{Deep}\label{deep}
\section*{Unnumbered}\label{sec:star}
\section{Two}\label{second}
\subsection{Sub two}\label{subtwo}
See \ref{first}, \ref{sub}, \ref{deep}, \ref{second}, \ref{subtwo}, \ref{sec:star}.
\end{document}`)
  for (const [label, number] of [['first','1'], ['sub','1.1'], ['deep','1.1.1'], ['second','2'], ['subtwo','2.1']]) {
    assert.ok(parsed.body.includes(`data-label="sec:${label}" data-number="${number}"`))
    assert.ok(parsed.body.includes(`@sec:${label}`))
  }
  assert.ok(!parsed.body.includes('data-label="sec:sec:star"'))
})

test('multiline headings with short titles preserve formatting, aliases and original anchor ranges', () => {
  const parsed = parse(String.raw`\begin{document}
\section[Short]{Data and
\textbf{prediction} tasks}\label{sec:data}\label{alias} Following text.
See \ref{alias}.
\end{document}`)
  const heading = parsed.compatibilityDebug.blocks.find(block => block.kind === 'heading')
  assert.equal(heading.sourceLineStart, 2)
  assert.equal(heading.sourceLineEnd, 3)
  assert.match(heading.markdown, /Data and \*\*prediction\*\* tasks/)
  assert.match(heading.markdown, /data-label="sec:alias" data-number="1"/)
  assert.match(parsed.body, /Following text/)
})

test('formula labels and verbatim examples do not masquerade as section labels', () => {
  const parsed = parse(String.raw`\begin{document}
\section{One}\label{sec:one}
\begin{verbatim}
\section{Fake}\label{sec:fake}
\end{verbatim}
\begin{equation}x=1\label{eq:x}\end{equation}
\section{Two}\label{sec:two}
See \ref{eq:x} and \ref{sec:two}.
\end{document}`)
  const labels = parsed.compatibilityDebug.normalizedLabels
  assert.equal(labels.find(label => label.rawLabel === 'eq:x').kind, 'eq')
  assert.equal(labels.some(label => label.rawLabel === 'sec:fake'), false)
  assert.match(parsed.body, /data-label="sec:sec:two" data-number="2"/)
})

test('reference braces separate section keys from adjacent punctuation', () => {
  const parsed = parse(String.raw`\begin{document}
\section{Data}\label{sec:data}
Section~\ref{sec:data}: Next; \ref{sec:data}suffix.
\end{document}`)
  assert.match(parsed.body, /@sec:sec:data&#58;/)
  assert.match(parsed.body, /@sec:sec:data&#115;uffix/)
})

test('section targets from included files retain project source locations', async () => {
  const project = await loadTexProject({path:'main.tex',content:String.raw`\begin{document}
See \ref{sec:data}.
\input{data}
\end{document}`}, async () => ({path:'data.tex',content:String.raw`\section{Data}\label{sec:data}`}))
  const parsed = parseTexProject(project)
  assert.match(parsed.body, /data-label="sec:sec:data" data-number="1"/)
  const heading = parsed.compatibilityDebug.blocks.find(block => block.kind === 'heading')
  assert.equal(heading.sourceFile, 'data.tex')
  assert.equal(heading.originalLineStart, 1)
})
