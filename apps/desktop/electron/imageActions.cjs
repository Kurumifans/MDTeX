const fs = require('node:fs/promises')
const path = require('node:path')
const { fileURLToPath, pathToFileURL } = require('node:url')
const { dialog, shell, clipboard } = require('electron')
const { saveImage, imageName } = require('./markdownPaste.cjs')
const pending = new WeakMap()
const limit = 32 * 1024 * 1024

async function download(session, url) {
  const response = await session.fetch(url, {
    credentials: 'omit',
    signal: AbortSignal.timeout(20000),
    referrerPolicy: 'no-referrer',
  })
  if (!response.ok || !response.body) throw Error('无法下载图片，请检查链接。')
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    if ((size += chunk.length) > limit) throw Error('在线图片超过 32 MiB。')
    chunks.push(chunk)
  }
  const bytes = Buffer.concat(chunks)
  const name = imageName(bytes)
  return { bytes, ext: path.extname(name) }
}

function relative(doc, file) {
  if (!doc) throw Error('请先保存文稿。')
  const ref = path.relative(path.dirname(doc), file)
  if (path.isAbsolute(ref)) throw Error('图片与文稿位于不同的驱动器，请使用绝对路径。')
  return ref
    .split(path.sep)
    .join('/')
    .replace(/[%#&'() ]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())
}

async function run(parent, wc, doc, { action, src, x, y }) {
  const url = new URL(src)
  const web = ['http:', 'https:'].includes(url.protocol)
  if (url.username || url.password || (!web && (url.protocol !== 'file:' || url.host)))
    throw Error('不支持此图片地址。')
  const file = web ? null : fileURLToPath(url)
  if (file && (!/\.(?:png|jpe?g|gif|webp|bmp|avif|ico|svg)$/i.test(file) || file.slice(2).includes(':')))
    throw Error('不支持此图片格式。')
  if (action === 'path') {
    clipboard.writeText(file || url.href)
    return
  }
  if (action === 'copy') {
    if (Number.isInteger(x) && Number.isInteger(y)) wc.copyImageAt(x, y)
    return
  }
  if (action === 'open') {
    if (web) await shell.openExternal(url.href)
    else shell.showItemInFolder(file)
    return
  }
  if (web && action === 'download') return saveImage(doc, (await download(wc.session, url.href)).bytes)
  if (file && action === 'absolute') return pathToFileURL(file).href
  if (file && action === 'relative') return relative(doc, file)
  const moving = action === 'move'
  if (action !== 'save' && !(moving && file && doc)) throw Error('无法执行此图片操作。')
  if (file && !(await fs.lstat(file)).isFile()) throw Error('找不到原图或图片为符号链接。')
  const remote = web ? await download(wc.session, url.href) : null
  const ext = remote?.ext || path.extname(file)
  const choice = await dialog.showSaveDialog(parent, {
    title: moving ? '重命名或移动图片' : '图片另存为',
    defaultPath: file || path.join(doc ? path.dirname(doc) : '', 'image' + ext),
    filters: [{ name: '图片', extensions: [ext.slice(1)] }],
  })
  const dest = choice.filePath
  if (choice.canceled || !dest || dest.toLowerCase() === file?.toLowerCase()) return
  if (path.extname(dest).toLowerCase() !== ext.toLowerCase()) throw Error('请保留原图片格式。')
  if (moving) {
    const answer = await dialog.showMessageBox(parent, {
      type: 'question',
      buttons: ['移动', '取消'],
      cancelId: 1,
      defaultId: 1,
      message: '移动图片并更新本文中的引用？',
      detail: file + '\n→ ' + dest + '\n\n保存文稿后原图将移入回收站。其他文稿的链接不会更新。',
    })
    if (answer.response !== 0) return
  }
  try {
    if (remote) await fs.writeFile(dest, remote.bytes, { flag: 'wx' })
    else await fs.copyFile(file, dest, 1)
  } catch (error) {
    if (error.code === 'EEXIST') throw Error('同名文件已存在，请换一个名称。')
    throw error
  }
  if (!moving) return
  const target = path.isAbsolute(path.relative(path.dirname(doc), dest))
    ? pathToFileURL(dest).href
    : relative(doc, dest)
  const list = pending.get(wc) || []
  list.push({ doc, file, dest, target })
  pending.set(wc, list)
  return target
}

async function identical(first, second, size) {
  const a = await fs.open(first, 'r')
  try {
    const b = await fs.open(second, 'r')
    try {
      const left = Buffer.allocUnsafe(65536),
        right = Buffer.allocUnsafe(65536)
      for (let pos = 0; pos < size; pos += left.length) {
        const n = Math.min(left.length, size - pos)
        const [l, r] = await Promise.all([a.read(left, 0, n, pos), b.read(right, 0, n, pos)])
        if (l.bytesRead !== n || r.bytesRead !== n || !left.subarray(0, n).equals(right.subarray(0, n)))
          return false
      }
      return true
    } finally {
      await b.close()
    }
  } finally {
    await a.close()
  }
}

// Never retire an original on a rejected save, discarded edit, changed file or ambiguous link.
async function afterSave(wc, doc, text) {
  const list = pending.get(wc)
  if (!list) return
  pending.delete(wc)
  for (const { doc: owner, file, dest, target } of list) {
    if (doc !== owner || (!text.includes('(<' + target + '>') && !text.includes('src="' + target + '"')))
      continue
    try {
      const remaining = text
        .replaceAll(target, '')
        .replace(/(?:%[\da-f]{2})+/gi, (s) => decodeURIComponent(s))
      if (remaining.toLowerCase().includes(path.basename(file).toLowerCase())) continue
      const info = await fs.lstat(file)
      const copy = await fs.lstat(dest)
      if (!info.isFile() || !copy.isFile() || info.size !== copy.size) continue
      if (await identical(file, dest, info.size)) await shell.trashItem(file)
    } catch {
      /* Retain both copies when verification or recycling fails. */
    }
  }
}
module.exports = { run, afterSave }
