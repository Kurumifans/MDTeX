import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {agentLink} from '../electron/agentLinks.cjs'

function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'mdtex-links-'))
  const file=path.join(root,'论文 draft.tex')
  fs.writeFileSync(file,'test')
  t.after(()=>{fs.unlinkSync(file);fs.rmdirSync(root)})
  return {file,parse:text=>agentLink(root,file,text)}
}
test('agent references resolve line, column and encoded filenames within project',async t=>{
  const {parse,file}=fixture(t)
  for(const target of ['论文%20draft.tex:38','论文 draft.tex:38:2','#L38',file+':38']){
    assert.deepEqual(await parse(target),{file,line:38})
  }
  assert.deepEqual(await parse('论文 draft.tex#L38-L49'),{file,line:38,endLine:49})
  await assert.rejects(parse('#L38-L10'))
  if(process.platform==='win32'){
    assert.deepEqual(await parse('/'+file.replaceAll('\\','/')+':38'),{file,line:38})
    assert.deepEqual(await parse(pathToFileURL(file).href+'#L38'),{file,line:38})
  }
})
test('agent links only accept web URLs and supported files inside the project',async t=>{
  const {parse}=fixture(t)
  assert.deepEqual(await parse('https://example.org/a%20b?q=1'),{url:'https://example.org/a%20b?q=1'})
  for(const value of ['javascript:alert(1)','data:text/html,test','file://server/foo.md','//server/share/file.md',
    'https://user:pw@example.org/','../external.tex','%2e%2e%2Ffile.md','%00bad.md','run.exe','bad%xx','Z:bad.md','bad.md:stream.md'])
    await assert.rejects(parse(value))
})

