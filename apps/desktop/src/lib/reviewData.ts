import type {ReviewInfo,ReviewMark,ReviewQuery} from './reviewSlot'

// Review IDs are local to a proposal, independent of selection and tab order.
// A changed buffer invalidates a pending decision, including after manual edits.
const versions=new WeakMap<object,string>()
export function versionOf(value:object) {
  if(!versions.has(value))versions.set(value,crypto.randomUUID())
  return versions.get(value)!
}
export function summary(rows:ReviewMark[],accepted:ReviewMark[]=[],changed:string[]=[]):ReviewInfo|undefined{
  if(!rows.length&&!accepted.length&&!changed.length)return
  const counts=new Map<string,ReviewInfo['tasks'][number]>()
  const task=(key:string)=>{
    if(!counts.has(key))counts.set(key,{task:key,pending:0,accepted:0,changed:0})
    return counts.get(key)!
  }
  for(const r of rows)task(r.task).pending++
  for(const r of accepted)task(r.task).accepted++
  for(const id of changed)task(id).changed++
  return {pending:rows.length,tasks:[...counts.values()]}
}
export function describe(rows:ReviewMark[],accepted:ReviewMark[],version:string,line:(row:ReviewMark)=>number,changed:string[]=[],context?:(r:ReviewMark)=>{prefix:string;suffix:string}) {
  const brief=(r:ReviewMark)=>({...context?.(r),task:r.task,id:r.id,line:line(r),before:r.before.slice(0,220),insert:r.insert.slice(0,220)})
  return {version,rows:rows.map(brief),accepted:accepted.map(brief),changed}
}
export function selectRows<T extends ReviewMark>(query:ReviewQuery,version:string,rows:T[],accepted:T[]) {
  if(!query.version||version!==query.version)throw Error('文稿已变化，请重新检查这份修改。')
  const targets=(query.action==='undo'?[...rows,...accepted]:rows)
    .filter(row=>row.task===query.task&&(!query.id||row.id===query.id))
  if(!targets.length)throw Error('这处修改已被处理或手工改写。')
  return targets
}
