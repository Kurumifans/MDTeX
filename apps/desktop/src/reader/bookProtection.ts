import { all, type Archive } from './archive'

// Inspect the ZIP directory, including books with an unencrypted mimetype entry.
export function zipProtected(bytes: Uint8Array) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let end = bytes.length - 22; end >= Math.max(0, bytes.length - 65557); end--) {
    if (v.getUint32(end, true) !== 0x06054b50 || end + 22 + v.getUint16(end + 20, true) !== bytes.length)
      continue
    let p = v.getUint32(end + 16, true)
    for (let i = 0; i < v.getUint16(end + 10, true) && p + 46 <= end; i++) {
      if (v.getUint32(p, true) !== 0x02014b50) break
      if (v.getUint16(p + 8, true) & 1) return true
      p += 46 + v.getUint16(p + 28, true) + v.getUint16(p + 30, true) + v.getUint16(p + 32, true)
    }
    break
  }
  return false
}

export function checkRights(book: Archive) {
  if (book.has('META-INF/license.lcpl'))
    throw Error('此电子书使用 Readium LCP 保护，请使用已获授权的阅读器。')
  if (!book.has('META-INF/encryption.xml')) return
  const xml = book.xml('META-INF/encryption.xml')
  for (const data of all(xml, 'EncryptedData')) {
    const algorithm = all(data, 'EncryptionMethod')[0]?.getAttribute('Algorithm')
    if (algorithm === 'http://www.idpf.org/2008/embedding' || algorithm === 'http://ns.adobe.com/pdf/enc#RC')
      continue
    const adobe =
      book.has('META-INF/rights.xml') && book.text('META-INF/rights.xml').includes('ns.adobe.com/adept')
    throw Error(
      adobe
        ? '此电子书使用 Adobe DRM 保护，请使用已获授权的阅读器。'
        : '此电子书的内容已加密，不支持这种保护方式。',
    )
  }
}
