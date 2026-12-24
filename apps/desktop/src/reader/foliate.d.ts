declare module 'foliate-js/mobi.js' {
  type Item = { label: string; href: string; subitems?: Item[] }
  export class MOBI {
    constructor(options: { unzlib: (data: Uint8Array) => Uint8Array })
    headers: { mobi: { version: number }; palmdoc: { encryption: number } }
    getCover(): Promise<Blob | undefined>
    loadResource(index: number): Promise<ArrayBuffer>
    open(file: Blob): Promise<{
      parser: DOMParser
      sections: { createDocument?: () => Promise<Document> }[]
      toc?: Item[]
      metadata: { title?: string; author?: string[] }
      splitTOCHref(href: string): [number, unknown]
      getTOCFragment(doc: Document, pos: unknown): Element | null
      destroy(): void
    }>
  }
}
