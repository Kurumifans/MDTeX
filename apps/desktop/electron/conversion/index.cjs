const path = require('node:path')
const fs = require('node:fs/promises')
const os = require('node:os')
const { fork } = require('node:child_process')
const { readerExtension } = require('../readerLaunch.cjs')
const writing = ['txt', 'md', 'tex', 'docx']
const formats = Object.fromEntries(Array.from(require('../formats.cjs').types,([ext,d])=>[ext.slice(1),d.convert||[]]))
function source(item) {
  const ext = readerExtension(item.file || item.name).slice(1)
  return ext === 'markdown' || item.pane?.kind === 'markdown' ? 'md' : ext
}
function options(item) {
  return formats[source(item)] ?? []
}
async function exists(p) {
  try {
    await fs.lstat(p)
    return true
  } catch (e) {
    if (e.code === 'ENOENT') return false
    throw e
  }
}
async function unused(dir, name, ext) {
  let n = 1
  for (;;) {
    const p = path.join(dir, name + (n === 1 ? '' : ' (' + n + ')') + ext)
    if (!(await exists(p))) return p
    n++
  }
}
function run(job) {
  return new Promise((resolve, reject) => {
    const child = fork(path.join(__dirname, 'worker.cjs'), [job], {
      windowsHide: true,
      silent: true,
      execArgv: [],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', MDTEX_CONVERT_TOOLS: JSON.stringify(require('../platform.cjs').settings()) },
    })
    child.stdout.resume()
    child.stderr.resume()
    let report
    child.on('message', (m) => (report = m))
    child.on('error', reject)
    child.on('exit', (code) =>
      code === 0 && report?.ok ? resolve(report) : reject(Error(report?.error || '转换进程已停止。')),
    )
  })
}
async function publish(root, file, format, assets) {
  const dest = path.dirname(file)
  const folder = path.join(root, 'out', assets)
  const resources = path.join(dest, assets)
  const output = path.join(root, 'out', 'converted.' + format)
  const withFiles = await exists(folder)
  if ((await exists(file)) || (withFiles && (await exists(resources))))
    throw Error('目标已存在，请换一个名称。')
  const partial = await fs.mkdtemp(path.join(dest, '.mdtex-copy-'))
  let moved = false
  try {
    if (withFiles)
      await fs.cp(folder, path.join(partial, 'media'), { recursive: true, errorOnExist: true, force: false })
    {
      const info = await fs.stat(output)
      if (!info.size) throw Error('未生成有效内容。')
      await fs.copyFile(output, path.join(partial, 'file'))
    }
    if (withFiles) {
      const destination = resources
      if (await exists(destination)) throw Error('目标文件夹已存在。')
      await fs.rename(path.join(partial, 'media'), destination)
      moved = true
    }
    {
      // Exclusive creation; never overwrite a document even if another app just saved it.
      try {
        await fs.link(path.join(partial, 'file'), file)
      } catch (e) {
        if (!['EPERM', 'ENOSYS', 'ENOTSUP', 'EACCES', 'EXDEV', 'EINVAL'].includes(e.code)) throw e
        await fs.copyFile(path.join(partial, 'file'), file, 1)
      }
    }
  } catch (e) {
    if (moved) await fs.rename(resources, path.join(partial, 'media')).catch(() => {})
    throw e
  } finally {
    await fs.rm(partial, { recursive: true, force: true }).catch(() => {})
  }
}
let running = false
async function start(ctx, item, format) {
  const { dialog, win, toast, command, activate, done } = ctx
  if (!item || !options(item).includes(format)) return
  if (running) return toast('已有转换任务正在运行')
  const from = source(item)
  if (format === 'pdf' && writing.includes(from)) {
    await activate(item)
    await command(item.pane, 'convertPrint')
    return
  }
  const name = item.file || item.name
  const title = path.basename(name).slice(0, -readerExtension(name).length) || '文稿'
  const ext = '.' + format
  const dir = item.file ? path.dirname(item.file) : require('electron').app.getPath('documents')
  const target = await unused(dir, title, ext)
  let detail = ''
  if (format === 'txt') detail = '仅保留可读文本，图片和排版会丢失。'
  else if (from === 'tex' || from === 'docx' || (from === 'md' && format === 'docx'))
    detail = '复杂公式、图表、引用和版式可能发生变化，请核对转换结果。'
  else if (['md', 'docx'].includes(format) && !writing.includes(from))
    detail = '部分样式、分页和脚注可能发生变化。'
  if (
    detail &&
    (
      await dialog.showMessageBox(win, {
        type: 'question',
        title: '转换为 ' + format.toUpperCase(),
        message: '转换副本',
        detail,
        buttons: ['继续', '取消'],
        defaultId: 0,
        cancelId: 1,
      })
    ).response !== 0
  )
    return
  const choice = await dialog.showSaveDialog(win, {
    title: '转换为 ' + format.toUpperCase(),
    buttonLabel: '转换',
    defaultPath: target,
    filters: [{ name: format.toUpperCase(), extensions: [format] }],
  })
  if (choice.canceled || !choice.filePath) return
  let file = choice.filePath
  if (ext && !file.toLowerCase().endsWith(ext)) file += ext
  if ((await exists(file)) || ctx.inUse(file)) return toast('目标已存在，请选择新名称')
  await activate(item)
  const pane = item.pane,
    id = item.id
  const snapshot = await command(pane, 'convertSource', id)
  if (from === 'epub' && snapshot.bytes) {
    const confirm = await dialog.showMessageBox(win, {
      type: 'question',
      title: '转换副本',
      message: '转换后的副本将不再受密码保护。',
      buttons: ['继续', '取消'],
      cancelId: 1,
      defaultId: 1,
    })
    if (confirm.response !== 0) return
  }
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mdtex-convert-'))
  const assets = 'media-' + path.basename(root).slice(-6)
  running = true
  const jobFile = path.join(root, 'job.json')
  const job = {
    from,
    format,
    file: item.file || (from === 'md' ? require('../markdownPaste.cjs').draftPath() : null),
    title,
    assets,
    entry: snapshot.entry,
    children: snapshot.children,
  }
  const cleanup = async () => {
    running = false
    if (!win.isDestroyed()) win.setProgressBar(-1)
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
  }
  const prepare = async () => {
    await fs.mkdir(path.join(root, 'out'))
    if (snapshot.text !== undefined || snapshot.bytes)
      await fs.writeFile(path.join(root, 'input'), snapshot.text ?? snapshot.bytes)
    else if (item.file) await fs.copyFile(item.file, path.join(root, 'input'))
    else throw Error('文稿尚未就绪。')
    await fs.writeFile(jobFile, JSON.stringify(job))
  }
  win.setProgressBar(2)
  toast('正在转换…')
  // Capture the latest editor state before releasing the workspace queue. The CPU-intensive work runs independently.
  try {
    await prepare()
  } catch (e) {
    await cleanup()
    throw e
  }
  void (async () => {
    try {
      const result = await run(jobFile)
      if (win.isDestroyed()) return
      if (result.warnings.length) {
        const q = await dialog.showMessageBox(win, {
          type: 'warning',
          title: 'MDTeX',
          message: '部分内容需要核对',
          detail: result.warnings.slice(0, 5).join('\n'),
          buttons: ['保留副本', '取消'],
          cancelId: 1,
        })
        if (q.response !== 0) return
      }
      await publish(root, file, format, assets)
      done(file, format)
    } catch (e) {
      if (!win.isDestroyed()) toast('转换失败 · ' + e.message.slice(0, 130))
    } finally {
      await cleanup()
    }
  })()
}
module.exports = { options, source, start, publish, unused }
