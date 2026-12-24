import { hasUnsavedChanges } from './documentDirtyState.ts'

type SessionDraft = { source: string; lastSavedSource: string }

export type SessionRecoveryResult = {
  ok: boolean
  hasUnsavedDrafts: boolean
  error: string | null
}

export function persistSessionRecovery(
  session: { tabs: readonly SessionDraft[] },
  write: (serialized: string) => void,
): SessionRecoveryResult {
  const hasUnsavedDrafts = session.tabs.some(tab => hasUnsavedChanges(tab.source, tab.lastSavedSource))
  try {
    write(JSON.stringify(session))
    return { ok: true, hasUnsavedDrafts, error: null }
  } catch (error) {
    return { ok: false, hasUnsavedDrafts, error: (error instanceof Error ? error.message : String(error)) || 'Recovery storage write failed.' }
  }
}

export function preventUnrecoverableUnload(event: BeforeUnloadEvent, result: SessionRecoveryResult) {
  if (result.ok || !result.hasUnsavedDrafts) return false
  event.preventDefault()
  event.returnValue = ''
  return true
}
