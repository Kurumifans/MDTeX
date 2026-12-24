const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')

const pendingWrites = new Map()

async function replaceDocument(filePath, content, expectedContent) {
  const tempPath = path.join(path.dirname(filePath), `.mdtex-save-${randomUUID()}.tmp`)
  try {
    let written
    const handle = await fs.open(tempPath, 'wx')
    try {
      await handle.writeFile(content, 'utf8')
      await handle.sync()
      written=await handle.stat({bigint:true})
    } finally {
      await handle.close()
    }

    if (typeof expectedContent === 'string' || Buffer.isBuffer(expectedContent)) {
      let actualContent
      try {
        actualContent = await fs.readFile(filePath, Buffer.isBuffer(expectedContent) ? null : 'utf8')
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
      }
      if (Buffer.isBuffer(expectedContent) ? !actualContent?.equals(expectedContent) : actualContent !== expectedContent) {
        throw new Error('The file changed outside MDTeX or was moved/deleted. The original has not been overwritten. Use Save As to save your edits to another file. / 文件已被外部修改或移动/删除，未覆盖原文件。请使用“另存为”保存当前修改。')
      }
    }

    // Replacing a fully written sibling file avoids truncating the original if
    // a write fails or the process stops midway through writing the new data.
    await fs.rename(tempPath, filePath)
    require('./documentWatch.cjs').saved(filePath,written)
    return { path: filePath, content }
  } finally {
    await fs.rm(tempPath, { force: true }).catch(() => {})
  }
}

function saveDocumentAtomically(filePath, content, expectedContent) {
  const absolutePath = path.resolve(filePath)
  const key = process.platform === 'win32' ? absolutePath.toLowerCase() : absolutePath
  const previous = pendingWrites.get(key) ?? Promise.resolve()
  const result = previous.catch(() => {}).then(() => replaceDocument(absolutePath, content, expectedContent))
  pendingWrites.set(key, result)
  const clear = () => {
    if (pendingWrites.get(key) === result) pendingWrites.delete(key)
  }
  void result.then(clear, clear)
  return result
}

module.exports = { saveDocumentAtomically }
