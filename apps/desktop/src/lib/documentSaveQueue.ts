type SavedDocument = { path: string; content: string }
type SaveRequest = {
  draftName?: string
  path: string | null
  content: string
  format?: 'markdown' | 'tex'
  expectedContent: string
}
type SaveBridge = {
  saveDocument: (request: SaveRequest) => Promise<SavedDocument | null>
  saveDocumentAs: (request: SaveRequest) => Promise<SavedDocument | null>
}

// Keep successive Ctrl+S / Save As operations in document order. The next
// operation must use the path and disk version returned by the preceding one.
export function createDocumentSaveQueue() {
  const pending = new Map<string, { tail: Promise<void>; saved: SavedDocument | null }>()

  return function save(id: string, request: SaveRequest, saveAs: boolean, bridge: SaveBridge) {
    const entry = pending.get(id) ?? { tail: Promise.resolve(), saved: null }
    pending.set(id, entry)
    const result = entry.tail.then(async () => {
      const payload = {
        ...request,
        path: entry.saved?.path ?? request.path,
        expectedContent: entry.saved?.content ?? request.expectedContent,
      }
      // CodeMirror uses LF internally. Preserve a uniform disk convention
      // for Markdown while retaining exact bytes for the conflict check.
      if (payload.format === 'markdown' && payload.expectedContent.includes('\r') &&
          !/(^|[^\r])\n/.test(payload.expectedContent)) {
        const eol=payload.expectedContent.includes('\n')?'\r\n':'\r'
        if(eol==='\r'||!/\r(?!\n)/.test(payload.expectedContent))
          payload.content=payload.content.replace(/\r\n?|\n/g,eol)
      }
      const saved = await (saveAs ? bridge.saveDocumentAs(payload) : bridge.saveDocument(payload))
      if (saved) entry.saved = saved
      return saved
    })
    const completed = result.then(() => {}, () => {})
    entry.tail = completed
    void completed.then(() => {
      if (entry.tail === completed) pending.delete(id)
    })
    return result
  }
}
