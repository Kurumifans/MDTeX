async (page) => {
  return await page.evaluate(async () => {
    const group = new URL(location.href).searchParams.get('group')
    const papers = (await (await fetch('/__benchmark/papers')).json()).filter(p => p.split === 'development' && (!group || p.group === group))
    const { loadTexProject, parseTexProject } = await import('/src/lib/texProject.ts')
    const { renderMarkdownAsync } = await import('/src/lib/renderMarkdown.ts')
    const { updatePreviewDom } = await import('/src/lib/previewDom.ts')
    const worker = new Worker('/src/workers/documentParser.worker.ts', { type: 'module' })
    const results = []
    try {
      for (const paper of papers) {
        const data = await (await fetch(`/__benchmark/paper?id=${paper.id}`)).json()
        const baselineUrl = data.clientUrl.split('/scripts/benchmark/')[0] + `/output/benchmark/runs/current-v3/${paper.id}.json`
        const before = await (await fetch(baselineUrl)).json()
        const normalize = value => value.replaceAll('\\', '/').replace(/^\.\//, '')
        window.mdtex = { resolveAssetUrl: (_base, target) => /^(https?:|data:)/.test(target) ? target : `${location.origin}/__benchmark/asset?id=${paper.id}&path=${encodeURIComponent(normalize(target))}` }
        const project = await loadTexProject({ path: data.entryFile, content: data.files[data.entryFile] }, async (_base, target) => {
          if (!(target in data.files)) throw Error('Missing project file: ' + target)
          return { path: target, content: data.files[target] }
        }, async (_base, target) => data.assets.includes(normalize(target)))
        const parsed = await new Promise((resolve, reject) => {
          worker.onmessage = e => e.data.error ? reject(Error(e.data.error)) : resolve(e.data.document)
          worker.onerror = reject
          worker.postMessage({ id: 1, input: { source: data.files[data.entryFile], format: 'tex', project } })
        })
        if (JSON.stringify(parsed) !== JSON.stringify(parseTexProject(project))) throw Error('Worker parser mismatch: ' + paper.id)
        const bibliographyFiles = parsed.metadata.bibliography.filter(target => data.files[target]).map(target => ({ path: target, content: data.files[target] }))
        const rendered = await renderMarkdownAsync({ parsedDocument: parsed, documentPath: data.entryFile, bibliographyFiles }, new AbortController().signal)
        const root = document.createElement('div'), reference = document.createElement('div')
        updatePreviewDom(root, rendered.html, rendered.blocks)
        reference.innerHTML = before.html
        const result = { id: paper.id, workerParity: true, htmlEqual: rendered.html === before.html,
          finalDomEqual: root.innerHTML === reference.innerHTML,
          diagnosticsEqual: JSON.stringify(rendered.diagnostics) === JSON.stringify(before.diagnostics),
          statsEqual: JSON.stringify(rendered.stats) === JSON.stringify(before.stats) }
        const saved = await fetch(`/__benchmark/result?id=${paper.id}&run=responsive-parity`, { method: 'POST', body: JSON.stringify(result) })
        if (!saved.ok) throw Error(await saved.text())
        results.push(result)
        if (!result.finalDomEqual || !result.diagnosticsEqual || !result.statsEqual) throw Error('Corpus regression: ' + JSON.stringify(result))
      }
    } finally { worker.terminate() }
    return results
  })
}
