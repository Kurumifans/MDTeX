const iconv = {
  decode: (...a) => require('iconv-lite').decode(...a),
  encode: (...a) => require('iconv-lite').encode(...a),
}
function decodeText(bytes) {
  let encoding = 'utf8',
    skip = 0
  if (bytes.subarray(0, 3).equals(Buffer.from([239, 187, 191]))) skip = 3
  else if (bytes[0] === 255 && bytes[1] === 254) {
    encoding = 'utf16le'
    skip = 2
  } else if (bytes[0] === 254 && bytes[1] === 255) {
    encoding = 'utf16be'
    skip = 2
  } else {
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      encoding = 'gb18030'
    }
  }
  const body = bytes.subarray(skip)
  const raw = encoding === 'utf8' ? body.toString('utf8') : iconv.decode(body, encoding, { stripBOM: false })
  if (
    raw.includes('\0') ||
    !body.equals(encoding === 'utf8' ? Buffer.from(raw) : iconv.encode(raw, encoding))
  )
    throw Error('无法无损识别此文本编码，请先转换为 UTF-8。')
  const endings = raw.match(/\r\n|\r|\n/g) ?? []
  const eol = endings[0] ?? '\r\n'
  const text = raw.replace(/\r\n?/g, '\n')
  const info =
    encoding.toUpperCase().replace('UTF', 'UTF-') +
    (skip ? ' BOM' : '') +
    ' · ' +
    { '\r\n': 'CRLF', '\r': 'CR', '\n': 'LF' }[eol]
  return {
    text,
    info,
    encode(next) {
      if (typeof next !== 'string') throw Error('文本内容无效')
      let i = 0
      const value = next.replace(/\r\n?|\n/g, () => endings[i++] ?? eol)
      if (encoding === 'utf8' && value.isWellFormed()) return Buffer.from((skip ? '\ufeff' : '') + value)
      const encoded = iconv.encode(value, encoding)
      if (iconv.decode(encoded, encoding, { stripBOM: false }) !== value)
        throw Error('原编码无法表示修改后的内容，文件未覆盖。')
      return Buffer.concat([bytes.subarray(0, skip), encoded])
    },
  }
}
module.exports = { decodeText }
