'use strict'
const {describe}=require('./formats.cjs')
function validTask(id){return typeof id==='string'&&/^[\w-]{1,100}$/.test(id)}
const count=n=>Number.isSafeInteger(n)&&n>0?Math.min(n,100000):0
function state(item,file){
  const tasks=Array.isArray(item.review?.tasks)?item.review.tasks.filter(t=>validTask(t?.task)).map(t=>({
    task:t.task,pending:count(t.pending),accepted:count(t.accepted),changed:count(t.changed)
  })):[]
  const format=describe(file||item.name)
  return {
    dirty:!!item.dirty,locked:item.locked===true||!!format&&!format.edit,saving:item.saving===true,
    pending:tasks.reduce((sum,t)=>sum+t.pending,0),tasks
  }
}
function status(item){
  if(item.saving)return '正在保存'
  if(item.pending)return '还有 '+item.pending+' 处修改待审阅'
  if(item.conflict)return '磁盘版本已变化'
  if(item.locked)return '只读'
  if(!item.dirty)return '已保存'
  return ''
}
function changed(item){return !!(item.dirty||item.pending||item.conflict||item.saving)}
function taskSummary(items){
  let pending=0,reviewedFiles=0
  for(const item of items)if(item.pending){pending+=item.pending;reviewedFiles++}
  return {pending,reviewedFiles}
}
module.exports={validTask,state,status,changed,taskSummary}
