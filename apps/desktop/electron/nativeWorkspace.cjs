const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { readPaper } = require('./nativeFiles.cjs')
const { saveDocumentAtomically } = require('./documentStorage.cjs')

// Paths are capabilities granted by a main-process Open, never by the renderer.
class NativeWorkspace {
  #tail = Promise.resolve()
  #current = null
  constructor(write = saveDocumentAtomically) {
    this.write = write
  }
  async open(filename, observe) {
    const real = await fs.realpath(filename)
    const paper = await readPaper(real, observe)
    const token = randomUUID()
    this.#current = { root: path.dirname(real), token, baseline: { ...paper.files } }
    return { ...paper, token }
  }
  // Only replace the baseline after the active renderer accepted this exact snapshot.
  async stage(token,file,confirmed) {
    const active=this.#current
    if(!active||active.token!==token)return null
    const versions=new Map()
    const paper=await readPaper(file,(f,st)=>versions.set(f,st))
    const old=active.baseline
    const patch=Object.create(null)
    if(Object.keys(old).length!==Object.keys(paper.files).length)return null
    const resources=s=>s.match(/\\(?:includegraphics|graphicspath|bibliography|addbibresource|bibliographystyle|input|include)\b[^\r\n]*/g)?.join('\n')
    for(const [key,text] of Object.entries(paper.files)){
      if(!Object.hasOwn(old,key)||resources(text)!==resources(old[key]))return null
      if(text!==old[key]){
        const target=path.resolve(active.root,key)
        if(!confirmed(target,await fs.stat(target,{bigint:true})))return false
        patch[key]=text
      }
    }
    for(const [file,st] of versions){
      const after=await fs.stat(file)
      if(st.size!==after.size||st.mtimeMs!==after.mtimeMs||st.ino!==after.ino)throw Error('文件仍在写入')
    }
    return {patch,commit(){if(active.baseline===old)active.baseline=paper.files}}
  }
  save(token, files) {
    const operation = this.#tail.then(async () => {
      const active = this.#current
      if (!active || active.token !== token) throw Error('文档已切换')
      const { root, baseline } = active
      const targets = []
      for (const [key, raw] of Object.entries(files)) {
        if (
          !Object.hasOwn(baseline, key) ||
          typeof raw !== 'string' ||
          !raw.isWellFormed() ||
          raw.includes('\0')
        )
          throw Error('未知文件或无效内容')
        if (raw === baseline[key]) continue
        const file = path.join(root, key)
        if (
          (await fs.realpath(file)) !== file ||
          !(await fs.readFile(file)).equals(Buffer.from(baseline[key]))
        )
          throw Error(key + ' 已被外部修改或移动，请导出副本')
        targets.push({ file, key, raw })
      }
      const saved = []
      for (const { file, key, raw } of targets) {
        try {
          if (this.#current !== active || (await fs.realpath(file)) !== file) throw Error('目标已变更')
          await this.write(file, raw, baseline[key])
          baseline[key] = raw
          saved.push(key)
        } catch (error) {
          throw Error(
            '保存失败 ' + key + '。已写入 ' + (saved.join(', ') || '无') + '。' + error.message,
          )
        }
      }
      return saved
    })
    this.#tail = operation.catch(() => {})
    return operation
  }
}
module.exports = { NativeWorkspace }
