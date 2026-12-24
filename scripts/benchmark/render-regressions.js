async (page) => {
  return await page.evaluate(async () => {
    const { renderMarkdown, renderMarkdownAsync } = await import('/src/lib/renderMarkdown.ts')
    const { parseSourceByFormat } = await import('/src/lib/documentParser.ts')
    const { updatePreviewDom } = await import('/src/lib/previewDom.ts')
    const cases = [
      ['markdown', '# Title\n\nHello $x^2$.\n\n<script>alert(1)</script>\n\n![image](image.png)'],
      ['tex', String.raw`\newcommand{\value}{x}\begin{document}
\section{Test}
Text $\value^2$.
\begin{equation}\label{one}E=mc^2\end{equation}
Equation~\eqref{one}.
\begin{theorem}Statement.\end{theorem}
\begin{proof}Proof.\end{proof}
\begin{unknown}Keep this.\end{unknown}
\end{document}`],
      ['tex', String.raw`\newcommand{\value}{y}\begin{document}Changed $\value^2$.\end{document}`],
      ['markdown', Array.from({ length: 250 }, (_, i) => `Paragraph ${i} $x_{${i}}$.`).join('\n\n')],
    ]
    for (const [format, source] of cases) {
      const parsed = parseSourceByFormat(source, format)
      const options = { parsedDocument: structuredClone(parsed), documentPath: null, bibliographyFiles: [] }
      const sync = renderMarkdown(options)
      const async = await renderMarkdownAsync({ ...options, parsedDocument: structuredClone(parsed) }, new AbortController().signal)
      if (sync.html !== async.html || JSON.stringify(sync.diagnostics) !== JSON.stringify(async.diagnostics) || JSON.stringify(sync.stats) !== JSON.stringify(async.stats)) throw Error('Sync/async mismatch')
      const root = document.createElement('div')
      updatePreviewDom(root, async.html, async.blocks)
      const reference = document.createElement('div'); reference.innerHTML = sync.html
      if (root.innerHTML !== reference.innerHTML) {
        const index = [...root.innerHTML].findIndex((char, i) => char !== reference.innerHTML[i])
        throw Error('Block serialization mismatch: ' + JSON.stringify({ format, index, actual: root.innerHTML.slice(Math.max(0,index-80),index+160), expected: reference.innerHTML.slice(Math.max(0,index-80),index+160) }))
      }
    }
    const root = document.createElement('div')
    const before = ['<p>A</p>', '<figure>image</figure>', '<p>A</p>', '\n', '<!--note-->']
    updatePreviewDom(root, before.join(''), before)
    const first = root.childNodes[0], figure = root.childNodes[1], second = root.childNodes[2]
    figure.append(document.createElement('canvas'))
    const after = ['<p>Changed</p>', ...before]
    updatePreviewDom(root, after.join(''), after)
    if (root.childNodes[1] !== first || root.childNodes[2] !== figure || root.childNodes[3] !== second || !figure.querySelector('canvas')) throw Error('Unchanged/hydrated nodes replaced')
    const controller = new AbortController(); controller.abort()
    let cancelled = false
    try { await renderMarkdownAsync({ parsedDocument: parseSourceByFormat('Text', 'markdown'), documentPath: null, bibliographyFiles: [] }, controller.signal) }
    catch (error) { cancelled = error.name === 'AbortError' }
    if (!cancelled) throw Error('Cancellation ignored')
    const superseded = new AbortController()
    const pending = renderMarkdownAsync({ parsedDocument: parseSourceByFormat(Array.from({ length: 4000 }, (_, i) => `Block ${i}.`).join('\n\n'), 'markdown'), documentPath: null, bibliographyFiles: [] }, superseded.signal)
    superseded.abort()
    let interrupted = false
    try { await pending } catch (error) { interrupted = error.name === 'AbortError' }
    if (!interrupted) throw Error('In-flight cancellation ignored')
    const worker = new Worker('/src/workers/documentParser.worker.ts', { type: 'module' })
    const reply = await new Promise((resolve, reject) => {
      worker.onmessage = e => resolve(e.data)
      worker.onerror = reject
      worker.postMessage({ id: 1, input: { source: cases[1][1], format: 'tex', project: null } })
    })
    worker.terminate()
    if (JSON.stringify(reply.document) !== JSON.stringify(parseSourceByFormat(cases[1][1], 'tex'))) throw Error('Worker parser differs')
    return { syncAsyncParity: cases.length, duplicateBlocks: 'preserved', hydratedFigure: 'preserved', cancellation: 'passed', inFlightCancellation: 'passed', workerParity: 'passed' }
  })
}
