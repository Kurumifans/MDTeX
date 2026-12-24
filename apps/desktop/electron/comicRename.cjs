// Lossless page rename for small, flat, image-only comics. Never extract user-supplied paths.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {execFileSync}=require('node:child_process')
const {createHash}=require('node:crypto')
// Windows workspace sandbox can deny libuv's named pipes. Use a private file descriptor.
function run(cmd,args,cwd){
  const file=path.resolve('.mdtex-output-'+require('node:crypto').randomUUID())
  const fd=fs.openSync(file,'wx+')
  try {
    execFileSync(cmd,args,{cwd,windowsHide:true,timeout:30000,stdio:['ignore',fd,'ignore']})
    assert(fs.fstatSync(fd).size<=64*1024*1024)
    return fs.readFileSync(file)
  } finally { fs.closeSync(fd);fs.unlinkSync(file) }
}
const {command}=require('./platform.cjs')
const page=/^[a-zA-Z0-9_][a-zA-Z0-9_ -]{0,140}\.(png|jpe?g|webp|gif|avif|bmp)$/i
function pages(file){
  const names=run(command('bsdtar'),['-tf',file]).toString().trimEnd().split(/\r?\n/)
  assert(names.length<=500&&names.every(n=>page.test(n))&&new Set(names.map(n=>n.toLowerCase())).size===names.length,'Requires flat image-only archive with unique page names')
  return names
}
function read(file,name){return run(command('bsdtar'),['-xOf',file,'--',name])}
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
function rename(src,out,from,to){
  const file=path.resolve(src),dest=path.resolve(out)
  const fmt=new Map([['.cbz','zip'],['.cb7','7zip'],['.cbt','ustar'],['.cbr','rar']]).get(path.extname(file).toLowerCase())
  assert(fmt&&path.extname(file)===path.extname(dest)&&!fs.existsSync(dest)&&page.test(to)&&path.extname(from)===path.extname(to))
  const names=pages(file)
  assert(names.includes(from)&&!names.some(n=>n.toLowerCase()===to.toLowerCase()))
  const temp=fs.mkdtempSync(path.join(path.dirname(dest),'.mdtex-comic-'))
  const archive=path.join(temp,'new.'+(fmt==='rar'?'rar':fmt))
  try{
    const expected=new Map()
    let total=0
    for(const name of names){
      const bytes=read(file,name),target=name===from?to:name
      total+=bytes.length
      assert(bytes.length&&total<=536870912)
      expected.set(target,hash(bytes))
      if(fmt!=='rar')fs.writeFileSync(path.join(temp,target),bytes,{flag:'wx'})
    }
    if(fmt==='rar'){
      fs.copyFileSync(file,archive)
      run(command('rar'),['rn','-cfg-','-p-','-y',archive,from,to],temp)
    }else run(command('bsdtar'),['--format='+fmt,'-cf',archive,'--',...expected.keys()],temp)
    const entries=pages(archive)
    assert.equal(entries.length,names.length)
    for(const name of entries)assert.equal(hash(read(archive,name)),expected.get(name))
    fs.copyFileSync(archive,dest,fs.constants.COPYFILE_EXCL)
    return {pages:entries.length,verifiedBytes:total}
   }finally{
    assert.equal(path.dirname(path.resolve(temp)),path.dirname(dest))
    assert(path.basename(temp).startsWith('.mdtex-comic-')&&!fs.lstatSync(temp).isSymbolicLink())
    fs.rmSync(temp,{recursive:true,force:true})
  }
}
if(require.main===module)console.log(JSON.stringify(rename(...process.argv.slice(2))))
module.exports={rename}
