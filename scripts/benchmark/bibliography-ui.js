async (page) => {
  await page.addInitScript(() => {
    localStorage.clear()
    const files = fetch('/@fs/E:/codex quick develop/MDTeX/_mdtex_internal/app/output/benchmark/bibliography-fixture.json').then(r => r.json())
    window.__bibReads = []
    window.mdtex = {
      openDocuments: async () => [{ path: 'C:/bib/draft.tex', content: (await files)['draft.tex'] }],
      consumeExternalOpenPaths: async () => [], onOpenDocumentPaths: () => () => {},
      readTextFile: async ({ targetPath }) => {
        window.__bibReads.push(targetPath)
        const content = (await files)[targetPath]
        if (content === undefined) throw Error('Unavailable test resource')
        return { path: 'C:/bib/' + targetPath, content }
      },
      getPathInfo: async ({ targetPath }) => ({ path: targetPath, exists: targetPath in await files, isFile: targetPath in await files }),
      resolveAssetUrl: (_base, target) => target,
      readBinaryFile: async () => { throw Error('No image data in bibliography test') },
      windowControls: { isMaximized: async () => false, onMaximizedChange: () => () => {} },
      getExportToolStatus: async () => ({}),
    }
  })
  await page.reload()
  await page.locator('.app-command-trigger').click()
  await page.getByRole('button', { name: 'Open…', exact: true }).click()
  await page.waitForFunction(() => document.querySelectorAll('.preview-document .csl-entry').length > 0, null, { timeout: 20000 })
  const result = await page.evaluate(() => {
    const root = document.querySelector('.preview-document')
    const links = [...root.querySelectorAll('a[href^="#"]')].filter(a => /bib|ref|cite/.test(a.getAttribute('href')))
    const unresolved = links.filter(a => !document.getElementById(decodeURIComponent(a.getAttribute('href').slice(1))))
    return { bibReads: window.__bibReads, entries: root.querySelectorAll('.csl-entry').length, referenceLinks: links.length,
      citations: root.querySelectorAll('.mdtex-citation-rendered').length,
      unresolvedCitations: [...root.querySelectorAll('.mdtex-citation.unresolved')].map(node => node.textContent),
      unresolvedTargets: unresolved.map(a => a.getAttribute('href')), hasKm3Paper: root.textContent.includes('Observation of an ultra-high-energy') }
  })
  if (result.entries < 1 || result.citations < 1 || result.unresolvedCitations.length || result.unresolvedTargets.length || result.bibReads.includes('draft.bbl')) throw Error(JSON.stringify(result))
  await page.getByRole('button', { name: 'Reading', exact: true }).click()
  await page.getByRole('button', { name: 'Source', exact: true }).click()
  await page.waitForFunction(() => document.querySelectorAll('.preview-document .csl-entry').length > 0)
  return result
}
