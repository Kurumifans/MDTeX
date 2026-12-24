import type { EditorState, Extension } from '@codemirror/state'
// The actual panel and styles load only on the first agent edit.
export type ReviewInfo={ pending:number; tasks:{task:string;pending:number;accepted:number;changed:number}[] }
export type ReviewQuery={ action:'inspect'|'jump'|'accept'|'reject'|'undo'|'checkpoint'|'restore';task?:string;id?:string;version?:string }
export type ReviewMark={id:string;task:string;before:string;insert:string;from:number;to:number}
export const reviewSlot: {
  snapshot?: (state:EditorState)=>unknown
  recover?: (doc:string,saved:unknown)=>EditorState
  keep?: (state:EditorState)=>Extension
  pending?: (state:EditorState)=>boolean
  summary?: (state:EditorState)=>ReviewInfo|undefined
} = {}
export function reviewSnapshot(state?:EditorState){return state&&reviewSlot.snapshot?.(state)}
export function reviewInfo(state?:EditorState){return state&&reviewSlot.summary?.(state)}
let scheduled=false
export function changedReview(){
  if(scheduled)return
  scheduled=true
  queueMicrotask(()=>{scheduled=false;window.dispatchEvent(new Event('mdtex-review-changed'))})
}
export function reviewing(state?:EditorState) {
  return !!state && !!reviewSlot.pending?.(state)
}
