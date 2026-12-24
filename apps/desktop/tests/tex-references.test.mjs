import test from 'node:test'
import assert from 'node:assert/strict'
import { referenceModel, metadata } from '../src/tex/semantics/references.ts'
import { paperModel, joinPaper } from '../src/tex/semantics/paper.ts'
import { referenceData, database } from '../electron/referenceData.cjs'
const model = (source, refs = {}) =>
  referenceModel([{ file: 'a', id: 'root', items: [] }], { a: source }, refs)
const records = {
  z: { author: 'Zhang, Wei and Doe, John', year: '2021' },
  a: { author: 'Adams, Zoe', year: '2020' },
  b: { author: 'Baker, Robert', year: '2024', kind: 'book' },
}
const catalog = (props = {}) => ({
  [metadata]: JSON.stringify({ records, labels: {}, previous: [], order: [], ...props }),
})
test('balanced BibTeX fields, quoted strings, embedded delimiters, numeric year', () => {
  const out = Object.create(null)
  database('@article{a, title={A {Nested} title},author="Zhang, Wei",year=2025}@book{b,title="B"}', out)
  assert.equal(out.a.title, 'A {Nested} title')
  assert.equal(out.a.year, '2025')
  assert.equal(out.b.title, 'B')
})
test('APS reuses compiled labels then reflows changed citation order', () => {
  const refs = catalog({
    previous: ['z', 'b', 'a'],
    order: ['z', 'b', 'a'],
    labels: { z: '1', b: '2', a: '3' },
  })
  const text = '\\documentclass{revtex4-2}\\begin{document}\\cite{z,b,a}'
  const m = model(text, refs)
  assert.equal(m.citation('cite', 'a,z,b').text, '[1–3]')
  assert.equal(m.citation('cite', 'z,b').text, '[1, 2]')
  assert.equal(model(text + ' prose', refs), m)
  assert.equal(model(text.replace('z,b,a', 'a,b,z'), refs).citation('cite', 'z').text, '[3]')
})
test('natbib author, year, textual and parenthetical notes', () => {
  const m = model('\\usepackage[authoryear,round]{natbib}\\begin{document}\\cite{z,a}', catalog())
  assert.equal(m.citation('citet', 'z').text, 'Zhang and Doe (2021)')
  assert.equal(m.citation('citep', 'a', 'see', 'p.~12').text, '(see Adams, 2020, p. 12)')
  assert.equal(m.citation('citeauthor', 'a').text, 'Adams')
  assert.equal(m.citation('citeyear', 'a').text, '2020')
})
test('biblatex numeric-comp, multiple citations, filtered print and nocite', () => {
  const m = model(
    '\\usepackage[style=numeric-comp,sorting=none]{biblatex}\\begin{document}\\parencites{z}[p. 1]{a}{b}\\nocite{*}',
    catalog(),
  )
  assert.equal(m.citation('cite', 'z,a,b').text, '[1–3]')
  assert.equal(m.citation('textcite', 'b').text, 'Baker [3]')
  assert.equal(m.citation('parencite', 'a').text, '[2]')
  assert.equal(m.entries('type=book').length, 1)
  assert.equal(m.citation('nocite', '*').text, '')
})
test('includes contribute in reading order, not resource map order', () => {
  const m = referenceModel(
    [
      { id: 'r', file: 'r', items: [] },
      { parent: 'r', from: 8, to: 17, file: 'f', id: 'c', items: [] },
    ],
    { f: '\\cite{b}', r: '\\cite{a}\\input{f}\\cite{z}' },
    { z: 'Z', b: 'B', a: 'A' },
  )
  assert.equal(m.citation('cite', 'b').text, '[2]')
})
test('spaced and multiline inline bibitem, links and custom label', () => {
  const m = model(
    '\\begin{thebibliography}{1}\\bibitem [ABC] {a}\\href{https://doi.org/10.1234/ab}{Letters}\\end{thebibliography}',
  )
  assert.equal(m.citation('cite', 'a').text, '[ABC]')
  assert.equal(m.info.get('a').doi, '10.1234/ab')
  assert.match(m.entries()[0].text, /Letters/)
})
test('missing keys stay visible and inherited properties are never references', () => {
  const m = model('\\cite{notFound,constructor}', {})
  assert.equal(m.citation('cite', 'notFound,constructor').text, '[?notFound, ?constructor]')
})
test('all databases and BBL use the bounded reader', async () => {
  const requested = []
  await referenceData(
    'main.tex',
    '\\bibliography{a,b}\\addbibresource[location=local]{c.bib}',
    async (name) => {
      requested.push(name)
    },
  )
  assert.deepEqual(requested, ['a.bib', 'b.bib', 'c.bib', 'main.bbl'])
})
test('long split bibliography retains navigable keys in virtualized blocks', () => {
  const a = '\\cite{a,b,c,d,e,f,g}\\bibliography{x}'
  const list = paperModel(
    [{ id: 'r', file: 'a', items: [] }],
    { a },
    {},
    Object.fromEntries([...'abcdefg'].map((k) => [k, k + ' title'])),
  )
  const j = joinPaper(list, { a })
  assert.equal(j.items.filter((it) => it.box?.tag === 'entry').length, 7)
  assert.equal(j.items.find((it) => it.box?.tag === 'citation').box.text, '[1, 2, 3, 4, 5, 6, 7]')
})
