'use strict'
const path = require('node:path')
function registry(definitions) {
  const types=new Map(),formats=new Map(),readerExtensions=[],bookExtensions=[],suffixes=[]
  const ids=new Set()
  for(const d of definitions){
    if(ids.has(d.id)||!Array.isArray(d.extensions)||!d.extensions.length||d.edit&&!['text','runs'].includes(d.edit))throw Error('Invalid capabilities for '+d.id)
    ids.add(d.id)
    if(!/^[a-z][a-z0-9]*$/.test(d.id)||!['reader','tex','markdown'].includes(d.engine))throw Error('Invalid document format')
    for(const suffix of d.extensions){
      if(!/^[a-z0-9]+(?:\.[a-z0-9]+)*$/.test(suffix)||types.has('.'+suffix))throw Error('Invalid or duplicate extension '+suffix)
      const ext='.'+suffix
      types.set(ext,d)
      formats.set(ext,d.engine)
      if(suffix.includes('.'))suffixes.push(ext)
      if(d.engine==='reader'){
        readerExtensions.push(ext)
        if(!d.edit)bookExtensions.push(ext)
      }
    }
  }
  suffixes.sort((a,b)=>b.length-a.length)
  function readerExtension(file) {
    const name=path.basename(file).toLowerCase()
    return suffixes.find(s=>name.endsWith(s))||path.extname(name)
  }
  const describe=file=>typeof file==='string'?types.get(readerExtension(file)):undefined
  const engine=file=>describe(file)?.engine
  return {types,formats,engine,readerExtension,readerExtensions,bookExtensions,describe}
}
module.exports={registry,...registry(require('./formats.json'))}
