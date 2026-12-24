import assert from 'node:assert/strict'
import test from 'node:test'
import MarkdownIt from 'markdown-it'
import { TEX_COMMAND_WRAPPERS, buildTexFigure } from '../src/lib/texCommands.ts'
import { parseTexDocumentSource } from '../src/lib/texDocumentAdapter.ts'
const parse = body => parseTexDocumentSource(`\\begin{document}\n${body}\n\\end{document}`)
const render = body => new MarkdownIt({html:true}).render(parse(body).body)

test('every offered TeX wrapper translates without unsupported body blocks', () => {
  for (const [command, [prefix, suffix, fallback]] of Object.entries(TEX_COMMAND_WRAPPERS)) {
    const result = parse(prefix + fallback + suffix)
    assert.ok(!result.compatibilityDebug.blocks.some(b => b.unsupported), command)
    assert.ok(!result.body.includes('\\paragraph{') && !result.body.includes('\\subparagraph{'), command)
  }
})
test('heading levels, quote and horizontal rule render as structure', () => {
  const html = render(String.raw`Before
\paragraph{Fourth \textbf{heading}}
\subparagraph{Fifth heading}
\begin{quote}
Quoted \emph{text}.

Second paragraph.
\end{quote}
\noindent\rule{\linewidth}{0.4pt}
After`)
  assert.match(html, /<h5>Fourth <strong>heading<\/strong><\/h5>/)
  assert.match(html, /<h6>Fifth heading<\/h6>/)
  assert.match(html, /<blockquote>[\s\S]*<em>text<\/em>[\s\S]*Second paragraph\.[\s\S]*<\/blockquote>/)
  assert.match(html, /<hr>/)
})
test('verbatim preserves percent, whitespace and literal markup', () => {
  const html = render(String.raw`\begin{verbatim}
  100% & <script>alert(1)</script>
\textbf{literal} **literal**
\end{verbatim}`)
  assert.match(html, /<pre><code>  100% &amp; &lt;script&gt;/)
  assert.ok(html.includes('\\textbf{literal} **literal**'))
  assert.ok(!html.includes('<script>'))
})
test('direct link, image, citation and reference templates translate', () => {
  assert.match(render(String.raw`\href{https://}{link text}`), /href="https:\/\/"/)
  assert.match(render(buildTexFigure('./figure.png', 'Image')), /<img[^>]+src="\.\/figure.png"/)
  assert.ok(parse(String.raw`\cite{key} \ref{eq:label}`).body.includes('@key'))
})

test('inserted table retains its caption before a label is added', () => {
  const [prefix, suffix, body] = TEX_COMMAND_WRAPPERS['insert-table']
  const html = render(prefix + body + suffix)
  assert.match(html, /<table>/)
  assert.match(html, /Table: Caption/)
})
