// Launch via Electron with an isolated --user-data-dir and a disposable test root.
const { app, dialog } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const dir = fs.mkdtempSync(path.join(process.env.MDTEX_TEST_ROOT, 'churn-'))
app.setPath('appData', dir)
app.setPath('userData', dir)
app.setPath('sessionData', dir)
const log = (x) => fs.appendFileSync(path.join(dir, 'churn.jsonl'), JSON.stringify(x) + '\n')
const fail = (e) => {
  log({ failure: String(e) })
  app.exit(1)
}
process.on('uncaughtException', fail)
process.on('unhandledRejection', fail)
setTimeout(() => fail('timeout'), 120000).unref()
const file = path.join(dir, 'large.tex')
fs.copyFileSync(process.env.MDTEX_PROBE_FILE, file)
const dependency = path.join(path.dirname(process.env.MDTEX_PROBE_FILE), 'tcilatex.tex')
if (fs.existsSync(dependency)) fs.copyFileSync(dependency, path.join(dir, 'tcilatex.tex'))
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
dialog.showMessageBox = async () => ({ response: 0 })
dialog.showErrorBox = (_, s) => fail(s)
const pause = (n) => new Promise((done) => setTimeout(done, n))
let high = 0
function memory() {
  const current = app.getAppMetrics().reduce((n, m) => n + m.memory.workingSetSize, 0)
  high = Math.max(high, current)
  return current
}
app.once('browser-window-created', (_, win) => {
  win.show = () => {}
  win.focus = () => {}
  const wc = win.webContents
  wc.setBackgroundThrottling(false)
  wc.once('did-finish-load', async () => {
    const js = (code) => wc.executeJavaScript(code)
    const until = async (code) => {
      for (let n = 0; n < 150; n++) {
        if (await js(code)) return
        await pause(80)
      }
      throw Error('timeout ' + code)
    }
    await until("document.getElementById('status').textContent.startsWith('v0')")
    log({ build: await js('window.nativeTex.build'), initial: memory() })
    setInterval(memory, 150).unref()
    const collect = process.env.MDTEX_CHURN_GC === '1'
    if (collect) wc.debugger.attach()
    await js(`(()=>{
 const Original=window.Worker
 window.live=0
 window.Worker=class extends Original{constructor(...args){super(...args);window.live++}
 terminate(){if(!this.dead)window.live--;this.dead=true;return super.terminate()}}
 })()`)
    for (let i = 0; i < 32; i++) {
      await js("document.querySelector('#add').click()")
      await until(
        "document.querySelectorAll('#tabs button').length===2&&!document.querySelector('main').inert",
      )
      const cancel = i % 2 === 1
      if (!cancel) {
        await until(
          "document.querySelector('#status').textContent.startsWith('v0')&&document.querySelector('.cm-scroller').scrollHeight>9000",
        )
        for (const step of [0.35, 0.9, 0.1]) {
          await js(
            "(()=>{const el=document.querySelector('.cm-scroller');el.scrollTop=el.scrollHeight*" +
              step +
              '})()',
          )
          await pause(190)
        }
      }
      const before = await js("document.querySelector('#status').textContent")
      const loaded = memory()
      await js("document.querySelector('#close').click()")
      await until(
        "document.querySelectorAll('#tabs button').length===1&&document.querySelector('#status').textContent.startsWith('v0')",
      )
      await pause(350)
      const state = await js(
        "({live:window.live,nodes:document.querySelectorAll('*').length,name:document.getElementById('name').textContent})",
      )
      if (collect) {
        await wc.debugger.sendCommand('HeapProfiler.collectGarbage')
        state.heap = await wc.debugger.sendCommand('Runtime.getHeapUsage')
        state.dom = await wc.debugger.sendCommand('Memory.getDOMCounters')
        state.processes = app.getAppMetrics().map((m) => [m.type, m.memory.workingSetSize])
      }
      log({ i, cancel, before, loaded, closed: memory(), high, ...state })
      if (state.live !== 1 || state.name.includes('large.tex')) throw Error('stale view')
    }
    if (!fs.readFileSync(file).equals(fs.readFileSync(process.env.MDTEX_PROBE_FILE)))
      throw Error('source changed')
    log({ pass: true, high })
    app.exit(0)
  })
})
require('../apps/desktop/electron/native.cjs')
