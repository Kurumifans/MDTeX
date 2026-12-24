import { test } from 'node:test'
import assert from 'node:assert/strict'
import { presets, fromVscode, dark, contrast, safePalette } from '../src/lib/palette.ts'

test('bundled palettes keep readable document and chrome colors', () => {
  assert.ok(Object.keys(presets).length >= 10)
  for (const original of Object.values(presets)) {
    const p = safePalette(original)
    assert.ok(contrast(p.bg, p.fg) >= 3, p.name)
    assert.ok(contrast(p.chrome, p.fg) >= 3, p.name)
  }
})
test('editor colors and TextMate scopes map independently, without accepting CSS as color', () => {
  const p = fromVscode(
    {
      colors: {
        'editor.background': '#123',
        'editor.foreground': '#eee',
        'editorCursor.foreground': 'red;display:none',
        'editor.selectionBackground': '#65432180',
      },
      tokenColors: [
        { scope: 'keyword, constant.numeric', settings: { foreground: '#FE0' } },
        { scope: ['keyword'], settings: { foreground: '#AA66FF' } },
      ],
    },
    'Fog.jsonc',
  )
  assert.equal(p.bg, '#112233')
  assert.equal(p.name, 'Fog')
  assert.equal(p.selection, '#65432180')
  assert.equal(p.cursor, undefined)
  assert.equal(p.keyword, '#AA66FF')
  assert.equal(p.num, '#FFEE00')
  assert.ok(dark(p))
})
test('unrelated settings and near invisible text are rejected', () => {
  assert.throws(() => fromVscode({}, 'test.json'))
  assert.throws(() =>
    fromVscode({ colors: { 'editor.background': '#fff', 'editor.foreground': '#fff' } }, 'test.json'),
  )
  assert.throws(() => safePalette({ ...presets.snow, fg: 'url(bad)' }))
})
