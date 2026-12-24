const { app, dialog } = require('electron')
const fs = require('fs'),
  path = require('path'),
  assert = require('node:assert/strict')
const root = process.env.UNI_ROOT
const tmp = fs.mkdtempSync(path.join(root, 'session-'))
for (const key of ['appData', 'userData', 'sessionData']) app.setPath(key, tmp)
app.commandLine.appendSwitch('force-device-scale-factor', '1')
app.commandLine.appendSwitch('disable-background-timer-throttling')
const log = (x) =>
  fs.appendFileSync(path.join(tmp, 'run.log'), (typeof x === 'string' ? x : JSON.stringify(x)) + '\n')
const wait = (n) => new Promise((r) => setTimeout(r, n))
function fail(e) {
  log(e?.stack || String(e))
  app.exit(1)
}
process.on('uncaughtException', fail)
process.on('unhandledRejection', fail)
dialog.showErrorBox = (_, e) => fail(e)
let answers = [],
  choice = [],
  errors = []
dialog.showMessageBox = async (w, opts) => {
  log(['dialog', opts?.message, opts?.detail])
  if (opts?.type === 'error') errors.push(opts.detail)
  return { response: answers.shift() ?? 2 }
}
dialog.showMessageBoxSync = () => 0
dialog.showOpenDialog = async () => ({ filePaths: choice, canceled: false })
dialog.showSaveDialog = async () => ({ filePath: path.join(tmp, '新建.tex') })
setTimeout(() => fail('timeout'), 100000).unref()
app.on('web-contents-created', (_, wc) => {
  wc.setBackgroundThrottling(false)
  wc.on('console-message', (_, m) => {
    if (m.level === 'error') log([wc.id, 'error', m.message.slice(0, 240)])
  })
  wc.on('preload-error', (_, url, e) => log([url, e.message]))
  wc.on('did-finish-load', () => log(['loaded', wc.id, wc.getURL().slice(-23)]))
  wc.on('render-process-gone', (_, d) => log(d.reason))
})
let win
app.on('browser-window-created', (_, w) => {
  w.show = () => {
    w.setPosition(-21000, -20000)
    w.showInactive()
  }
  w.focus = () => {}
  if (!win) {
    win = w
    w.setSize(1100, 760)
  }
})
let host
const panes = () => {
  const children = win.contentView.children
  if (!win.webContents.getURL().includes('reader.html')) return children
  host ??= {
    webContents: win.webContents,
    getVisible: () => !win.contentView.children.some((p) => p.getVisible()),
  }
  return [host, ...children]
}
const active = () =>
  panes()
    .reverse()
    .find((p) => p.getVisible())
const run = (s) => win.webContents.executeJavaScript(s)
const inside = (s) => active().webContents.executeJavaScript(s)
const list = () =>
  run(
    "Array.from(document.querySelectorAll('.doc')).map(d=>[d.dataset.name,d.classList.contains('active'),d.classList.contains('dirty')])",
  )
const start = () => require(path.join(process.env.UNI_APP, 'apps/desktop/electron/entry.cjs'))

const end = async () => {
  log('ALL PASS')
  app.exit(0)
}
const dirty = async () => (await list()).filter((x) => x[2]).map((x) => x[0])
const activeName = async () => (await list()).find((x) => x[1])?.[0]

const mode = process.env.MODE,
  folder = process.env.SAMPLES
const data = (n) => path.resolve(folder, n)
const files = ['now.txt', 'now.tex', 'now.md', 'paper.docx', 'book.epub'].map(data)
if (mode === 'single') files.splice(1)
if (mode === 'big' || mode === 'huge') files.splice(1, 4, data(mode === 'huge' ? 'huge.txt' : 'big.txt'))
if (mode === 'hover') for (let i = 1; i < 30; i++) files.push(data('sleep-' + i + '.txt'))
if (['six', 'many'].includes(mode))
  files.splice(
    1,
    4,
    ...Array.from({ length: mode === 'six' ? 5 : 100 }, (_, i) => data('sleep-' + (i + 1) + '.txt')),
  )
const t = () => performance.now(),
  ms = (start) => Math.round((t() - start) * 10) / 10
const stats = { mode }
const prepared = new Set()
require('electron').ipcMain.on('desk:reply', (_, id, state) => {
  if (state?.prepared) prepared.add(state.prepared)
})
const pathKey = (file) => require('node:crypto').createHash('sha256').update(file.toLowerCase()).digest('hex')
const session = {
  enabled: true,
  files,
  active: files[0],
  positions: files[1] ? { [pathKey(files[1])]: { top: 53, range: 100 } } : {},
}
fs.mkdirSync(path.join(tmp, 'MDTeX'))
fs.writeFileSync(path.join(tmp, 'MDTeX', 'workspace-session.json'), JSON.stringify(session))
const memory = () => Math.round(app.getAppMetrics().reduce((s, x) => s + x.memory.workingSetSize, 0) / 1024)
const shownContent =
  "(()=>{const a=document.querySelector('#page .word-text[contenteditable=true],#page.epub,.cm-content[contenteditable=true],.txt-sample');return a&&a.getBoundingClientRect().width&&!a.closest('[inert]')&&a.textContent.trim()?a.className:''})()"
const fast = async (fn) => {
  const s = t()
  while (!(await fn())) {
    if (t() - s > 15000) throw Error('timeout ' + fn)
    await wait(2)
  }
}
async function switchTo(i) {
  const old = active(),
    s = t()
  await run("document.querySelectorAll('.doc .select')[" + i + '].click()')
  await fast(() => active() && (active() !== old || win.getTitle().includes(path.basename(files[i]))))
  let mark
  await fast(async () => (mark = await inside(shownContent)))
  stats[path.basename(files[i])] = ms(s)
  if (mark.includes('sample')) {
    stats.first = await inside("document.querySelector('.txt-sample')?.textContent.slice(0,36)")
    await fast(
      async () =>
        win.getTitle().includes(path.basename(files[i])) &&
        (await inside("!!document.querySelector('.cm-content[contenteditable=true]')")),
    )
    stats.full = ms(s)
  }
  await fast(() => win.getTitle().includes(path.basename(files[i])))
  await wait(70)
}
async function test() {
  process.argv.push(files[0])
  start()
  await fast(() => win && active() && win.getTitle().includes('now.txt'))
  await fast(() => inside(shownContent))
  const began = t()
  stats.initial = memory()
  async function snapshot(label) {
    if (!process.env.MEMDIR) return
    const base = path.join(process.env.MEMDIR, String(process.pid) + '-' + label)
    fs.writeFileSync(base + '.request', String(Date.now()))
    await fast(() => fs.existsSync(base + '.ready'))
    stats[label] = JSON.parse(fs.readFileSync(base + '.json', 'utf8'))
  }
  if (mode === 'input') {
    const wc = active().webContents
    wc.debugger.attach()
    await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
    await inside("document.querySelector('.cm-content').focus()")
    stats.input = []
    for (let i = 0; i < 45; i++) {
      const s = t()
      await wc.insertText('q')
      await fast(() =>
        inside("document.querySelector('.cm-content').textContent.includes('" + 'q'.repeat(i + 1) + "')"),
      )
      stats.input.push(ms(s))
      await wait(50)
    }
    stats.dirty = await dirty()
  } else if (mode === 'hover') {
    await wait(1150)
    await run("document.querySelectorAll('.doc')[4].dispatchEvent(new MouseEvent('mouseenter'))")
    await wait(800)
  } else {
    if (mode === 'mix') {
      while (ms(began) < 3000) {
        if (
          !stats.prepared &&
          (panes().length >= 5 || (panes().length === 3 && prepared.size >= 2)) &&
          (await Promise.all(panes().map((p) => p.webContents.executeJavaScript(shownContent))).then((a) =>
            a.every(Boolean),
          ))
        )
          stats.prepared = ms(began)
        await wait(40)
      }
    } else await wait(['six', 'many', 'single'].includes(mode) ? 3000 : 1800)
  }
  assert.equal(await activeName(), 'now.txt')
  stats.before = memory()
  stats.views = panes().length
  await snapshot('idle')
  if (mode === 'mix') for (let i = 1; i <= 4; i++) await switchTo(i)
  if (mode === 'hover') await switchTo(4)
  if (mode === 'big' || mode === 'huge') await switchTo(1)
  stats.after = memory()
  await snapshot('used')
  if (mode === 'mix' && process.env.MEMDIR) {
    stats.hot = []
    for (let j = 0; j < 20; j++) {
      const k = j % 5
      const at = t()
      await run("document.querySelectorAll('.doc .select')[" + k + '].click()')
      await fast(async () => win.getTitle().includes(path.basename(files[k])) && (await inside(shownContent)))
      stats.hot.push(ms(at))
      await wait(50)
    }
  }
  if (mode === 'input') assert.deepEqual(stats.dirty, ['now.txt'])
  if (errors.length) throw Error(JSON.stringify(errors))
  log(stats)
  fs.appendFileSync(process.env.RESULT, JSON.stringify(stats) + '\n')
  await end()
}
test().catch(fail)
