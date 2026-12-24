export type DocumentFormat = 'markdown' | 'tex'

export function detectDocumentFormat(documentPath: string | null | undefined): DocumentFormat {
  if (!documentPath) {
    return 'markdown'
  }

  return /\.tex$/i.test(documentPath) ? 'tex' : 'markdown'
}

export function getDefaultUntitledName(format: DocumentFormat) {
  return format === 'tex' ? 'untitled.tex' : 'untitled.md'
}
