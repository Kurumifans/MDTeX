require('./appearance.cjs')
const { app, BrowserWindow, dialog, ipcMain } = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const io = fs.promises
const { NativeWorkspace } = require('./nativeWorkspace.cjs')
const opened = new Map()
async function openSession(file, observe) {
  const workspace = new NativeWorkspace()
  const sources=[]
  const paper = await workspace.open(file, (source,stat)=>{sources.push(source);observe?.(source,stat)})
  opened.set(paper.token, { workspace, file, sources })
  return paper
}
const { readPaper, exportPaper } = require('./nativeFiles.cjs')
const { randomUUID } = require('node:crypto')
const hosted = process.argv.includes('--mdtex-host')
const probe = !hosted && process.argv.includes('--probe')
const base = path.resolve(__dirname, '../../../output/native-tex')
const folder = probe
  ? path.join(process.env.MDTEX_TEST_ROOT || base, 'probe-' + randomUUID())
  : path.join(app.getPath('appData'), 'MDTeX-Native-Preview')
const log = (event) => fs.appendFileSync(path.join(folder, 'events.log'), String(event) + '\n')
function fail(e) {
  try {
    log(e?.stack || e)
  } finally {
    app.exit(1)
  }
}
if (!hosted) {
process.on('uncaughtException', fail)
process.on('unhandledRejection', fail)
fs.mkdirSync(folder, { recursive: true })
app.setPath('userData', folder)
app.setPath('sessionData', folder)
if (!probe && !app.requestSingleInstanceLock()) app.exit(0)
app.disableHardwareAcceleration()
}
const measure = probe && process.env.MDTEX_MEASURE === '1'
if (probe) setTimeout(() => fail('probe timeout'), measure ? 180000 : 30000).unref()


const filters = [{ name: 'LaTeX', extensions: ['tex'] }]
async function start(host) {
  const win = host?.window ?? new BrowserWindow({
    show: false,
    width: 1140,
    height: 880,
    minWidth: 800,
    minHeight: 480,
    frame: false,
    icon: path.join(__dirname, '../dist/app-icon.png'),
    backgroundColor: '#faf9f5',
    autoHideMenuBar: true,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'nativePreload.cjs'),
      backgroundThrottling: !probe,
      offscreen: measure,
    },
  })
  const wc = host?.contents ?? win.webContents
  const syncCaption = () => {
    if (!wc.isDestroyed()) wc.send('caption:state', win.isMaximized())
  }
  win.on('maximize', syncCaption)
  win.on('unmaximize', syncCaption)
  ipcMain.on('caption:command', (event, action) => {
    if (event.sender !== wc || event.senderFrame !== wc.mainFrame || win.isDestroyed()) return
    switch (action) {
      case 'minimize':
        win.minimize()
        break
      case 'toggle':
        if (win.isMaximized()) win.unmaximize()
        else win.maximize()
        break
      case 'close':
        win.close()
        break
      case 'sync':
        syncCaption()
        break
    }
  })
  if (measure) {
    wc.setFrameRate(60)
    wc.on('paint', () => {})
  }
  wc.setWindowOpenHandler(() => ({ action: 'deny' }))
  wc.on('will-navigate', (e) => e.preventDefault())
  wc.session.webRequest.onBeforeRequest((r, cb) => cb({ cancel: !/^(file|data|blob):/.test(r.url) }))
  wc.on('render-process-gone', (_, d) => fail(d.reason))
  if (probe) wc.on('console-message', (_event, details) => log(details.message))
  const confirm = async () =>
    (
      await dialog.showMessageBox(win, {
        type: 'warning',
        message: '有修改尚未导出。要放弃修改吗？',
        buttons: ['继续编辑', '放弃修改'],
        defaultId: 0,
        cancelId: 0,
      })
    ).response === 1
  wc.on('will-prevent-unload', (e) => {
    if (probe) return
    if (
      dialog.showMessageBoxSync(win, {
        type: 'warning',
        message: '尚有修改未导出。',
        detail: '恢复存储空间有限。为确保稿件安全，请先保存或导出。强制退出可能丢失修改。',
        buttons: ['继续编辑', '仍然退出'],
        defaultId: 0,
        cancelId: 0,
      }) === 1
    )
      e.preventDefault()
  })
  const build = require('node:crypto')
    .createHash('sha256')
    .update(fs.readFileSync(path.resolve(__dirname, '../dist/native.html')))
    .digest('hex')
    .slice(0, 12)
  ipcMain.on('native:fixture', (e) => {
    e.returnValue = probe
      ? fs.readFileSync(path.join(__dirname, '../tests/fixtures/native/numbering.tex'), 'utf8')
      : null
  })
  ipcMain.on('native:build', (e) => {
    e.returnValue = build
  })
  if (probe) log('renderer ' + build)
  let assets
  ipcMain.on('native:active', (_, token) => {
    assets = opened.get(token)?.assets
  })
  let proof
  ipcMain.handle('native:proof',async(event,token,query)=>{
    const item=opened.get(token)
    if(!item||event.sender!==wc||event.senderFrame!==wc.mainFrame)throw Error('无效文稿')
    proof??=require('./texProof.cjs')
    if(query.kind==='compile')return proof.compile(item.file,token,()=>opened.has(token)&&!wc.isDestroyed())
    if(query.kind==='view'&&item.originalEntry&&query.file===item.originalEntry)query.file=item.diskEntry
    const result=await proof.sync(token,query)
    if(item.originalEntry&&result.file===item.diskEntry)result.file=item.originalEntry
    return result
  })
  wc.once('destroyed',()=>{for(const token of opened.keys())proof?.release(token)})
  ipcMain.on('native:close', (_, token) => {
    proof?.release(token)
    opened.delete(token)
  })
  ipcMain.handle('native:references', async (_,token,declarations)=>{
    const session=opened.get(token)
    if(!session||typeof declarations!=='string'||declarations.length>32000)return
    const refreshed=await require('./nativeResources.cjs').resources(session.file,{main:declarations})
    if(!opened.has(token))return
    if(session.assets)session.assets.refs=refreshed.refs
    return refreshed.refs
  })
  ipcMain.handle('native:image', (_, key) => assets?.read(key))
  ipcMain.handle('native:discard', probe ? () => true : confirm)
  const requested = new Map()
  let ready = false
  function request(filename) {
    if (!filename || !path.isAbsolute(filename) || path.extname(filename).toLowerCase() !== '.tex')
      return
    const ticket = randomUUID()
    requested.set(ticket, filename)
    if (ready) wc.send('native:request', ticket)
  }
  if (!probe && !host) {
    ipcMain.on('native:drop', (e, file) => {
      if (e.sender === wc) request(file)
    })
    app.on('second-instance', (_, args) => {
      if (win.isMinimized()) win.restore()
      win.focus()
      for (const file of args) request(file)
    })
  }
  ipcMain.handle('native:open', async (event, ticket) => {
    if (event.sender !== wc) throw Error('无效窗口')
    if (probe) {
      const filename =
        process.env.MDTEX_PROBE_FILE || path.join(__dirname, '../tests/fixtures/native/main.tex')
      let p
      if (process.env.MDTEX_PROBE_FILE) p = await readPaper(filename)
      else {
        const sandbox = path.join(folder, 'fixture')
        if (!fs.existsSync(sandbox)) await io.cp(path.dirname(filename), sandbox, { recursive: true })
        p = await openSession(path.join(sandbox, 'main.tex'))
      }
      if (measure)
        p.files[p.entryId] = p.files[p.entryId].replace(
          '\\begin{document}',
          '\\begin{document}\nBenchmark Middle End. See \\eqref{eq:mdtexbench}.\n\\begin{equation}\na=b\\label{eq:mdtexbench}\n\\end{equation}\n',
        )
      const files = await require('./nativeResources.cjs').resources(filename, p.files)
      assets = files
      if (p.token) opened.get(p.token).assets = assets
      return { ...p, refs: files.refs }
    }
    let file
    if (ticket) {
      file = requested.get(ticket)
      if (!file) return null
      requested.delete(ticket)
    } else {
      if (host) { host.choose(); return null }
      const choice = await dialog.showOpenDialog(win, {filters, properties:['openFile']})
      if(choice.canceled) return null
      file = choice.filePaths[0]
    }
    const paper = await openSession(file, host?.observe)
    assets = await require('./nativeResources.cjs')
      .resources(file, paper.files)
      .catch(() => null)
    opened.get(paper.token).assets = assets
    if (!assets) return paper
    return { ...paper, refs: assets.refs }
  })
  ipcMain.handle('native:commit', (_, token, files) => {
    const item = opened.get(token)
    if (!item) throw Error('文件已关闭')
    if (
      item.originalEntry &&
      Object.keys(files).length === 1 &&
      Object.hasOwn(files, item.originalEntry)
    ) {
      return item.workspace.save(token, { [item.diskEntry]: files[item.originalEntry] })
    }
    return item.workspace.save(token, files)
  })
  ipcMain.handle('native:save', async (_, raw, firstEntry) => {
    if (probe) return exportPaper(folder, typeof raw === 'string' ? { 'copy.tex': raw } : raw)
    if (raw && typeof raw === 'object') {
      const choice = await dialog.showOpenDialog(win, {
        title: '将载入的 TeX 文件导出到新子目录（不含图片和文献）',
        properties: ['openDirectory'],
      })
      return choice.canceled ? null : exportPaper(choice.filePaths[0], raw)
    }
    if (typeof raw !== 'string' || !raw.isWellFormed()) throw Error('文本编码异常')
    const { filePath } = await dialog.showSaveDialog(win, {
      filters,
      defaultPath: firstEntry && hosted
        ? path.join(await require('./main.cjs').getDefaultOpenPath(), path.basename(firstEntry))
        : firstEntry ? '未命名.tex' : 'paper-copy.tex',
      title: firstEntry ? '保存文稿' : '导出新副本，请使用未占用的文件名',
    })
    if (!filePath) return null
    const handle = await io.open(filePath, 'wx').catch((e) => {
      if (e.code === 'EEXIST') throw Error('目标已存在，请换一个新文件名')
      throw e
    })
    try {
      await handle.writeFile(raw, 'utf8')
      await handle.sync()
    } finally {
      await handle.close()
    }
    if (firstEntry) {
      const paper = await openSession(filePath)
      if (Object.keys(paper.files).length !== 1 || paper.files[paper.entryId] !== raw) {
        opened.delete(paper.token)
        return path.basename(filePath)
      }
      Object.assign(opened.get(paper.token), { originalEntry: firstEntry, diskEntry: paper.entryId })
      return { name: path.basename(filePath), token: paper.token }
    }
    return path.basename(filePath)
  })
  if (host) return {
    ticket(file) {const id=randomUUID();requested.set(id,file);return id},
    stage(file,confirmed){
      for(const [token,item] of opened)if(item.file===file&&!item.originalEntry)return item.workspace.stage(token,file,confirmed)
    },
    sourcesFor(token) {return opened.get(token)?.sources},
    pathFor(token) {return opened.get(token)?.file}
  }
  await win.loadFile(
    path.resolve(__dirname, '../dist/native.html'),
    measure ? { search: '?measure' } : probe ? { search: '?probe' } : {},
  )
  if (!probe) {
    win.show()
    for (const file of process.argv.slice(2)) request(file)
    ready = true
    for (const ticket of requested.keys()) wc.send('native:request', ticket)
    return
  }
  const read = () =>
    wc.executeJavaScript(
      `({status:document.querySelector('#status').textContent,math:document.querySelectorAll('.katex').length,refs:Array.from(document.querySelectorAll('.ref'),e=>e.textContent)})`,
    )
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  for (let i = 0; i < 60; i++) {
    await sleep(100)
    const result = await read()
    if (result.math >= 5 && result.refs[0] === '(4)') {
      log(JSON.stringify(result))
      await wc.executeJavaScript(
        "document.querySelector('#source').click();document.querySelector('#source').click()",
      )
      const check = await read()
      if (check.math !== result.math) throw Error('mode mismatch')
      if (
        !(await wc.executeJavaScript(
          "document.querySelector('#lock').click();document.querySelector('.cm-content').contentEditable==='false'",
        ))
      )
        throw Error('reading editable')
      await wc.executeJavaScript("document.querySelector('#lock').click()")
      log('PASS mode switch + reading lock')
      if (process.env.MDTEX_OS_IME === '1') {
        await wc.executeJavaScript(
          "document.querySelector('.cm-content').focus();window.compositions=[];for(const type of ['compositionstart','compositionend','input'])document.addEventListener(type,e=>window.compositions.push([type,e.isTrusted]),true)",
        )
        win.show()
        win.focus()
        wc.focus()
        await sleep(300)
        fs.writeFileSync(
          path.join(folder, 'ime.ready'),
          String(win.getNativeWindowHandle().readUInt32LE()),
        )
        for (let i = 0; i < 80; i++) {
          await sleep(100)
          if (fs.existsSync(path.join(folder, 'ime.done'))) break
        }
        await sleep(450)
        const got = await wc.executeJavaScript(
          "({events:window.compositions,converted:document.querySelector('.cm-content').textContent.includes('中文')})",
        )
        log(JSON.stringify(got))
        if (
          got.converted &&
          got.events.some((e) => e[0] === 'compositionstart' && e[1]) &&
          got.events.some((e) => e[0] === 'input' && e[1]) &&
          got.events.some((e) => e[0] === 'compositionend')
        ) {
          await wc.executeJavaScript(
            "document.querySelector('#document').click();document.querySelector('#filemenu [data-item=saveAs]').click()",
          )
          await sleep(500)
          const dest = fs.readdirSync(folder).find((x) => x.startsWith('MDTeX-'))
          const expected = fs.readFileSync(
            path.join(__dirname, '../tests/fixtures/native/numbering.tex'),
            'utf8',
          )
          const actual = fs.readFileSync(path.join(folder, dest, 'copy.tex'), 'utf8')
          if (actual.replace('中文', '') !== expected) throw Error('IME changed unrelated content')
          log('PASS Windows IME + export')
          app.exit(0)
        } else app.exit(2)
        return
      }
      if (!process.env.MDTEX_PROBE_FILE)
        await require('../tests/native-pointer.cjs')(wc, read, log, sleep)
      await wc.executeJavaScript("document.querySelector('#open').click()")
      if (process.env.MDTEX_PROBE_FILE) {
        await sleep(2600)
        const sample = await read()
        log(JSON.stringify(sample))
        if (measure) {
          await wc.executeJavaScript("window.dispatchEvent(new Event('measure'));true")
          for (let tick = 0; tick < 1600; tick++) {
            await sleep(100)
            const result = await wc.executeJavaScript('document.body.dataset.measurement')
            if (result) {
              fs.writeFileSync(path.join(folder, 'measurement.json'), result)
              if (JSON.parse(result).error) throw Error(JSON.parse(result).error)
              app.exit(0)
              return
            }
          }
          throw Error('no measurement')
        }
        const loaded = await readPaper(process.env.MDTEX_PROBE_FILE)
        const multi = Object.keys(loaded.files).length > 1
        if (!sample.status.startsWith('v0')) throw Error('paper load failed')
        if (multi) {
          const selected = await wc.executeJavaScript(
            "(()=>{const p=document.querySelector('#parts');p.selectedIndex=2;p.dispatchEvent(new Event('change'));return p.selectedOptions.length})()",
          )
          await sleep(750)
          const count = await wc.executeJavaScript("document.querySelectorAll('.embedded').length")
          log('Embedded ' + count + ' / files ' + Object.keys(loaded.files).length)
          if (!selected || !count)
            throw Error(
              'no embedded document ' +
                (await wc.executeJavaScript("document.querySelector('#notice').textContent")),
            )
        } else if (!sample.math) throw Error('no visible math')
        await wc.executeJavaScript("document.querySelector('#document').click();document.querySelector('#filemenu [data-item=saveAs]').click()")
        await sleep(500)
        const output = fs.readdirSync(folder).find((x) => x.startsWith('MDTeX-'))
        for (const [name, raw] of Object.entries(loaded.files)) {
          if (
            !output ||
            fs.readFileSync(path.join(folder, output, multi ? name : 'copy.tex'), 'utf8') !== raw
          )
            throw Error('paper diff')
        }
        log('PASS unchanged copy')
        if (multi) {
          await wc.executeJavaScript(
            "(()=>{const p=document.querySelector('#parts');p.selectedIndex=2;p.dispatchEvent(new Event('change'))})()",
          )
          await sleep(450)
          if (!(await wc.executeJavaScript("!!document.activeElement.closest('.embedded')")))
            throw Error('lost child focus')
        } else {
          await wc.executeJavaScript("document.querySelector('.cm-content').focus()")
          await sleep(150)
        }
        await wc.insertText('MDTeXprobe')
        await sleep(600)
        const result = await read()
        if (!result.status.startsWith('v1'))
          throw Error(
            'edit not acknowledged ' +
              result.status +
              ' ' +
              (await wc.executeJavaScript(
                "document.activeElement.className+' '+document.querySelector('#notice').textContent",
              )),
          )
        await wc.executeJavaScript("document.querySelector('#document').click();document.querySelector('#filemenu [data-item=saveAs]').click()")
        await sleep(600)
        const edited = fs.readdirSync(folder).find((x) => x.startsWith('MDTeX-') && x !== output)
        const changed = []
        for (const [name, raw] of Object.entries(loaded.files)) {
          const actual = fs.readFileSync(path.join(folder, edited, multi ? name : 'copy.tex'), 'utf8')
          if (actual !== raw) {
            if (actual.replace('MDTeXprobe', '') !== raw) throw Error('unrelated edit')
            changed.push(name)
          }
        }
        if (changed.length !== 1 || (multi && changed[0] === loaded.entryId))
          throw Error('incorrect target')
        log('PASS isolated edit ' + changed[0])
        app.exit(0)
        return
      }
      for (let j = 0; j < 40; j++) {
        await sleep(100)
        if (await wc.executeJavaScript("document.querySelectorAll('.embedded').length===3")) break
      }
      const children = () =>
        wc.executeJavaScript("Array.from(document.querySelectorAll('.embedded'),e=>e.innerText)")
      const before = await children()
      log(JSON.stringify(before))
      if (before.length !== 3 || !before[0].includes('(1)')) throw Error('missing child')
      await wc.executeJavaScript(
        "document.querySelector('.ref').dispatchEvent(new MouseEvent('mousedown',{ctrlKey:true,bubbles:true}))",
      )
      await sleep(250)
      if (
        !(await wc.executeJavaScript(
          "document.querySelector('.embedded').contains(document.activeElement)",
        ))
      )
        throw Error('jump failed')
      log('PASS reference to child')
      await wc.executeJavaScript("document.querySelectorAll('.embedded .cm-content')[2].focus()")
      await wc.insertText('Z')
      await sleep(400)
      const after = await children()
      log(JSON.stringify(after))
      if (!after[1].includes('ZLocal') || !after[2].includes('ZLocal')) throw Error('draft sync')
      await wc.executeJavaScript('window.exerciseRestart()')
      await sleep(650)
      if (
        (await wc.executeJavaScript('window.testStarts!==2')) ||
        JSON.stringify(await children()) !== JSON.stringify(after)
      )
        throw Error('worker recovery changed draft')
      log('PASS terminated worker, injected error and restarted with dirty child')
      await wc.executeJavaScript("document.querySelector('#add').click()")
      await sleep(700)
      if ((await children()).some((t) => t.includes('ZLocal'))) throw Error('new tab borrowed changes')
      await wc.executeJavaScript("document.querySelector('#tabs button').click()")
      await sleep(700)
      if (!(await children())[2]?.includes('ZLocal')) throw Error('tab lost changes')
      await wc.executeJavaScript("document.querySelector('#print').click()")
      if (
        !(await wc.executeJavaScript(
          "document.querySelector('#printout article')?.textContent.split('ZLocal').length===3",
        ))
      )
        throw Error('print snapshot')
      await wc.executeJavaScript("document.querySelectorAll('#printout button')[1].click()")
      log('PASS tab restore and print both unsaved occurrences')
      await wc.executeJavaScript("document.querySelector('#document').click();document.querySelector('#filemenu [data-item=saveAs]').click()")
      await sleep(400)
      const output = fs.readdirSync(folder).find((x) => x.startsWith('MDTeX-'))
      for (const name of ['main.tex', 'part.tex', 'shared.tex']) {
        const expected =
          (name === 'shared.tex' ? 'Z' : '') +
          fs.readFileSync(path.join(__dirname, '../tests/fixtures/native', name), 'utf8')
        if (fs.readFileSync(path.join(folder, output, name), 'utf8') !== expected)
          throw Error('bad export ' + name)
      }
      log('PASS three file byte diff')
      await wc.executeJavaScript(
        "document.querySelectorAll('.embedded .cm-content')[2].dispatchEvent(new KeyboardEvent('keydown',{key:'z',code:'KeyZ',ctrlKey:true,bubbles:true}))",
      )
      await sleep(400)
      const restored = await children()
      log(JSON.stringify(restored))
      if (restored.some((x) => x.includes('ZLocal'))) throw Error('undo')
      if (!(await wc.executeJavaScript("document.querySelector('#save').disabled")))
        throw Error('export retained original target')
      await wc.executeJavaScript("document.querySelector('#open').click()")
      await sleep(650)
      await wc.executeJavaScript("document.querySelectorAll('.embedded .cm-content')[2].focus()")
      await wc.insertText('中文😀')
      await wc.executeJavaScript("document.querySelector('#save').click()")
      await sleep(500)
      if (!fs.readFileSync(path.join(folder, 'fixture/shared.tex'), 'utf8').includes('中文😀'))
        throw Error('immediate save lost edit')
      await wc.executeJavaScript("document.querySelector('#open').click()")
      await sleep(700)
      const reopened = await children()
      if (reopened.length !== 3 || !reopened.slice(1).every((x) => x.includes('中文😀')))
        throw Error('reopen')
      log('PASS immediate save and reopen after Unicode insertion')
      const js = (code) => wc.executeJavaScript(code)
      await js(
        "document.querySelector('main .cm-content').focus();document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'a',code:'KeyA',ctrlKey:true,bubbles:true}));document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Delete',code:'Delete',bubbles:true}))",
      )
      await sleep(250)
      if (
        !(await js("document.querySelector('#notice').textContent.includes('跨文件')")) ||
        (await read()).status.slice(0, 2) !== 'v0' ||
        JSON.stringify(await children()) !== JSON.stringify(reopened)
      )
        throw Error('cross-file delete unverified')
      log('PASS blocked select-all deletion')
      await js(
        "window.originalSet=Storage.prototype.setItem;Storage.prototype.setItem=()=>{throw new DOMException('Full','QuotaExceededError')};document.querySelectorAll('.embedded .cm-content')[2].focus()",
      )
      await wc.insertText('Quota')
      await sleep(900)
      if (!(await js("document.querySelector('#notice').textContent.includes('存储失败')")))
        throw Error('quota warning missing')
      log('PASS recovery quota warning')
      await js('Storage.prototype.setItem=window.originalSet;true')
      await wc.insertText('Recovery')
      await sleep(900)
      if (!(await js("localStorage.getItem('mdtex-native-recovery-1')?.includes('QuotaRecovery')")))
        throw Error('missing snapshot')
      await js('window.onbeforeunload=null')
      wc.reload()
      await sleep(1400)
      const recovered = await children()
      if (
        recovered.length !== 3 ||
        !recovered.slice(1).every((t) => t.includes('QuotaRecovery')) ||
        !(await js("document.querySelector('#save').disabled"))
      )
        throw Error('reload lost or retained target')
      log('PASS restored dirty children after renderer reload, no original write access')
      log('PASS')
      app.exit(0)
      return
    }
  }
  throw Error(JSON.stringify(await read()))
}
if (hosted) module.exports = { start }
else {
  app.whenReady().then(()=>start()).catch(fail)
  app.on('window-all-closed', () => app.quit())
}
