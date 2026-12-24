const fs = require('node:fs/promises')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')

const limit = 32 * 1024 * 1024
const managed = /(?:^|[<("])(?:\.\/)?assets\/(mdtex-[0-9a-f]{32}\.(?:png|jpg|gif|webp|bmp|avif))(?=[>)\s])/gm

function imageName(bytes) {
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.byteLength > limit) {
    throw Error('图片为空或超过 32 MiB。')
  }
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const head = b.subarray(0, 16).toString('latin1')
  let ext
  if (head.startsWith('\x89PNG\r\n\x1a\n') && head.slice(12) === 'IHDR') ext = 'png'
  else if (head.startsWith('\xff\xd8\xff')) ext = 'jpg'
  else if (/^GIF8[79]a/.test(head)) ext = 'gif'
  else if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') ext = 'webp'
  else if (head.startsWith('BM')) ext = 'bmp'
  else if (/^ftypavi[fs]$/.test(head.slice(4, 12))) ext = 'avif'
  else throw Error('不支持此图片格式。')
  return 'mdtex-' + createHash('sha256').update(b).digest('hex').slice(0, 32) + '.' + ext
}

function draftPath() {
  return path.join(require('electron').app.getPath('userData'), 'markdown-drafts', 'draft.md')
}

async function saveImage(documentPath, bytes) {
  const name = imageName(bytes)
  const folder = path.join(path.dirname(documentPath || draftPath()), 'assets')
  await fs.mkdir(folder, { recursive: true })
  const dir = await fs.lstat(folder)
  if (!dir.isDirectory() || dir.isSymbolicLink()) throw Error('无法写入图片目录。')
  const dest = path.join(folder, name)
  const temp = path.join(folder, '.mdtex-' + randomUUID() + '.tmp')
  // Publish only a complete file and never replace existing user data.
  try {
    await fs.writeFile(temp, bytes, { flag: 'wx' })
    try {
      await fs.link(temp, dest)
    } catch (err) {
      if (!['EPERM', 'ENOSYS', 'ENOTSUP', 'EACCES', 'EXDEV', 'EINVAL'].includes(err.code)) throw err
      await fs.copyFile(temp, dest, 1)
    }
  } catch (err) {
    if (err.code !== 'EEXIST') throw err
    const current = await fs.lstat(dest)
    if (
      !current.isFile() ||
      current.size !== bytes.byteLength ||
      imageName(await fs.readFile(dest)) !== name
    ) {
      throw Error('目标图片已被修改，未覆盖原文件。')
    }
  } finally {
    await fs.unlink(temp).catch(() => {})
  }
  return './assets/' + name
}

// Drafts and Save As keep the same Markdown. Copy only referenced, verified
// attachments created by this feature, never arbitrary links from the input.
async function copyImages(source, destination, text) {
  if (!text.includes('assets/mdtex-') || path.dirname(source) === path.dirname(destination)) return
  const matches = new Set(Array.from(text.matchAll(managed), (m) => m[1]))
  for (const name of matches) {
    const file = path.join(path.dirname(source), 'assets', name)
    const info = await fs.lstat(file).catch((e) => {
      if (e.code !== 'ENOENT') throw e
    })
    if (!info?.isFile() || info.size > limit) continue
    const bytes = await fs.readFile(file)
    if (imageName(bytes) === name) await saveImage(destination, bytes)
  }
}
module.exports = { imageName, saveImage, copyImages, draftPath }
