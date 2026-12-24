import {Annotation, Transaction, type StateEffect} from '@codemirror/state'
import type {EditorView} from '@codemirror/view'
import {capture, alignReading} from './readingSync'

export const diskEdit=Annotation.define<boolean>()
// Positions in the three editors are UTF-16 offsets into LF-normalized text.
export function difference(before:string,after:string) {
  let from=0, suffix=0
  const length=Math.min(before.length,after.length)
  while(from<length && before.charCodeAt(from)===after.charCodeAt(from))from++
  if(from && /[\uD800-\uDBFF]/.test(before[from-1]))from--
  while(suffix<length-from && before.charCodeAt(before.length-1-suffix)===after.charCodeAt(after.length-1-suffix))suffix++
  if(suffix && /[\uDC00-\uDFFF]/.test(before[before.length-suffix]))suffix--
  return {from,to:before.length-suffix,insert:after.slice(from,after.length-suffix)}
}
export function diskTransaction(previous:string,next:string,effects:readonly StateEffect<unknown>[]=[]){
  return {changes:previous===next?[]:difference(previous,next),effects,filter:false,
    annotations:[Transaction.addToHistory.of(false),diskEdit.of(true)]}
}
export function applyDisk(view:EditorView,previous:string,next:string,effects:readonly StateEffect<unknown>[]=[]){
  const anchor=capture(view)
  const tr=view.state.update(diskTransaction(previous,next,effects))
  view.dispatch(tr)
  if(anchor>0 && tr.docChanged){
    const p=Math.floor(anchor)
    const target=tr.changes.mapPos(p,1)+anchor-p
    requestAnimationFrame(()=>{
      if(view.dom.isConnected&&view.state.doc===tr.newDoc)alignReading(view,Math.min(target,tr.newDoc.length))
    })
  }
}
