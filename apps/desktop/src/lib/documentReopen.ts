import { hasUnsavedChanges } from './documentDirtyState.ts'

export function documentPathKey(path: string) {
  const normalized = path.replace(/\\/g, '/').replace(/\/+/g, '/')
  return /^[A-Za-z]:\//.test(normalized) || /^[\\/]{2}/.test(path) ? normalized.toLowerCase() : normalized
}

type OpenTab = { id: string; documentPath: string | null; source: string; lastSavedSource: string }

export function chooseDocumentReopen<T extends OpenTab>(tabs: readonly T[], document: { path: string; content: string }) {
  const matches = tabs.filter(tab => tab.documentPath && documentPathKey(tab.documentPath) === documentPathKey(document.path))
  // Prefer an already opened disk version over an older draft of the same
  // file, so repeated opens do not create duplicate version tabs.
  const clean = matches.filter(tab => !hasUnsavedChanges(tab.source, tab.lastSavedSource))
  const existing = clean.find(tab => tab.lastSavedSource === document.content) ?? clean.at(-1)
  if (existing) return { kind: existing.lastSavedSource === document.content ? 'reuse' as const : 'refresh' as const, tab: existing }
  return { kind: 'new' as const, tab: null, preservesDraft: matches.length > 0 }
}
