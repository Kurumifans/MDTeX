const { app, dialog, BrowserWindow, webContents, ipcMain } = require('electron')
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
const names = [
  '量子力学.tex',
  'Research.md',
  '天文观测札记.txt',
  '原始.docx',
  '星空的尺度.epub',
  '另一个.tex',
  '第二份.markdown',
  '测试 文本.txt',
]
const docs = names.map((n) => {
  const p = path.join(tmp, n)
  fs.copyFileSync(
    path.join(
      process.env.SAMPLES,
      {
        '.tex': 'now.tex',
        '.txt': 'now.txt',
        '.md': 'now.md',
        '.markdown': 'now.md',
        '.docx': 'paper.docx',
        '.epub': 'book.epub',
      }[path.extname(n)],
    ),
    p,
  )
  return p
})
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
const fire = async (a, v) => {
  await run('window.desktop.run(' + JSON.stringify(a) + ',' + JSON.stringify(v) + ')')
  await wait(150)
}
const select = async (i) => {
  await run("document.querySelectorAll('.doc .select')[" + i + '].click()')
  await wait(250)
}
async function until(fn, n = 75) {
  for (let i = 0; i < n; i++) {
    if (await fn()) return
    await wait(130)
  }
  if (win) log(await list())
  throw Error('timeout: ' + fn.toString().slice(0, 128))
}
const start = () => require(path.join(process.env.UNI_APP, 'apps/desktop/electron/entry.cjs'))

const end = async () => {
  log('ALL PASS')
  app.exit(0)
}
const dirty = async () => (await list()).filter((x) => x[2]).map((x) => x[0])
const activeName = async () => (await list()).find((x) => x[1])?.[0]
const input = async (key, modifiers = ['control']) => {
  const wc = active().webContents
  wc.sendInputEvent({ type: 'keyDown', keyCode: key, modifiers })
  wc.sendInputEvent({ type: 'keyUp', keyCode: key, modifiers })
  await wait(350)
}
const click = async (selector) => {
  await inside('document.querySelector(' + JSON.stringify(selector) + ').click()')
  await wait(100)
}
const type = async (token) => {
  const wc = active().webContents
  if (!wc.debugger.isAttached()) {
    wc.debugger.attach()
    await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
  }
  await inside("document.querySelector('.cm-content').focus()")
  await wc.insertText(token)
  await wait(200)
}
if (process.env.MODE === 'life') {
  names.push('long.txt', 'extra1.txt', 'extra2.txt', 'extra3.txt', 'extra4.txt')
  for (const name of names.slice(docs.length)) {
    const p = path.join(tmp, name)
    fs.writeFileSync(
      p,
      name === 'long.txt'
        ? 'LongStart\n' +
            Array.from({ length: 60000 }, (_, i) => i + ' 测试段落 1234567890 中文英文 long document\n').join(
              '',
            )
        : name + ' text',
    )
    docs.push(p)
  }
  const stored = path.join(tmp, 'MDTeX', 'workspace-session.json')
  fs.mkdirSync(path.dirname(stored), { recursive: true })
  fs.writeFileSync(stored, JSON.stringify({ files: docs, active: docs[8], enabled: true }))
  process.argv.push(docs[1])
  const go = async (i) => {
    await select(i)
    await until(async () => (await activeName()) === names[i])
    await wait(90)
  }
  ipcMain.on('desk:reply', (_, i, state) => {
    if (state?.position?.range > 500000) log(['anchor', state.position])
  })
  start()
  ;(async () => {
    await until(() => win && active())
    await until(async () => (await activeName()) === names[1])
    assert.equal(panes().length, 1)
    assert.deepEqual(
      (await list()).map((t) => t[0]),
      names,
    )
    log('PASS dormant startup, duplicate, order')
    for (const i of [0, 1, 2, 3, 4]) {
      await go(i)
      assert((await inside('document.body.innerText')).length > 5)
      log([i, await inside('document.body.innerText.slice(0,50)')])
    }
    const samples = []
    for (let i = 0; i < 30; i++) {
      const k = [2, 3, 4, 0, 1][i % 5],
        start = performance.now()
      await run("document.querySelectorAll('.doc .select')[" + k + '].click()')
      for (let j = 0; j < 1000 && !win.getTitle().includes(names[k]); j++) await wait(1)
      assert(win.getTitle().includes(names[k]))
      assert(await inside("!!document.querySelector('.cm-content,#page')"))
      samples.push(Math.round((performance.now() - start) * 10) / 10)
      await wait(65)
    }
    log(['switch', samples])
    const settle = async () => {
      for (let i = 0; i < 4; i++) {
        const wc = active().webContents
        wc.invalidate()
        await wc.capturePage(undefined, { stayHidden: true, stayAwake: true })
        await wait(130)
      }
    }
    await go(8)
    await settle()
    await inside(
      "(()=>{const el=document.querySelector('#page .cm-scroller');el.scrollTop=el.scrollHeight*.65})()",
    )
    await settle()
    const line = () =>
      inside(
        "(()=>{const e=document.querySelector('#page .cm-scroller'),d=[...e.querySelectorAll('.cm-line')].find(n=>n.getBoundingClientRect().bottom>e.getBoundingClientRect().top);return [e.scrollHeight,e.scrollTop,d?.innerText.slice(0,28)]})()",
      )
    const progress = () =>
      inside(
        "(()=>{const el=document.querySelector('#page .cm-scroller');return el.scrollTop/el.scrollHeight})()",
      )
    const pos = await progress()
    const before = await line()
    log(['before', before])
    assert(pos > 0.5)
    const old = active().webContents
    await go(7)
    await type('Keep-DIRTY')
    await until(async () => (await dirty()).includes(names[7]))
    for (const i of [0, 1, 2, 3, 4, 5, 6, 9, 10, 11, 12]) await go(i)
    await wait(2400)
    log(['views', panes().length, await dirty(), old.isDestroyed()])
    assert(!old.isDestroyed())
    assert.equal(panes().filter((v) => v.webContents.getURL().includes('reader.html')).length, 1)
    assert(panes().length <= 7)
    assert((await dirty()).includes(names[7]))
    assert.deepEqual(
      (await list()).map((t) => t[0]),
      names,
    )
    await go(8)
    await settle()
    await wait(750)
    await settle()
    log(['resume', pos, await progress()])
    log(['after', await line()])
    await settle()
    log(['settled', await line()])
    assert.equal((await line())[2], before[2])
    await go(7)
    assert(await inside("document.querySelector('.cm-content').textContent.includes('Keep-DIRTY')"))
    assert(!fs.readFileSync(docs[7], 'utf8').includes('Keep-DIRTY'))
    await go(0)
    await go(1)
    log('PASS sleep, dirty, scroll and reload')
    await fire('quit')
    await wait(600)
    assert(!win.isDestroyed())
    assert((await dirty()).includes(names[7]))
    log('PASS cancel exit')
    answers.push(1)
    app.on('before-quit', () => {
      const sess = JSON.parse(fs.readFileSync(stored))
      assert.deepEqual(sess.files, docs)
      log('PASS previous session saved')
    })
    win.on('closed', () => {
      const sess = JSON.parse(fs.readFileSync(stored))
      assert.deepEqual(sess.files, docs)
      log('PASS saved order')
      log('ALL PASS')
    })
    await fire('quit')
  })().catch(fail)
} else if (process.env.MODE.startsWith('safety-')) {
  process.env.MODE = process.env.MODE.slice(7)
  const mode = process.env.MODE
  const data = process.env.SAMPLES
  const files = mode === 'mixed' ? [docs[2], docs[0], docs[1], docs[7]] : [docs[2]]
  const os = require('node:os')
  const memory = os.freemem
  const metrics = app.getAppMetrics.bind(app)
  if (mode === 'low') os.freemem = () => 600 * 1024 * 1024
  if (mode === 'cap') app.getAppMetrics = () => [{ memory: { privateBytes: 660 * 1024 } }]
  if (mode === 'child') {
    fs.writeFileSync(docs[0], '\\documentclass{article}\n\\begin{document}\n\\input{part}\n\\end{document}')
    fs.writeFileSync(path.join(tmp, 'part.tex'), 'SUBOLD')
    files.push(docs[0])
  }
  if (['close', 'many', 'resume', 'race', 'low', 'cap'].includes(mode)) {
    const f = path.join(tmp, 'large.txt')
    fs.writeFileSync(
      f,
      Array.from(
        { length: 70000 },
        (_, i) => String(i).padStart(5, '0') + ' 测试段落 1234567890 中文英文 long document\n',
      ).join(''),
    )
    files.push(f)
    if (mode === 'many') for (let i = 1; i < 100; i++) files.push(path.join(data, 'sleep-' + i + '.txt'))
  }
  const stored = path.join(tmp, 'MDTeX', 'workspace-session.json')
  const id = require('node:crypto').createHash('sha256').update(files[1].toLowerCase()).digest('hex')
  fs.mkdirSync(path.dirname(stored))
  fs.writeFileSync(
    stored,
    JSON.stringify({ files, enabled: true, active: files[0], positions: { [id]: { top: 53, range: 100 } } }),
  )
  const reads = []
  const open = fs.promises.open
  fs.promises.open = async function (f, ...args) {
    const h = await open.call(this, f, ...args)
    if (files.slice(1).includes(f)) {
      const read = h.read
      h.read = async function (...x) {
        const r = await read.apply(this, x)
        reads.push([path.basename(f), r.bytesRead, x[3]])
        return r
      }
    }
    return h
  }
  process.argv.push(files[0])
  start()
  ;(async () => {
    await until(async () => win && active() && (await activeName()) === names[2])
    const wc = active().webContents
    if (mode === 'low' || mode === 'cap') {
      await wait(1400)
      assert.equal(reads.length, 0)
      os.freemem = memory
      app.getAppMetrics = metrics
      await run("document.querySelectorAll('.doc')[1].dispatchEvent(new MouseEvent('mouseenter'))")
      await until(() => reads.length === 1)
      assert.equal(reads[0][1], 262144)
      assert.equal(await activeName(), names[2])
    } else if (mode === 'race') {
      await until(() => reads.length === 1)
      await fire('others')
      await wait(900)
      assert.equal((await list()).length, 1)
      assert.equal(panes().length, 1)
    } else {
      await wait(mode === 'mixed' ? 2800 : 1700)
      assert.equal(active().webContents, wc)
      assert.equal(await activeName(), names[2])
      assert.equal((await list()).length, files.length)
      log([mode, panes().length, reads])
      if (mode === 'mixed') {
        assert.equal(panes().length, 3)
        await type('DO_NOT_LOSE')
        await until(async () => (await dirty()).includes(names[2]))
        fs.writeFileSync(docs[0], '\\documentclass{article}\n\\begin{document}\nFRESHTEX\n\\end{document}')
        fs.writeFileSync(docs[1], 'FRESHMARKDOWN')
        fs.writeFileSync(docs[7], 'FRESHTEXT')
        for (const [i, token] of [
          [1, 'FRESHTEX'],
          [2, 'FRESHMARKDOWN'],
          [3, 'FRESHTEXT'],
          [0, 'DO_NOT_LOSE'],
        ]) {
          await select(i)
          await until(() => inside("document.body.innerText.includes('" + token + "')"))
          assert.equal(await activeName(), path.basename(files[i]))
        }
        assert(!fs.readFileSync(files[0], 'utf8').includes('DO_NOT_LOSE'))
      } else if (mode === 'child') {
        fs.writeFileSync(path.join(tmp, 'part.tex'), 'SUBNEW')
        await select(1)
        await until(() => inside("document.body.innerText.includes('SUBNEW')"))
      } else {
        assert.equal(panes().length, 1)
        assert.equal(reads.length, 1)
        assert.equal(reads[0][1], 262144)
        assert.equal(reads[0][2], Math.floor(fs.statSync(files[1]).size * 0.53))
        assert(!(await inside("!!document.querySelector('.txt-sample')")))
        if (mode === 'resume') {
          await input('Tab')
          await until(async () => (await activeName()) === 'large.txt')
          await until(() => inside("!!document.querySelector('#page .cm-content')"))
          await wait(1200)
          const fraction = await inside(
            "(()=>{const e=document.querySelector('#page .cm-scroller');return e.scrollTop/(e.scrollHeight-e.clientHeight)})()",
          )
          log(['progress', fraction])
          assert(Math.abs(fraction - 0.53) < 0.02)
        }
        if (mode === 'close') {
          await fire('others')
          assert.equal(panes().length, 1)
        }
      }
    }
    assert.deepEqual(errors, [])
    log('PASS ' + mode)
    if (mode !== 'mixed') {
      win.on('closed', () => log('ALL PASS'))
      win.close()
    } else await end()
  })().catch(fail)
} else {
  const mode = process.env.MODE
  const stored = path.join(tmp, 'MDTeX', 'workspace-session.json')
  fs.mkdirSync(path.dirname(stored))
  const gone = path.join(tmp, 'deleted.txt')
  const unavailable = path.join(tmp, 'unavailable', 'no.txt')
  const other = path.join(tmp, 'alternate.docx')
  fs.copyFileSync(docs[3], other)
  const big = path.join(tmp, 'big.txt')
  const largeBytes = Buffer.from(
    '\ufeff' +
      Array.from(
        { length: 76000 },
        (_, i) => 'P' + String(i).padStart(6, '0') + ' 内容 text 一段中文正文 ' + (i % 2 ? '\r\n' : '\n'),
      ).join(''),
  )
  fs.writeFileSync(big, largeBytes)
  const modes = {
    inactive: [docs[2], gone, unavailable, docs[0]],
    missing: [gone, docs[2], unavailable, docs[0]],
    all: [gone, path.join(tmp, 'also-missing.md')],
    direct: [docs[2]],
    reader: [docs[2], docs[3], docs[4], docs[7], other],
    mixed: [docs[2], docs[0], docs[1], docs[7]],
    large: [docs[2], big],
    new: [docs[2]],
    first: [docs[0], docs[4], docs[2]],
    lock: [docs[2], docs[7]],
  }
  const files = modes[mode]
  const key = require('node:crypto').createHash('sha256').update(big.toLowerCase()).digest('hex')
  fs.writeFileSync(
    stored,
    JSON.stringify({ files, active: files[0], enabled: true, positions: { [key]: { top: 53, range: 100 } } }),
  )
  start()
  const go = async (i) => {
    await select(i)
    await until(async () => (await activeName()) === path.basename(files[i]))
  }
  const check = async (str) => {
    await until(() => inside('document.body.innerText.includes(' + JSON.stringify(str) + ')'), 26)
  }
  const insertWord = async (str) => {
    const wc = active().webContents
    if (!wc.debugger.isAttached()) {
      wc.debugger.attach()
      await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
    }
    await inside("document.querySelector('.word-text[contenteditable=true]').focus()")
    await wc.insertText(str)
    await wait(120)
    await check(str)
  }
  ;(async () => {
    await until(() => win && active())
    if (mode === 'missing' || mode === 'all') {
      await until(async () => (await list()).length === (mode === 'missing' ? 3 : 0))
      log(await list())
      if (mode === 'missing') {
        assert.equal(await activeName(), names[2])
        assert.deepEqual(JSON.parse(fs.readFileSync(stored)).files, [docs[2], unavailable, docs[0]])
      } else assert(await inside("document.body.classList.contains('landing')"))
    } else {
      await until(async () => (await activeName()) === path.basename(files[0]))
      await wait(2200)
      if (mode === 'inactive') {
        await until(async () => (await list()).length === 3)
        assert.equal(await activeName(), names[2])
        await type('PRESERVE')
        fs.renameSync(docs[2], path.join(tmp, 'renamed.txt'))
        await select(2)
        await until(async () => (await activeName()) === names[0])
        await select(0)
        await check('PRESERVE')
        assert.deepEqual(await dirty(), [names[2]])
        assert.deepEqual(JSON.parse(fs.readFileSync(stored)).files, [docs[2], unavailable, docs[0]])
      }
      if (mode === 'reader') {
        assert.equal(panes().length, 1)
        assert.equal(win.webContents, active().webContents)
        assert(
          await run(
            "document.querySelector('#shell').offsetHeight===46 && document.querySelector('#bar').getBoundingClientRect().top===46",
          ),
        )
        await run("document.querySelector('[data-act=menu]').click()")
        await until(() => run("!!document.querySelector('.action-menu')"))
        await run("document.querySelector('[data-act=newMenu]').click()")
        await wait(180)
        assert.equal(await run("document.querySelectorAll('.action-menu').length"), 1)
        await fire('dismiss')
        await type('KEEP-TEXT')
        await go(1)
        await insertWord('KEEP-WORD')
        await go(2)
        await click('#next')
        const chapter = await inside('document.querySelector("main").dataset.chapter')
        assert.equal(chapter, '1')
        await go(3)
        await type('OTHER-TEXT')
        await go(4)
        await insertWord('SECOND-WORD')
        await go(0)
        await check('KEEP-TEXT')
        await input('Z')
        assert(!(await inside("document.body.innerText.includes('KEEP-TEXT')")))
        await go(1)
        await check('KEEP-WORD')
        assert(!(await inside("document.body.innerText.includes('SECOND-WORD')")))
        await input('Z')
        assert(!(await inside("document.body.innerText.includes('KEEP-WORD')")))
        await input('Y')
        await check('KEEP-WORD')
        await fire('save')
        await wait(300)
        await go(2)
        assert.equal(await inside('document.querySelector("main").dataset.chapter'), '1')
        await go(3)
        await check('OTHER-TEXT')
        await fire('save')
        await until(async () => !(await dirty()).includes(names[7]))
        assert(fs.readFileSync(docs[7], 'utf8').includes('OTHER-TEXT'))
        await go(4)
        await check('SECOND-WORD')
        assert(!fs.readFileSync(docs[3]).equals(fs.readFileSync(other)))
        log(['dirty', await dirty()])
      }
      if (mode === 'direct') {
        await fire('drop', [gone])
        assert.equal((await list()).length, 1)
        assert((await run('document.querySelector("#notice")?.textContent')).includes('找不到'))
      }
      if (mode === 'lock') {
        await click('#lock')
        await go(1)
        assert(await inside("!!document.querySelector('.cm-content[contenteditable=true]')"))
        await go(0)
        assert(await inside("!!document.querySelector('.cm-content[contenteditable=false]')"))
      }
      if (mode === 'new') {
        await fire('newWord')
        await wait(300)
        await insertWord('NEWWORD')
        await fire('newText')
        await wait(300)
        await type('NEWTEXT')
        assert.equal((await dirty()).length, 2)
        await select(1)
        await check('NEWWORD')
        await select(2)
        await check('NEWTEXT')
      }
      if (mode === 'first') {
        await go(1)
        await click('#next')
        await go(2)
        await type('PERSIST')
        await go(0)
        await go(2)
        await check('PERSIST')
      }
      if (mode === 'large') {
        await input('Tab')
        await until(async () => (await activeName()) === 'big.txt')
        await until(() => inside("!!document.querySelector('#page .cm-content')"))
        await wait(750)
        const pos = await inside(
          "(()=>{let e=document.querySelector('#page .cm-scroller');return e.scrollTop/(e.scrollHeight-e.clientHeight)})()",
        )
        log(['progress', pos])
        assert(Math.abs(pos - 0.53) < 0.025)
        await type('CHUNKEDIT')
        await fire('save')
        await until(() => !fs.readFileSync(big).equals(largeBytes))
        assert(Buffer.from(fs.readFileSync(big, 'utf8').replace('CHUNKEDIT', '')).equals(largeBytes))
        await type('TWICE')
        await fire('save')
        await until(() => fs.readFileSync(big, 'utf8').includes('TWICE'))
        assert(
          Buffer.from(fs.readFileSync(big, 'utf8').replace('TWICE', '').replace('CHUNKEDIT', '')).equals(
            largeBytes,
          ),
        )
        await go(0)
        await go(1)
      }
      if (mode === 'mixed') {
        await type('DO_NOT_LOSE')
        fs.writeFileSync(docs[7], 'FRESHTEXT')
        await go(1)
        await type('EDITTEX')
        await until(async () => (await dirty()).includes(names[0]))
        await go(2)
        await type('EDITMD')
        await go(3)
        await check('FRESHTEXT')
        await go(0)
        await check('DO_NOT_LOSE')
        assert(!fs.readFileSync(docs[2], 'utf8').includes('DO_NOT_LOSE'))
      }
    }
    assert.deepEqual(errors, [])
    log('OK ' + mode)
    await end()
  })().catch(fail)
}
