import test from 'node:test'
import assert from 'node:assert/strict'
import { buildTexFigure } from '../src/lib/texCommands.ts'

test('image insertion normalizes Windows paths and protects plain caption text', () => {
  const source = buildTexFigure('C:\\papers\\my figure_1.png', '50% efficiency & x_1 {test} $5')
  assert.ok(source.includes('\\includegraphics{C:/papers/my figure_1.png}'))
  assert.ok(source.includes('\\caption{50\\% efficiency \\& x\\_1 \\{test\\} \\$5}'))
  assert.throws(() => buildTexFigure('./bad%name.png', 'caption'), /cannot be inserted safely/)
})
