// Chromium synthetic composition only. No system keys or physical IME.
const { app } = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const root = fs.mkdtempSync(path.join(process.env.MDTEX_TEST_ROOT, 'composition-'))
process.env.MDTEX_TEST_ROOT = root
process.env.MDTEX_OS_IME = '1'
delete process.env.MDTEX_PROBE_FILE
process.argv.push('--probe')
const wait = (ms) => new Promise((done) => setTimeout(done, ms))
app.once('browser-window-created', (_, win) => {
  win.show = () => {}
  win.focus = () => {}
  const wc = win.webContents
  wc.once('did-finish-load', async () => {
    const profile = app.getPath('userData')
    if (!profile.startsWith(root)) throw Error('profile mismatch')
    for (let i = 0; i < 90 && !fs.existsSync(path.join(profile, 'ime.ready')); i++) await wait(100)
    if (!fs.existsSync(path.join(profile, 'ime.ready'))) throw Error('not ready')
    wc.debugger.attach()
    const send = (cmd, arg) => wc.debugger.sendCommand(cmd, arg)
    await send('Emulation.setFocusEmulationEnabled', { enabled: true })
    await wc.executeJavaScript("document.querySelector('.cm-content').focus()")
    for (const text of ['zhong', 'zhongwen', '中文']) {
      await send('Input.imeSetComposition', {
        text,
        selectionStart: text.length,
        selectionEnd: text.length,
      })
      await wait(90)
    }
    await send('Input.insertText', { text: '中文' })
    await wait(120)
    wc.debugger.detach()
    fs.writeFileSync(path.join(profile, 'ime.done'), 'CDP')
  })
})
require('../apps/desktop/electron/native.cjs')
