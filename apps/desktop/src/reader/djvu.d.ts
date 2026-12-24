declare module 'djvujs-dist/library/src/DjVuDocument.js' {
  export default class DjVuDocument {
    constructor(bytes: ArrayBuffer)
    isBundled(): boolean
    getPagesQuantity(): number
    getPage(
      n: number,
    ): Promise<{ getWidth(): number; getHeight(): number; getImageData(): ImageData; getText(): string }>
  }
}
