import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import iconv from 'iconv-lite'
import {zipSync,strToU8} from 'fflate'
import {decodeText} from '../electron/textCodec.cjs'
import {saveDocumentAtomically} from '../electron/documentStorage.cjs'
import {isReaderFile} from '../electron/readerLaunch.cjs'
import {archive,blankWord,relative} from '../src/reader/archive.ts'

test('reader routing accepts only supported absolute filenames, case insensitive',()=>{
 for(const name of ['文档.TXT','a.docx','电子书.Epub','书.MOBI','novel.AzW3','a.AZW','b.PRC','a.Fb2.ZIP','s.fb2','s.fb2z','s.fbz','a.cbz','b.cbr','c.CB7','d.cbt','a.djvu','b.djv'])assert.ok(isReaderFile(path.resolve(name)))
 for(const name of ['a.md','a.txtd','a.zip','a.cbz.exe','other.myfb2.zip','a.tex','a.docx.exe','a.mobi.exe','b.azw3.tmp'])assert.ok(!isReaderFile(path.resolve(name)))
 assert.ok(!isReaderFile('relative.epub'))
})
test('text editing preserves Chinese, mixed newlines, byte order and BOM',()=>{
 for(const encoding of ['utf8','utf16le','utf16be','gb18030']){
   for(const bom of encoding==='utf8'?[true,false]:[encoding!=='gb18030']){
     const raw='中文。\r\nABC\n# 字符 *\r😃'
     const bytes=iconv.encode(raw,encoding,{addBOM:bom})
     const result=decodeText(bytes)
     assert.equal(result.text,'中文。\nABC\n# 字符 *\n😃')
     assert.deepEqual(result.encode(result.text),bytes)
     assert.deepEqual(result.encode(result.text+'好'),iconv.encode(raw+'好',encoding,{addBOM:bom}))
   }
 }
 assert.throws(()=>decodeText(Buffer.from([0,1,2])))
})
test('binary compare-before-write protects against stale DOCX updates', async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mdtex-word-'))
 t.after(()=>fs.rm(dir,{recursive:true,force:true}))
 const file=path.join(dir,'new.docx'), a=Buffer.from([80,75,255]),b=Buffer.from([80,75,254])
 await fs.writeFile(file,a)
 await saveDocumentAtomically(file,b,a)
 await assert.rejects(saveDocumentAtomically(file,a,a),/outside MDTeX/)
 assert.deepEqual(await fs.readFile(file),b)
 assert.deepEqual(await fs.readdir(dir),['new.docx'])
})
test('EPUB resources and Word drawings resolve inside the archive only',()=>{
 assert.equal(relative('OEBPS/正文/ch.xhtml','../img/a%20b.png#fig'),'OEBPS/img/a b.png')
 assert.equal(relative('word/document.xml','media/image.png'),'word/media/image.png')
 for(const url of ['https://example.org/xx','file:///c:/secret','//example.org','javascript:alert(1)'])assert.equal(relative('book/ch.xhtml',url),'')
 const data=archive(zipSync({'chapter.html':strToU8('中文')}))
 assert.equal(data.text('chapter.html'),'中文')
 assert.throws(()=>data.text('x'))
 assert.equal(data.image('absent.png'),'')
})

test('blank DOCX includes a main document relationship and an editable paragraph', () => {
  const file = blankWord()
  assert.match(file.text('[Content_Types].xml'), /PartName="\/word\/document.xml".*wordprocessingml.document.main\+xml/)
  assert.match(file.text('_rels/.rels'), /relationships\/officeDocument" Target="word\/document.xml"/)
  assert.match(file.text('word/document.xml'), /<w:body><w:p\/><w:sectPr>/)
})
test('new plain text starts empty and encodes Unicode without a BOM', () => {
  const blank = decodeText(Buffer.alloc(0))
  assert.equal(blank.text, '')
  assert.deepEqual(blank.encode('新文稿\nαβ'), Buffer.from('新文稿\r\nαβ'))
})
test('Explorer file icons have distinct small glyphs and multiple resolution entries', async () => {
  const small = new Set()
  for (const ext of ['md','txt','docx','epub','tex']) {
    const bytes = await fs.readFile(new URL('../public/formats/'+ext+'.ico',import.meta.url))
    assert.equal(bytes.readUInt16LE(2),1)
    const sizes = new Set()
    for(let n=0;n<bytes.readUInt16LE(4);n++){
      const offset = 6+n*16
      const width = bytes[offset] || 256
      const pos = bytes.readUInt32LE(offset+12)
      const len = bytes.readUInt32LE(offset+8)
      assert.ok(pos + len <= bytes.length)
      assert.equal(bytes.readUInt32BE(pos+16),width)
      assert.equal(bytes.readUInt32BE(pos+20),width)
      sizes.add(width)
      if (width===16) small.add(bytes.subarray(pos,pos+len).toString('base64'))
    }
    for(const size of [16,20,24,32,48,64,128,256]) assert(sizes.has(size))
  }
  assert.equal(small.size,5)
})
