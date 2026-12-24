// Sequential, bounded UTF-8 reads. A token keeps the next chunk tied to the
// same open handle. Original EOLs and a digest suffice for lossless writes.
const fs = require('node:fs/promises')
const { createHash } = require('node:crypto')
const { version } = require('./prefetch.cjs')
const endings = ['\n', '\r\n', '\r']
const width = 2 * 1024 * 1024
async function* readChunks(state) {
  const handle = await fs.open(state.file, 'r')
  try {
    const initial = await handle.stat()
    if (!initial.isFile() || initial.size > 128 * 1024 * 1024) throw Error('文件已变化')
    const decoder = new TextDecoder('utf-8', { fatal: true })
    const hash = createHash('sha256')
    let first,
      bom = false,
      offset = 0,
      carry = ''
    const lines = []
    const buffer = Buffer.allocUnsafe(width)
    do {
      const { bytesRead } = await handle.read(buffer, 0, Math.min(width, initial.size - offset), offset)
      if (!bytesRead && offset < initial.size) throw Error('文件已变化')
      const bytes = buffer.subarray(0, bytesRead)
      if (offset === 0) bom = bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191
      hash.update(bytes)
      offset += bytesRead
      const last = offset >= initial.size
      let value = carry + decoder.decode(bytes, { stream: !last })
      if (value.includes('\0')) throw new TypeError('编码需要完整检测')
      carry = !last && value.endsWith('\r') ? '\r' : ''
      if (carry) value = value.slice(0, -1)
      const modes = []
      for (const m of value.matchAll(/\r\n?|\n/g)) {
        first ??= m[0]
        modes.push(endings.indexOf(m[0]))
      }
      if (modes.length) lines.push(Uint8Array.from(modes))
      if (last) {
        if (version(initial) !== version(await handle.stat())) throw Error('读取期间文件已改变')
        const base = first ?? '\r\n'
        state.digest = hash.digest('hex')
        state.codec = utf8Codec(bom, base, lines)
      }
      yield { text: value.replace(/\r\n?/g, '\n'), last, info: state.codec?.info }
    } while (offset < initial.size)
  } finally {
    await handle.close()
  }
}
function utf8Codec(bom, base, lines) {
  return {
    info: 'UTF-8' + (bom ? ' BOM' : '') + ' · ' + ['LF', 'CRLF', 'CR'][endings.indexOf(base)],
    encode(next) {
      if (typeof next !== 'string' || !next.isWellFormed()) throw Error('文本内容无效')
      let i = 0,
        j = 0
      const raw = next.replace(/\r\n?|\n/g, () => {
        if (j === lines[i]?.length) {
          j = 0
          i++
        }
        return endings[lines[i]?.[j++]] ?? base
      })
      return Buffer.from((bom ? '\ufeff' : '') + raw)
    },
  }
}
// After a successful atomic write keep only the digest and exact new EOL map.
// Build the codec separately so its closure cannot pin the encoded buffer.
function saved(state, bytes) {
  const lines = []
  let part = new Uint8Array(65536),
    length = 0,
    first
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] !== 10 && bytes[i] !== 13) continue
    const mode = bytes[i] === 10 ? 0 : bytes[i + 1] === 10 ? 1 : 2
    if (mode === 1) i++
    first ??= mode
    if (length === part.length) {
      lines.push(part)
      part = new Uint8Array(65536)
      length = 0
    }
    part[length++] = mode
  }
  if (length) lines.push(part.slice(0, length))
  state.codec = utf8Codec(
    bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191,
    endings[first ?? 1],
    lines,
  )
  state.digest = createHash('sha256').update(bytes).digest('hex')
  delete state.bytes
}
async function baseline(s) {
  if (!s.digest) return s.bytes
  const bytes = await fs.readFile(s.file)
  if (createHash('sha256').update(bytes).digest('hex') !== s.digest)
    throw Error('文件已被外部修改，请另存为副本。')
  return bytes
}
module.exports = { readChunks, baseline, saved }
