import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { persistSessionRecovery, preventUnrecoverableUnload } from '../src/lib/sessionRecovery.ts'
import { hasUnsavedChanges } from '../src/lib/documentDirtyState.ts'

const { installSessionCloseGuard } = createRequire(import.meta.url)('../electron/sessionCloseGuard.cjs')
const dirtySession = () => ({ tabs: [{ source: 'latest draft', lastSavedSource: 'saved text' }] })

test('quota failure remains explicit and prevents leaving with unsaved drafts', () => {
  const result = persistSessionRecovery(dirtySession(), () => { throw new Error('QuotaExceededError') })
  assert.equal(result.ok, false)
  assert.equal(result.error, 'QuotaExceededError')
  let prevented = false
  const event = { preventDefault: () => { prevented = true }, returnValue: undefined }
  assert.equal(preventUnrecoverableUnload(event, result), true)
  assert.equal(prevented, true)
  assert.equal(event.returnValue, '')
})

test('serialization failure is handled before storage receives a partial snapshot', () => {
  const session = dirtySession()
  session.circular = session
  let writes = 0
  const result = persistSessionRecovery(session, () => { writes++ })
  assert.equal(result.ok, false)
  assert.equal(result.hasUnsavedDrafts, true)
  assert.match(result.error, /circular/i)
  assert.equal(writes, 0)
})

test('successful retry clears failure; a fully saved session can close even if recovery storage fails', () => {
  let serialized = ''
  const result = persistSessionRecovery(dirtySession(), value => { serialized = value })
  assert.equal(result.ok, true)
  assert.equal(result.error, null)
  assert.equal(JSON.parse(serialized).tabs[0].source, 'latest draft')
  const event = { preventDefault: () => { throw new Error('must not prevent') } }
  assert.equal(preventUnrecoverableUnload(event, result), false)
  const saved = persistSessionRecovery({ tabs: [{ source: 'saved', lastSavedSource: 'saved' }] }, () => { throw new Error('quota') })
  assert.equal(preventUnrecoverableUnload(event, saved), false)
})

test('Electron close guard defaults to keeping edits and permits leaving only by explicit choice', () => {
  for (const choice of [0, 1, -1]) {
    let callback
    let prevented = false
    const window = { webContents: { on: (eventName, listener) => {
      assert.equal(eventName, 'will-prevent-unload')
      callback = listener
    } } }
    installSessionCloseGuard(window, { showMessageBoxSync: (parent, options) => {
      assert.equal(parent, window)
      assert.equal(options.defaultId, 0)
      assert.equal(options.cancelId, 0)
      assert.match(options.detail, /save your documents/)
      return choice
    } })
    callback({ preventDefault: () => { prevented = true } })
    assert.equal(prevented, choice === 1)
  }
})

test('line-ending normalization alone is clean, but whitespace, content and newline count remain significant', () => {
  assert.equal(hasUnsavedChanges('first\nsecond\n', 'first\r\nsecond\r\n'), false)
  assert.equal(hasUnsavedChanges('first\rsecond\r\n', 'first\nsecond\n'), false)
  assert.equal(hasUnsavedChanges('first\nsecond', 'first\r\nsecond\r\n'), true)
  assert.equal(hasUnsavedChanges('first\nsecond \n', 'first\r\nsecond\r\n'), true)
  assert.equal(hasUnsavedChanges('first\nchanged\n', 'first\r\nsecond\r\n'), true)
})

test('recovery preserves original CRLF saved text and does not block closing a normalized untouched document', () => {
  const session = { tabs: [{ source: 'paper\n', lastSavedSource: 'paper\r\n' }] }
  let serialized
  const saved = persistSessionRecovery(session, value => { serialized = value })
  assert.equal(saved.hasUnsavedDrafts, false)
  assert.equal(JSON.parse(serialized).tabs[0].lastSavedSource, 'paper\r\n')
  const failed = persistSessionRecovery(session, () => { throw new Error('quota') })
  assert.equal(failed.hasUnsavedDrafts, false)
  assert.equal(preventUnrecoverableUnload({ preventDefault() { throw new Error('must not prevent') } }, failed), false)
})
