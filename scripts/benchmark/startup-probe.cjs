const { app, dialog, ipcMain } = require('electron'),
  fs = require('node:fs'),
  path = require('node:path')
const { TEST_DIR: dir, START, COUNT, TARGET } = process.env
const elapsed = () => Date.now() - Number(START)
const stats = { target: TARGET, count: +COUNT, entry: elapsed(), old: 0 }
for (const key of ['appData', 'userData', 'sessionData']) app.setPath(key, dir)
for (const [obj, keys] of [
  [fs, ['readFileSync', 'statSync', 'openSync', 'existsSync', 'createReadStream']],
  [fs.promises, ['readFile', 'stat', 'open', 'access']],
])
  for (const k of keys) {
    const original = obj[k]
    obj[k] = function (f, ...rest) {
      if (String(f).includes('sleep-')) stats.old++
      return original.call(this, f, ...rest)
    }
  }
let win,
  done = false
function end(err) {
  if (done) return
  done = true
  if (err) stats.error = String(err).slice(0, 160)
  fs.writeFileSync(path.join(process.env.TEST_LOG, 'timing.json'), JSON.stringify(stats))
  app.exit(err ? 1 : 0)
}
dialog.showErrorBox = (_, e) => end(e)
dialog.showMessageBox = async (_, obj) => {
  end(obj.detail || obj.message)
  return { response: 1 }
}
process.on('uncaughtException', end)
process.on('unhandledRejection', end)
setTimeout(() => end('timeout'), 18000).unref()
app.on('browser-window-created', (_, w) => {
  win = w
  w.once('show', () => (stats.window = elapsed()))
  w.show = () => {
    w.setPosition(-22000, -22000)
    w.showInactive()
  }
})
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
app.on('web-contents-created', (_, wc) => {
  wc.setBackgroundThrottling(false)
  wc.on('ipc-message', (_, channel) => {
    if (channel === 'reader:sample') stats.sample = elapsed()
  })
  wc.once('did-start-loading', () => {
    if (wc !== win?.webContents) stats.loading = elapsed()
  })
  wc.once('dom-ready', () => {
    if (wc !== win?.webContents) stats.dom = elapsed()
  })
  wc.on('did-finish-load', () => {
    if (wc === win?.webContents) stats.shell = elapsed()
  })
})
let found = false
async function check() {
  if (found || !win) return
  if (!win.getTitle().includes(TARGET)) {
    return
  }
  const wc = win.contentView.children.find((c) => c.getVisible())?.webContents ?? (win.webContents.getURL().includes("reader.html")?win.webContents:null)
  if (!wc) return
  found = true
  stats.revealed = elapsed()
  for (let i = 0; i < 1000; i++) {
    const res = await wc.executeJavaScript(
      `(() => {
        const page = document.querySelector('#page .word-text[contenteditable=true], #page.epub')
        if (page) return [!!page.getBoundingClientRect().width && !page.closest('[inert]') &&
          !!document.querySelector('#page').innerText.trim(), false, document.title]
        // CodeMirror virtualizes lines outside the restored viewport.
        const editor = document.querySelector('.cm-content[contenteditable=true]')
        const text = editor?.textContent || ''
        const expected = text.includes('MDTEXCOLD') ||
          (${TARGET === 'now.md'} && text.includes('这是一篇测试文稿，正文包括公式'))
        return [expected && editor.getBoundingClientRect().width > 0 && !editor.closest('[inert]'),
          !!document.querySelector('.txt-sample'), document.title]
      })()`,
    )
    if (res[1] && !stats.sample) stats.sample = elapsed()
    if (res[0]) {
      stats.editable = elapsed()
      stats.nav = await wc.executeJavaScript(
        "(()=>{let n=performance.getEntriesByType('navigation')[0];return [n.responseEnd,n.domInteractive,n.domContentLoadedEventEnd,n.loadEventEnd,performance.now()]})()",
      )
      stats.views = win.contentView.children.length + Number(wc===win.webContents)
      await wait(180)
      stats.tabs = await win.webContents.executeJavaScript("document.querySelectorAll('.doc').length")
      return end()
    }
    if (i === 999) return end('no content ' + res[2])
    await wait(5)
  }
}
setInterval(check, 4)
