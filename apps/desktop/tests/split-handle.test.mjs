import test from 'node:test'
import assert from 'node:assert/strict'
import { attachSplit } from '../src/lib/splitHandle.ts'
import { createCachedMathRenderer } from '../src/lib/mathRenderCache.ts'

test('a background cache trim releases old entries without changing the output', () => {
  const calls = []
  const render = createCachedMathRenderer(tex => { calls.push(tex); return tex })
  render('a')
  render('b')
  render('a')
  render.trim(10)
  assert.equal(render('a'), 'a')
  assert.equal(render('b'), 'b')
  assert.deepEqual(calls, ['a', 'b', 'b'])
})

test('splitter respects host offset, magnetic center, limits, cancellation and removal', t => {
  const old = ['document','window','requestAnimationFrame','cancelAnimationFrame'].map(k=>[k,globalThis[k]])
  t.after(() => { for(const [k,v] of old) { if(v===undefined)delete globalThis[k];else globalThis[k]=v } })
  globalThis.window = new EventTarget()
  let frame
  globalThis.requestAnimationFrame = cb => { frame=cb; return 1 }
  globalThis.cancelAnimationFrame = () => { frame=undefined }
  const classList = { add() {}, remove() {} }
  const grip = {
    classList,
    setAttribute(key,value) { this[key] = value },
    setPointerCapture(id) { this.capture = id },
    hasPointerCapture(id) { return this.capture === id },
    releasePointerCapture() { delete this.capture },
    remove() { this.removed = true },
  }
  globalThis.document = { createElement: () => grip, body: { classList } }
  const host = {
    style: { setProperty(k,v) { this[k] = v }, removeProperty(k) { delete this[k] } },
    classList: { add() {}, remove() {} },
    append() {},
    getBoundingClientRect: () => ({ left: 80, width: 1000 }),
  }
  const detach = attachSplit(host)
  const point = clientX => ({ pointerId: 1, isPrimary: true, button: 0, preventDefault() {}, clientX })
  const move = (x,expected) => {
    grip.onpointermove(point(x))
    const render = frame
    frame = undefined
    render()
    assert.equal(host.style['--source-width'], expected)
  }
  assert.equal(grip.ondblclick, undefined)
  grip.onpointerdown(point(582))
  move(732, '65%')
  move(590, '50%')
  move(593, '50%')
  move(602, '52%')
  move(30, '20%')
  move(1300, '80%')
  grip.onpointercancel(point(1300))
  assert.equal(host.style['--source-width'], '50%')
  assert.equal(grip.capture, undefined)
  grip.onpointerdown(point(582))
  grip.onpointermove(point(692))
  grip.onpointerup(point(712))
  assert.equal(frame, undefined)
  assert.equal(host.style['--source-width'], '63%')
  grip.onpointerdown(point(712))
  move(582, '50%')
  window.dispatchEvent(new Event('blur'))
  assert.equal(host.style['--source-width'], '63%')
  grip.onkeydown({key:'Home', stopPropagation(){}, preventDefault(){}})
  assert.equal(host.style['--source-width'], '50%')
  detach()
  assert.equal(grip.removed, true)
  assert.equal(host.style['--source-width'], undefined)
})
