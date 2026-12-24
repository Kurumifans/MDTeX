import assert from 'node:assert/strict'
import test from 'node:test'
import {
  requestTextInput,
  getTextInputRequest,
  subscribeTextInput,
  completeTextInput,
} from '../src/lib/textInputDialog.ts'

test('text input queue preserves concurrent requests and cancellation', async () => {
  const firstPromise = requestTextInput('First', 'one')
  const first = getTextInputRequest()
  const secondPromise = requestTextInput('Second', 'two')
  assert.equal(getTextInputRequest(), first)
  completeTextInput(first.id, 'edited')
  assert.equal(await firstPromise, 'edited')
  const second = getTextInputRequest()
  assert.equal(second.message, 'Second')
  assert.equal(second.defaultValue, 'two')
  completeTextInput(first.id, 'late duplicate submission')
  assert.equal(getTextInputRequest(), second)
  completeTextInput(second.id, null)
  assert.equal(await secondPromise, null)
  assert.equal(getTextInputRequest(), null)
})

test('an empty accepted value differs from cancellation and subscribers can detach', async () => {
  let notifications = 0
  const unsubscribe = subscribeTextInput(() => { notifications++ })
  const promise = requestTextInput('Clear this field', 'old')
  assert.equal(notifications, 1)
  unsubscribe()
  completeTextInput(getTextInputRequest().id, '')
  assert.equal(await promise, '')
  assert.equal(notifications, 1)
  assert.equal(getTextInputRequest(), null)
})
