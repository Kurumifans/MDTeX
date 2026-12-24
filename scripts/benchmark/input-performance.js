async (page) => {
  const parameters = await page.evaluate(() => Object.fromEntries(new URL(location.href).searchParams))
  const id = parameters.id
  const engine = parameters.engine || 'current'
  const run = parameters.run || `input-${engine}`
  if (!id) throw Error('Provide ?id=<development paper>&engine=baseline|current')
  await page.addInitScript(({ id }) => {
    localStorage.clear()
    const paper = fetch(`/__benchmark/paper?id=${id}`).then(response => response.json())
    const resolve = target => target.replace(/^C:\/benchmark\//, '')
    const asset = target => `${location.origin}/__benchmark/asset?id=${id}&path=${encodeURIComponent(resolve(target))}`
    window.mdtex = {
      openDocuments: async () => { const data = await paper; return [{ path: `C:/benchmark/${data.entryFile}`, content: data.files[data.entryFile] }] },
      consumeExternalOpenPaths: async () => [], onOpenDocumentPaths: () => () => {},
      readTextFile: async ({ targetPath }) => { const data = await paper; const name = resolve(targetPath); if (!(name in data.files)) throw Error('Missing ' + name); return { path: `C:/benchmark/${name}`, content: data.files[name] } },
      getPathInfo: async ({ targetPath }) => { const data = await paper; const name = resolve(targetPath); return { path: name, exists: data.assets.includes(name), isFile: data.assets.includes(name) } },
      resolveAssetUrl: (_base, target) => /^https?:/.test(target) ? target : asset(target),
      readBinaryFile: async ({ targetPath }) => { const response = await fetch(asset(targetPath)); if (!response.ok) throw Error('Missing asset'); return { path: targetPath, data: new Uint8Array(await response.arrayBuffer()) } },
      windowControls: { isMaximized: async () => false, onMaximizedChange: () => () => {} },
      getExportToolStatus: async () => ({}),
    }
  }, { id })
  await page.reload()
  await page.locator('.app-command-trigger').click()
  await page.getByRole('button', { name: 'Open…', exact: true }).click()
  await page.locator('.source-panel-header').waitFor()
  await page.waitForTimeout(3000)
  await page.getByRole('textbox').click()
  // Move to the actual document body using CodeMirror's own view, not DOM text offsets.
  await page.evaluate(async () => {
    const data = await (await fetch(`/__benchmark/paper?id=${new URL(location.href).searchParams.get('id')}`)).json()
    const { EditorView } = await import(data.clientUrl)
    const view = EditorView.findFromDOM(document.querySelector('.cm-editor'))
    const source = view.state.doc.toString()
    const end = source.lastIndexOf('\\end{document}')
    const position = end >= 0 ? end : source.length
    view.dispatch({ selection: { anchor: position } })
    view.focus()
  })
  await page.keyboard.insertText('\nBenchmark input ')
  await page.waitForTimeout(1000)
  await page.evaluate(() => {
    window.__frames = []; window.__tasks = []; window.__updates = []
    window.__inputCount = 0; window.__acknowledged = 0; window.__lastInputAt = 0
    document.addEventListener('input', () => { const start = performance.now(); window.__lastInputAt = start; window.__inputCount++; requestAnimationFrame(() => window.__frames.push(performance.now() - start)) }, true)
    window.__previewObserver = new MutationObserver(() => {
      if (window.__inputCount > window.__acknowledged && document.querySelector('.preview-document')?.textContent.includes('Benchmark input ' + 'x'.repeat(window.__inputCount))) {
        window.__updates.push(performance.now() - window.__lastInputAt)
        window.__acknowledged = window.__inputCount
      }
    })
    window.__previewObserver.observe(document.querySelector('.preview-document'), { childList: true, subtree: true, characterData: true })
    window.__observer = new PerformanceObserver(list => window.__tasks.push(...list.getEntries().map(entry => entry.duration)))
    window.__observer.observe({ type: 'longtask', buffered: false })
  })
  for (let i = 0; i < 40; i++) {
    await page.keyboard.insertText('x')
    await page.waitForTimeout(i % 10 === 9 ? 500 : 45)
  }
  await page.waitForTimeout(1200)
  await page.waitForFunction(() => window.__acknowledged === 40, { timeout: 15000 })
  const result = await page.evaluate(() => {
    window.__observer.disconnect()
    window.__previewObserver.disconnect()
    const values = window.__frames.sort((a, b) => a - b)
    const percentile = p => values[Math.min(values.length - 1, Math.ceil(values.length * p) - 1)]
    return { samples: values.length, p50: percentile(.5), p95: percentile(.95), max: values.at(-1),
      longTasks: window.__tasks, memory: performance.memory?.usedJSHeapSize,
      previewUpdates: window.__updates, finalPreviewAcknowledged: window.__acknowledged,
      definition: 'Body input event to next animation frame; 40 inserts with 45 ms cadence and periodic 500 ms pauses. Includes main-thread scheduling, not GPU presentation or native Electron.' }
  })
  const saved = await page.evaluate(async ({ id, engine, run, result }) => {
    const response = await fetch(`/__benchmark/result?id=${id}&run=${encodeURIComponent(run)}`, { method: 'POST', body: JSON.stringify({ id, engine, ...result }) })
    return { ok: response.ok, body: await response.text() }
  }, { id, engine, run, result })
  if (!saved.ok) throw Error(saved.body)
  return { id, engine, ...result }
}
