import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { EditorSelection, EditorState } from '@codemirror/state'

const source = readFileSync(new URL('../src/components/CodeEditor.tsx', import.meta.url), 'utf8')
const sourceFile = ts.createSourceFile('CodeEditor.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
function productionFunction(name, dependencies) {
  const declaration = sourceFile.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name)
  assert.ok(declaration, name)
  const code = ts.transpileModule(declaration.getText(sourceFile), { compilerOptions: { target: ts.ScriptTarget.ES2023 } }).outputText
  return new Function(...Object.keys(dependencies), `${code}; return ${name}`)(...Object.values(dependencies))
}

test('editor input accepts empty text, but cancellation, errors and stale documents never replace source', async () => {
  for (const outcome of ['empty', 'cancel', 'error', 'changed', 'closed']) {
    const replacements = []
    const errors = []
    const view = { dom: { isConnected: true }, state: { doc: {} } }
    let resolve, reject
    const pending = new Promise((yes, no) => { resolve = yes; reject = no })
    const requestEditorTextInput = productionFunction('requestEditorTextInput', {
      requestTextInput: () => pending,
      console: { error: (...args) => errors.push(args) },
    })
    const promptToReplaceRange = productionFunction('promptToReplaceRange', {
      findEditorViewFromDom: () => view,
      requestEditorTextInput,
      replaceWidgetSourceRange: (...args) => replacements.push(args),
    })
    const result = promptToReplaceRange({}, { from: 1, to: 4 }, 'old', 'Edit')
    if (outcome === 'changed') view.state.doc = {}
    if (outcome === 'closed') view.dom.isConnected = false
    if (outcome === 'error') reject(new Error('dialog unavailable'))
    else resolve(outcome === 'cancel' ? null : '')
    await result
    assert.equal(replacements.length, outcome === 'empty' ? 1 : 0, outcome)
    if (outcome === 'empty') assert.equal(replacements[0][2], '')
    assert.equal(errors.length, outcome === 'error' ? 1 : 0)
  }
})

test('clearing figure width and alignment removes their source attributes', () => {
  const build = productionFunction('buildFigureMarkdown', {})
  const figure = { caption: 'Example', src: 'image.png', label: 'fig:test', width: '50%', align: 'right' }
  assert.equal(build(figure, { width: null, align: null }), '![Example](image.png){#fig:test}')
  assert.equal(build(figure, { width: '75%' }), '![Example](image.png){#fig:test width=75% align=right}')
})

test('editing widget properties preserves the existing caret without forcing source focus', () => {
  const replace = productionFunction('replaceWidgetSourceRange', {})
  const figure = '![Caption](image.png){#fig:test width=50%}'
  const doc = figure + '\n\nFollowing text.'
  const view = {
    state: EditorState.create({doc,selection:{anchor:doc.length}}),
    focus(){throw new Error('Property controls must not focus the source editor')},
    dispatch(spec){this.state=this.state.update(spec).state},
  }
  replace(view,{from:0,to:figure.length},'![Caption](image.png){#fig:test}')
  assert.equal(view.state.selection.main.head,view.state.doc.length)
  assert.ok(view.state.selection.main.empty)
  assert.equal(view.state.doc.toString(),'![Caption](image.png){#fig:test}\n\nFollowing text.')
})

test('keyboard selections reveal Markdown blocks, including the final newline boundary', () => {
  const intersectsBlockSelection = productionFunction('intersectsBlockSelection', {})
  const buildBlockActivationKey = productionFunction('buildBlockActivationKey', {})
  const append = productionFunction('appendBlockCandidateDecorations', {
    intersectsBlockSelection, buildBlockActivationKey,
    createMarkdownBlockRenderer: () => ({signature:'paragraph',render(){}}),
    SemanticWidget: class {}, Decoration:{replace:options=>options},
  })
  const paragraph = {kind:'markdownBlock',from:12,to:25,editRange:{from:12,to:12}}
  for (const position of [12,20,25]) {
    const decorations = []
    append(decorations,paragraph,EditorSelection.single(position),{},null,null)
    assert.equal(decorations.length,0,`cursor at ${position} must remain editable`)
  }
  const outside = []
  append(outside,paragraph,EditorSelection.single(0),{},null,null)
  assert.equal(outside.length,1,'inactive paragraph remains rendered')
})

test('moving the keyboard into or out of block widgets changes the semantic selection key', () => {
  const getKey = productionFunction('getSelectionSemanticKey', {
    intersectsBlockSelection:productionFunction('intersectsBlockSelection',{}),
    intersectsSelection:productionFunction('intersectsSelection',{}),
    buildBlockActivationKey:productionFunction('buildBlockActivationKey',{}),
  })
  const snapshot = {blockCandidates:[{kind:'heading',from:0,to:10},{kind:'markdownBlock',from:12,to:25}],citationCandidates:[],referenceCandidates:[],inlineMathCandidates:[]}
  assert.equal(getKey(EditorSelection.single(0),snapshot),'b:heading:0:10')
  assert.equal(getKey(EditorSelection.single(11),snapshot),'')
  assert.equal(getKey(EditorSelection.single(25),snapshot),'b:markdownBlock:12:25')
})
