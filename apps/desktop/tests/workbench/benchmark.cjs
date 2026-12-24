// Usage: node benchmark.cjs old-root new-root output [pairs=20] [switches=12]
const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process')
const [base,candidate,out,pairs='20',rounds='12']=process.argv.slice(2)
if(!base||!candidate||!out||+pairs<1||+rounds<3)throw Error('Specify old-root new-root output [pairs] [switches]')
fs.mkdirSync(out,{recursive:true})
const order=['old','new'], data={old:[],new:[]}
const stats=n=>{
 const a=[...n].sort((a,b)=>a-b)
 const k=a.length>>1
 const mid=a.length%2?a[k]:(a[k-1]+a[k])/2
 return {n:a.length,p50:+mid.toFixed(2),p95:a[Math.ceil(a.length*.95)-1]}
}
function report(){
 const summary={}
 for(const t of order){
   const rows=data[t]
   if(!rows.length)continue
   summary[t]=Object.fromEntries(Object.keys(rows[0]).map(k=>[k,stats(rows.flatMap(row=>row[k]))]))
 }
 fs.writeFileSync(path.join(out,'summary.json'),JSON.stringify(summary,null,2))
 return summary
}
async function sample(t,i){
 const dir=path.join(out,t+i)
 fs.mkdirSync(dir)
 const root=t==='old'?base:candidate
 const exe=process.env.MDTEX_ELECTRON||path.join(root,'node_modules/electron/dist',process.platform==='win32'?'electron.exe':'electron')
 const fd=fs.openSync(path.join(dir,'stderr.log'),'w')
 try{
  const env={...process.env,APP:path.resolve(root),RUN:path.resolve(dir),BENCH_ROUNDS:rounds,BENCH_START:String(Date.now())}
  const child=spawn(exe,[path.join(__dirname,'timing.cjs')],{cwd:dir,env,windowsHide:true,stdio:['ignore','ignore',fd]})
  const code=await new Promise((r,j)=>{child.once('error',j);child.once('close',r)})
  const rows=fs.readFileSync(path.join(dir,'test.log'),'utf8').trim().split('\n').map(t=>JSON.parse(t))
  const row=rows.at(-1)
  if(code||!row?.times?.length||!row.both)throw Error('Timing failure '+dir+' '+JSON.stringify(rows).slice(-500))
  console.log(t,i,'text',row.open,'edit',row.edit,'both',row.both,'ms',stats(row.times).p50)
  if(i){data[t].push(row);report()}
 }finally{fs.closeSync(fd)}
}
;(async()=>{
 for(let i=0;i<=+pairs;i++)for(const t of (i%2?[...order].reverse():order))await sample(t,i)
 console.log(report())
})().catch(e=>{console.error(e);process.exitCode=1})
