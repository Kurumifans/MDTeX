import { parseDocumentSource, type ParsedDocumentSource } from './documentMetadata.ts'
import { type DocumentFormat } from './documentFormat.ts'
import { parseTexDocumentSource } from './texDocumentAdapter.ts'
import { markdownSourceAnchors } from './markdownSourceAnchors.ts'

export function parseSourceByFormat(
  source: string,
  format: DocumentFormat,
): ParsedDocumentSource {
  if (format === 'tex') return parseTexDocumentSource(source)
  const document = parseDocumentSource(source)
  document.previewAnchors = markdownSourceAnchors(document.body, document.bodyLineOffset)
  return document
}
