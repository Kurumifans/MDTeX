const { app } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const folder = fs.mkdtempSync(path.join(process.env.MDTEX_TEST_ROOT, 'rollback-'))
app.setPath('userData', folder)
app.setPath('sessionData', folder)
const log = (s) => fs.appendFileSync(path.join(folder, 'result.log'), s + '\n')
const fail = (e) => {
  log(String(e))
  app.exit(1)
}
process.on('uncaughtException', fail)
process.on('unhandledRejection', fail)
setTimeout(() => fail('timeout'), 75000).unref()
const name = process.env.MDTEX_ROLLBACK_MD ? 'demo.md' : 'shared.tex'
const file = path.join(folder, name)
const marker = name === 'demo.md' ? 'RollbackMarkdown' : '中文😀'
if (name === 'demo.md') fs.writeFileSync(file, '# RollbackMarkdown\n\nHello World\n')
else fs.copyFileSync(process.env.MDTEX_ROLLBACK_FILE, file)
const before = fs.readFileSync(file)
if (!before.toString().includes(marker)) throw Error('fixture mismatch')
process.argv.push('--mdtex-rollback-probe', file)
app.once('browser-window-created', (_, win) => {
  win.show = () => {}
  win.focus = () => {}
  win.webContents.once('did-finish-load', async () => {
    for (let i = 0; i < 60; i++) {
      await new Promise((resolve) => setTimeout(resolve, 200))
      const ok = await win.webContents.executeJavaScript(
        'document.body.textContent.includes(' + JSON.stringify(marker) + ')',
      )
      if (!ok) continue
      if (!before.equals(fs.readFileSync(file))) throw Error('bytes changed')
      log('PASS legacy production ' + name + ' content visible, original bytes unchanged')
      if (name === 'demo.md') {
        const copy = path.join(folder, 'saved.md')
        const pdf = path.join(folder, 'saved.pdf')
        require('electron').dialog.showSaveDialog = async () => ({ canceled: false, filePath: pdf })
        const content = before.toString() + '\nTest formula $x^2$.\n'
        const run = (method, payload) =>
          win.webContents.executeJavaScript(
            'window.mdtex.' + method + '(' + JSON.stringify(payload) + ')',
          )
        await run('saveDocument', { path: copy, format: 'markdown', content })
        if (fs.readFileSync(copy, 'utf8') !== content) throw Error('legacy save')
        log('PASS Markdown IPC save, exact bytes')
        const exportResult = await run('exportPdf', { documentPath: copy, content })
        if (!exportResult.ok) throw Error(JSON.stringify(exportResult).slice(0, 800))
        const bytes = fs.readFileSync(pdf)
        if (
          !bytes.toString('ascii', 0, 5).startsWith('%PDF-') ||
          !bytes.subarray(-60).includes('%%EOF') ||
          !before.equals(fs.readFileSync(file))
        )
          throw Error('invalid export')
        log('PASS Markdown export via production IPC, PDF ' + bytes.length + ' bytes')
      }
      app.exit(0)
      return
    }
    fail('content not visible')
  })
})
require('../electron/entry.cjs')
