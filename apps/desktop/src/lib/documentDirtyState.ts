// CodeMirror normalizes line endings in its live document. Treat that internal
// normalization as unchanged text, while keeping the original saved string for
// exact disk-conflict checks and session recovery.
export function hasUnsavedChanges(source: string, lastSavedSource: string) {
  return source !== lastSavedSource &&
    source.replace(/\r\n?/g, '\n') !== lastSavedSource.replace(/\r\n?/g, '\n')
}
