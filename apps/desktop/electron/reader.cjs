require('./appearance.cjs')
const { ipcMain, dialog } = require('electron')
const path = require('node:path')
const fs = require('node:fs/promises')
const { createHash } = require('node:crypto')
const { decodeText } = require('./textCodec.cjs')
const { saveDocumentAtomically } = require('./documentStorage.cjs')

const {bookExtensions,readerExtension}=require('./readerLaunch.cjs')
const isBook = type => bookExtensions.includes('.'+type)
const sessions = new Map()
const key = (file) => (process.platform === 'win32' ? file.toLowerCase() : file)
const find = (file) =>
  [...sessions.values()].flatMap((g) => [...g.docs.values()]).find((s) => s.file && key(s.file) === key(file))
function session(event, id) {
  const item = sessions.get(event.sender)?.docs.get(String(id))
  if (!item || event.senderFrame !== event.sender.mainFrame) throw Error('无效的文档窗口')
  return item
}
function details(s) {
  return {
    name: s.file ? path.basename(s.file) : s.name,
    untitled: !s.file,
    preparing: s.preparing,
    checkpoint: !!s.file && ['txt','docx'].includes(s.type) && require('./readerRecovery.cjs').exists(s),
    type: s.type,
    info: s.codec?.info ?? '',
    id: !s.file ? s.name : createHash('sha256').update(key(s.file)).digest('hex').slice(0, 24),
  }
}
function attach(win, wc) {
  const docs = new Map()
  let serial = 0
  const group = {
    docs,
    add(file, draft, position, preparing = false) {
      const type = file ? readerExtension(file).slice(1) : draft.type
      if (!file && !['txt', 'docx'].includes(type)) throw Error('不支持新建此格式')
      const id = String(++serial)
      docs.set(id, { win, file, type, position, name: draft?.name, preparing })
      return id
    },
    pathFor(id) {
      return docs.get(id)?.file
    },
    release(id) {
      const item = docs.get(id)
      if (item?.chunks) void item.chunks.return().catch(() => {})
      docs.delete(id)
    },
  }
  sessions.set(wc, group)
  wc.once('destroyed', () => {
    for (const id of docs.keys()) group.release(id)
    sessions.delete(wc)
  })
  return group
}
ipcMain.handle('reader:peek', async (event, id) => {
  const s = session(event, id)
  if ('sample' in s) {
    const value = s.sample
    delete s.sample
    return value
  }
  return peek(s)
})
async function peek(s) {
  if (!s.file || s.type !== 'txt') return null
  const handle = await fs.open(s.file, 'r')
  try {
    const { size } = await handle.stat()
    if (size < 2 * 1024 * 1024 || size > 128 * 1024 * 1024) return null
    const fraction = s.position?.range ? s.position.top / s.position.range : 0
    const at = Math.max(0, Math.min(size - 16384, Math.floor(fraction * size)))
    const data = Buffer.alloc(s.preparing ? 256 * 1024 : 16384)
    const { bytesRead } = await handle.read(data, 0, data.length, at)
    let start = at ? data.indexOf(10) + 1 : 0
    if (at && !start) while ((data[start] & 192) === 128) start++
    const text = new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(start, bytesRead), {
      stream: true,
    })
    if (!text.includes('\0')) return text
  } catch {
    /* use the strict decoder below */
  } finally {
    await handle.close()
  }
  return null
}
ipcMain.handle('reader:chunk', async (event, id) => {
  const s = session(event, id)
  try {
    const { value } = await s.chunks.next()
    if (value.last) {
      await s.chunks.return()
      delete s.chunks
    }
    return value
  } catch (e) {
    delete s.chunks
    if (e instanceof TypeError) return { legacy: true }
    throw e
  }
})
ipcMain.handle('reader:load', async (event, id, legacy) => {
  const s = session(event, id)
  if (!s.file) {
    s.bytes = Buffer.alloc(0)
    if (s.type === 'txt') s.codec = decodeText(s.bytes)
    return { ...details(s), data: s.codec ? '' : s.bytes }
  }
  const { size } = await fs.stat(s.file)
  if (s.preparing && size > 4 * 1024 * 1024) throw Error('延后加载大文件')
  if (size > 128 * 1024 * 1024) throw Error('文件超过 128 MB，无法在阅读窗口打开。')
  if (s.type === 'txt' && size >= 2 * 1024 * 1024) {
    if (!legacy) {
      s.chunks = require('./textChunks.cjs').readChunks(s)
      return { ...details(s), stream: true }
    }
    const { Worker } = require('node:worker_threads')
    const result = await new Promise((resolve, reject) => {
      const worker = new Worker(path.join(__dirname, 'textLoad.cjs'), { workerData: s.file })
      worker.once('message', resolve)
      worker.once('error', reject)
      worker.once('exit', () => reject(Error('文本加载中断')))
    })
    s.bytes = Buffer.from(result.bytes)
    s.codec = { info: result.info, encode: (value) => decodeText(s.bytes).encode(value) }
    return { ...details(s), data: result.text }
  }
  if (isBook(s.type))
    return { ...details(s), chapter: s.position?.chapter, data: await fs.readFile(s.file) }
  s.bytes = await fs.readFile(s.file)
  if (s.type === 'txt') s.codec = decodeText(s.bytes)
  return { ...details(s), chapter: s.position?.chapter, data: s.codec ? s.codec.text : s.bytes }
})
ipcMain.handle('reader:review', (event,id,action,payload)=>require('./readerRecovery.cjs').run(session(event,id),action,payload))
ipcMain.handle('reader:save', async (event, id, data, as) => {
  const s = session(event, id)
  if ((!s.bytes && !s.digest) || s.pending || isBook(s.type)) throw Error('当前文档无法保存')
  s.pending = true
  try {
    let target = s.file
    if (as || !s.file) {
      const choice = await dialog.showSaveDialog(s.win, {
        title: as ? '另存为' : '保存文稿',
        defaultPath: s.file || path.join(await require('./main.cjs').getDefaultOpenPath(), s.name),
        filters: [{ name: s.type.toUpperCase(), extensions: [s.type] }],
      })
      if (choice.canceled || !choice.filePath) return null
      target = choice.filePath
      if (path.extname(target).toLowerCase() !== '.' + s.type) throw Error('请选择相同格式的文件名。')
      if (find(target) && find(target) !== s) throw Error('目标文件已在其他标签页打开。')
    }
    const bytes = s.codec ? s.codec.encode(data) : Buffer.from(data)
    if (s.type === 'docx' && bytes.readUInt32LE(0) !== 0x04034b50) throw Error('Word 文档数据无效。')
    await saveDocumentAtomically(
      target,
      bytes,
      s.file && key(target) === key(s.file) ? await require('./textChunks.cjs').baseline(s) : undefined,
    )
    if(s.queue) await require('./readerRecovery.cjs').clear(s)?.catch(()=>{})
    s.file = target
    if (s.digest) require('./textChunks.cjs').saved(s, bytes)
    else {
      s.bytes = bytes
      if (s.codec) s.codec = decodeText(bytes)
    }
    return details(s)
  } finally {
    s.pending = false
  }
})
module.exports = { attach, peek }
