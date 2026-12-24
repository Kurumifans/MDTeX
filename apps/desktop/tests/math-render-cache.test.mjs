import assert from 'node:assert/strict'
import test from 'node:test'
import katex from 'katex'
import { createCachedMathRenderer } from '../src/lib/mathRenderCache.ts'

test('unchanged formulas reuse output; macros and display options invalidate it', () => {
 let calls=0
 const render=createCachedMathRenderer((tex, options)=>{calls++; return katex.renderToString(tex,options)})
 const inline={macros:{'\\a':'x'}}
 assert.equal(render('\\a',inline),render('\\a',{macros:{'\\a':'x'}}))
 assert.equal(calls,1)
 const changed=render('\\a',{macros:{'\\a':'y'}})
 assert.notEqual(changed,render('\\a',inline))
 render('\\a',{...inline,displayMode:true})
 assert.equal(calls,3)
})

test('global macro definitions retain their side effects across documents', () => {
 const render=createCachedMathRenderer(katex.renderToString)
 const first={macros:{}}
 const second={macros:{}}
 render('\\gdef\\answer{42}',first)
 render('\\gdef\\answer{42}',second)
 assert.ok(first.macros['\\answer'])
 assert.ok(second.macros['\\answer'])
 assert.equal(render('\\answer',second),katex.renderToString('\\answer',second))
})

test('cache eviction bounds retained output and never changes rendered results', () => {
 let calls=0
 const render=createCachedMathRenderer(tex=>{calls++; return tex.repeat(10)},60)
 render('a'); render('bbbb'); render('a')
 assert.equal(calls,3)
 assert.equal(render('x'.repeat(100)), 'x'.repeat(1000))
})

