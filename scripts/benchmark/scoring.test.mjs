import test from 'node:test'
import assert from 'node:assert/strict'
import { score } from './inventory.mjs'
const unit = (id, dimension, status = 'correct') => ({ id, dimension, status })
test('unverified inventory never passes, including empty inventory', () => {
  assert.equal(score({ inventoryComplete: false, units: [unit('1', 'text')] }).verdict, 'unverified')
  assert.notEqual(score({ inventoryComplete: true, units: [] }).verdict, 'sufficient')
})
test('missing text fails even if composite exceeds threshold', () => {
  const units = Array.from({ length: 100 }, (_, i) => unit(String(i), 'text', i ? 'correct' : 'missing'))
  const result = score({ inventoryComplete: true, units })
  assert.equal(result.composite, 99)
  assert.equal(result.verdict, 'insufficient')
})
test('nonapplicable dimensions excluded and layout simplification counts', () => {
  const result = score({ inventoryComplete: true, units: [unit('1', 'text', 'layout-only')] })
  assert.equal(result.composite, 100)
  assert.equal(result.verdict, 'sufficient')
  assert.equal(result.dimensions.math.score, null)
})
