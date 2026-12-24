import DjVuDocument from 'djvujs-dist/library/src/DjVuDocument.js'
let doc: DjVuDocument
self.onmessage = async ({ data }) => {
  try {
    if (typeof data !== 'number') {
      doc = new DjVuDocument(data)
      if (!doc.isBundled()) throw Error('暂不支持分散在多个文件中的 DjVu。')
      self.postMessage({ count: doc.getPagesQuantity() })
    } else {
      const page = await doc.getPage(data + 1)
      if (page.getWidth() * page.getHeight() > 44000000) throw Error('扫描页过大。')
      const bitmap = await createImageBitmap(page.getImageData())
      let text = ''
      try {
        // DjVu uses control characters as line, region and column boundaries.
        text = page.getText().replace(/\p{Cc}+/gu, '\n').trim()
      } catch {
        /* missing text layer */
      }
      self.postMessage({ bitmap, text }, { transfer: [bitmap] })
    }
  } catch (e) {
    self.postMessage({
      error: e instanceof Error && /^[\u4e00-\u9fff]/.test(e.message) ? e.message : '无法读取 DjVu 页面。',
    })
  }
}
