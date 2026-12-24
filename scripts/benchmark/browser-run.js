async (page) => {
  // Configure with URL: /__benchmark/view?run=baseline&engine=baseline&split=development
  const options = await page.evaluate(() => Object.fromEntries(new URL(location.href).searchParams))
  const run = options.run || 'baseline'
  const engine = options.engine || 'baseline'
  const completed = new Set((options.completed || '').split(',').filter(Boolean))
  const papers = await page.evaluate(async () => (await fetch('/__benchmark/papers')).json())
  const results = []
  for (const paper of papers.filter(p => !completed.has(p.id) && p.split === (options.split || 'development') && (!options.group || p.group === options.group))) {
    const result = await page.evaluate(async ({ id, engine }) => {
      const data = await (await fetch(`/__benchmark/paper?id=${id}`)).json()
      if (!data.entryFile || !data.files[data.entryFile]) return { id, error: 'Ambiguous/missing entry file', candidates: data.entryCandidates, verdict: 'unverified' }
      const prefix = engine === 'baseline' ? '/.benchmark-baseline/src' : '/src'
      await import(`${prefix}/App.css`)
      await import(`${prefix}/index.css`)
      const { katex } = await import(data.clientUrl)
      const { parseTexDocumentSource } = await import(`${prefix}/lib/texDocumentAdapter.ts`)
      const { renderMarkdown } = await import(`${prefix}/lib/renderMarkdown.ts`)
      const normalize = value => value.replaceAll('\\', '/').replace(/^\.\//, '')
      const resource = raw => {
        if (/^(?:https?:|data:)/.test(raw)) return raw
        const key = normalize(raw)
        return `${location.origin}/__benchmark/asset?id=${id}&path=${encodeURIComponent(key)}`
      }
      window.mdtex = { resolveAssetUrl: (_base, target) => resource(target), readBinaryFile: async ({ targetPath }) => {
        const response = await fetch(resource(targetPath)); if (!response.ok) throw Error('Missing asset: ' + targetPath)
        return { path: targetPath, data: new Uint8Array(await response.arrayBuffer()) }
      } }
      let project = null
      if (engine !== 'baseline') {
        const { loadTexProject } = await import('/src/lib/texProject.ts')
        project = await loadTexProject({ path: data.entryFile, content: data.files[data.entryFile] }, async (_base, target) => {
          if (!Object.hasOwn(data.files, target)) throw Error('Missing project file: ' + target)
          return { path: target, content: data.files[target] }
        }, async (_base, target) => data.assets.includes(normalize(target)))
      }
      const { parseTexProject } = engine !== 'baseline' ? await import('/src/lib/texProject.ts') : {}
      const parse = () => project ? parseTexProject(project) : parseTexDocumentSource(data.files[data.entryFile])
      const samples = []
      let parsed, rendered
      for (let i = 0; i < 4; i++) {
        const start = performance.now()
        parsed = parse()
        const parseMs = performance.now() - start
        if (engine === 'baseline') parsed.body = parsed.body.replace(/<mdtex-raw-block\b[^>]*>[\s\S]*?<\/mdtex-raw-block>\s*/g, '')
        const bibliographyFiles = parsed.metadata.bibliography.filter(target => data.files[target]).map(target => ({ path: target, content: data.files[target] }))
        rendered = renderMarkdown({ parsedDocument: parsed, documentPath: data.entryFile, bibliographyFiles })
        samples.push({ parseMs, totalMs: performance.now() - start })
      }
      document.querySelector('main').innerHTML = rendered.html
      await document.fonts.ready
      const { hydratePdfFigurePreviews } = await import(`${prefix}/lib/pdfFigurePreview.ts`)
      hydratePdfFigurePreviews({ root: document.querySelector('main'), documentPath: data.entryFile })
      const deadline = performance.now() + 15000
      while (document.querySelector('.mdtex-pdf-preview.is-loading') && performance.now() < deadline)
        await new Promise(resolve => setTimeout(resolve, 100))
      const images = await Promise.all([...document.querySelectorAll('main img')].map(async img => {
        if (!img.complete) await Promise.race([new Promise(resolve => { img.onload = resolve; img.onerror = resolve }), new Promise(resolve => setTimeout(resolve, 5000))])
        return { src: img.getAttribute('src'), loaded: img.complete && img.naturalWidth > 0 }
      }))
      const pdfChecks = [...document.querySelectorAll('[data-pdf-src]')].map(node => ({ src: node.dataset.pdfSrc,
        hydrated: !!node.querySelector('img')?.naturalWidth, error: node.classList.contains('is-error'), pending: node.classList.contains('is-loading') }))
      const blocks = parsed.compatibilityDebug?.blocks ?? []
      const unsupported = blocks.filter(b => b.unsupported && !['preamble', 'trailer'].includes(b.environment))
      const mathErrors = [...document.querySelectorAll('.katex-error')].map(node => ({ text: node.textContent, message: node.getAttribute('title') }))
      const formulaCandidates = [...parsed.body.matchAll(/(?<!\\)\$\$([\s\S]*?)(?<!\\)\$\$|(?<!\\)\$([^$\n]+?)(?<!\\)\$/g)]
      for (const match of formulaCandidates) {
        const expression = match[1] ?? match[2]
        try { katex.renderToString(expression, { displayMode: match[1] !== undefined, throwOnError: true, strict: 'ignore', macros: { ...parsed.katexMacros } }) }
        catch (error) { mathErrors.push({ text: expression, message: String(error) }) }
      }
      return { id, version: data.version, group: data.group, split: data.split, engine, entryFile: data.entryFile,
        sourceSha256: data.sourceSha256, pdfSha256: data.pdfSha256, samples,
        cold: samples[0], warm: samples.slice(1), diagnostics: rendered.diagnostics, stats: rendered.stats,
        unsupported, mathErrors, images, pdfChecks, blocks, html: rendered.html,
        previewText: document.querySelector('main').textContent,
        projectFiles: project?.files.map(file => file.path) ?? [data.entryFile],
        memory: performance.memory ? { usedJSHeapSize: performance.memory.usedJSHeapSize } : null,
        verdict: 'unverified', review: 'Automated observations only; PDF semantic correspondence not certified.' }
    }, { id: paper.id, engine })
    const saved = await page.evaluate(async ({ result, run }) => {
      const response = await fetch(`/__benchmark/result?id=${result.id}&run=${run}`, { method: 'POST', body: JSON.stringify(result) })
      return { ok: response.ok, body: await response.text() }
    }, { result, run })
    if (!saved.ok) throw Error(saved.body)
    await page.screenshot({ path: `output/benchmark/runs/${run}/${paper.id}.png`, fullPage: false })
    results.push({ id: paper.id, error: result.error, unsupported: result.unsupported?.length, diagnostics: result.diagnostics?.length, mathErrors: result.mathErrors?.length })
  }
  return results
}
