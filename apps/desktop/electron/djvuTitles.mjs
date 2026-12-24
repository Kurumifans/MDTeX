// Narrow CLI for Codex: edit only the DIRM title of a page, never its raster or OCR.
import fs from 'node:fs'
import assert from 'node:assert/strict'
import Stream from 'djvujs-dist/library/src/ByteStream.js'
import Directory from 'djvujs-dist/library/src/chunks/DirmChunk.js'
import Writer from 'djvujs-dist/library/src/DjVuWriter.js'

function inspect(b){
  assert(b.length<=256*1024*1024 && b.toString('ascii',0,8)==='AT&TFORM' && b.toString('ascii',12,20)==='DJVMDIRM')
  assert.equal(b.readUInt32BE(8)+12,b.length)
  assert.equal(b[24],129,'Only bundled DjVu directory v1 is supported')
  const n=b.readUInt32BE(20)
  const d=new Directory(new Stream(b.buffer,b.byteOffset+16,8+n))
  let cursor=24+n+(n&1)
  const parts=Array.from(d.offsets,(pos,i)=>{
    assert.equal(pos,cursor,'Non-contiguous or additional chunks, use DjVuLibre')
    const end=pos+d.sizes[i]
    assert(end<=b.length && b.toString('ascii',pos,pos+4)==='FORM')
    assert.equal(b.readUInt32BE(pos+4)+8,d.sizes[i])
    cursor=end+(end&1)
    return b.subarray(pos,end)
  })
  assert.equal(cursor,b.length+(b.length&1))
  return {d,parts}
}
const [source,output,page,title]=process.argv.slice(2)
assert(source && output && /^[1-9]\d*$/.test(page) && title && !/[\x00-\x1f]/.test(title) && title.length<=250,'Input, new output, page (1-based), title required')
const {d,parts}=inspect(fs.readFileSync(source))
const index=d.ids.indexOf(d.pagesIds[Number(page)-1])
assert(index>=0 && d.isPageIndex(index))
d.flags[index]|=64
d.titles[index]=title
const writer=new Writer()
writer.startDJVM()
writer.writeDirmChunk(d)
for(const part of parts)writer.writeFormChunkBuffer(part.buffer.slice(part.byteOffset,part.byteOffset+part.length))
const data=Buffer.from(writer.getBuffer())
const check=inspect(data)
for(const k of ['ids','flags','sizes','names','titles'])assert.deepEqual(check.d[k],d[k])
check.parts.forEach((part,i)=>assert(part.equals(parts[i])))
fs.writeFileSync(output,data,{flag:'wx'})
console.log(JSON.stringify({page,title,verifiedParts:parts.length}))


