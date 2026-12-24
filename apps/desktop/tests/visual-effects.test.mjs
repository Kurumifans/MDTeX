import assert from 'node:assert/strict'
import test from 'node:test'
import { readEffectsMode, resolveMotionPolicy, EFFECTS_STORAGE_KEY } from '../src/lib/visualEffects.ts'
test('performance never enables decorative motion', () => {
  assert.equal(resolveMotionPolicy('performance', false).animate, false)
  assert.equal(resolveMotionPolicy('performance', true).duration, 0)
})
test('system reduced motion overrides quality without changing the saved preference', () => {
  assert.equal(resolveMotionPolicy('quality', false).animate, true)
  assert.equal(resolveMotionPolicy('quality', true).animate, false)
})
test('effects preference defaults safely, persists quality, and tolerates unavailable storage', () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  try {
    for (const [saved, expected] of [[null, 'performance'], ['unknown', 'performance'], ['performance', 'performance'], ['quality', 'quality']]) {
      Object.defineProperty(globalThis, 'localStorage', { configurable:true, value: {getItem(key) { assert.equal(key, EFFECTS_STORAGE_KEY); return saved }} })
      assert.equal(readEffectsMode(), expected)
    }
    Object.defineProperty(globalThis, 'localStorage', { configurable:true, get() { throw Error('Unavailable') } })
    assert.equal(readEffectsMode(), 'performance')
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor)
    else delete globalThis.localStorage
  }
})
