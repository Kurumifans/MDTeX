async (page) => {
  await page.addInitScript(() => {
    localStorage.clear()
    const files = {
      'C:/benchmark/main.tex': '\\documentclass{article}\n\\begin{document}\n\\input{chapter}\nAfter root text.\n\\end{document}',
      'C:/benchmark/chapter.tex': '\\section{Included chapter}\n\nChild paragraph with $ x $ and $ y $.\n\nSecond child paragraph.',
    }
    const resolve = (base, target) => target.startsWith('C:') ? target : base.slice(0, base.lastIndexOf('/') + 1) + target
    window.__reads = 0
    window.mdtex = {
      openDocuments: async () => [{ path: 'C:/benchmark/main.tex', content: files['C:/benchmark/main.tex'] }],
      openDocumentPaths: async paths => paths.map(path => ({ path, content: files[path] })),
      consumeExternalOpenPaths: async () => [], onOpenDocumentPaths: () => () => {},
      readTextFile: async ({ documentPath, targetPath }) => { window.__reads++; const path = resolve(documentPath, targetPath); if (!files[path]) throw Error('Missing'); return { path, content: files[path] } },
      getPathInfo: async ({ documentPath, targetPath }) => { const path = resolve(documentPath, targetPath); return { path, exists: path in files, isFile: path in files } },
      resolveAssetUrl: (_base, target) => target,
      windowControls: { isMaximized: async () => false, onMaximizedChange: () => () => {} },
      getExportToolStatus: async () => ({}),
    }
  })
  await page.reload()
  await page.locator('.app-command-trigger').click()
  await page.getByRole('button', { name: 'Open…', exact: true }).click({ timeout: 5000 })
  await page.locator('.preview-document').getByText('Child paragraph with', { exact: false }).waitFor()
  const before = await page.evaluate(() => ({ reads: window.__reads, text: document.querySelector('.preview-document').textContent }))
  await page.getByRole('button', { name: 'Reading', exact: true }).click()
  await page.getByRole('button', { name: 'Source', exact: true }).click()
  await page.locator('.preview-document').getByText('Second child paragraph.', { exact: true }).dblclick()
  await page.getByRole('button', { name: 'chapter.tex', exact: true }).waitFor()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await page.keyboard.insertText('CHILD EDITED')
  const result = await page.evaluate(() => ({ text: document.querySelector('.cm-content').textContent, reads: window.__reads,
    tabs: [...document.querySelectorAll('.document-tab')].map(tab => tab.textContent) }))
  if (!result.text.includes('CHILD EDITED') || result.text.includes('Second child paragraph.') || !result.text.includes('Included chapter')) throw Error('Reverse jump did not select the exact child block: ' + JSON.stringify(result))
  await page.getByRole('button', { name: 'main.tex', exact: true }).click()
  await page.locator('.preview-document').getByText('Child paragraph with', { exact: false }).waitFor()
  await page.getByRole('textbox').fill('\\begin{document}\nRoot edited.\n\\input{chapter}\n\\end{document}')
  await page.locator('.preview-document').getByText('Root edited.', { exact: true }).waitFor()
  if (!(await page.locator('.preview-document').textContent()).includes('CHILD EDITED')) throw Error('Unsaved child content vanished after root edit')
  await page.screenshot({ path: 'output/benchmark/project-ui.png' })
  return { before, result, afterRootEdit: await page.locator('.preview-document').textContent() }
}
