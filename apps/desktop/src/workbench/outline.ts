import type { Text } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { scroller } from '../lib/readingPosition'
export type Anchor={name:string;type:string;line:number;match?:string;label?:string;nav?:HTMLButtonElement}
export function editor(){
  const el=scroller()
  return el?EditorView.findFromDOM(el):null
}
// Run only for a requested outline, keep at most one snapshot in its dialog.
// Skip comments, literal examples and fenced code. CM line numbers are 1-based.
export function outline(doc:Text,tex:boolean){
  const items:Anchor[]=[]
  let line=0,prev='',fence='',raw='',math=false,offset=-1
  let floater:Anchor|undefined
  for(const text of doc.iterLines()){
    line++
    offset+=text.length+1
    if(items.length>=6000||offset>12*1024*1024)break
    let source=text.slice(0,4096).trim()
    const add=(type:string,name:string,match?:string,n=line)=>{
      const entry={type,line:n,name:name.replace(/\s+/g,' ').trim().slice(0,180),match:match?.slice(0,128)}
      items.push(entry)
      return entry as Anchor
    }
    if(tex){
      if(raw){
        if(source.includes('\\end{'+raw+'}'))raw=''
        continue
      }
      source=source.replace(/(^|[^\\])(?:\\\\)*%.*/,'$1')
      const env=source.match(/\\begin\s*{(verbatim\*?|minted|lstlisting|comment)}/)?.[1]
      if(env){if(!source.includes('\\end{'+env+'}'))raw=env;continue}
      for(const row of source.matchAll(/\\(begin|end|label|chapter|part|(?:sub){0,2}section|paragraph|bibitem|caption)\*?\s*(?:\[[^\]]*\]\s*)?\{((?:[^{}]|\{[^{}]*\})*)\}/g)){
        const [all,cmd,title]=row
        if(cmd==='begin'){
          const tag=title.replace(/\*$/,'')
          const type=/^(figure|wrapfigure)$/.test(tag)?'图片':/^(table|longtable|wraptable)$/.test(tag)?'表格':
            /^(equation|align|alignat|gather|multline|flalign|eqnarray)$/.test(tag)?'公式':tag==='abstract'?'章节':''
          if(type)floater=add(type,tag==='abstract'?'Abstract':tag,all)
        }else if(cmd==='end'){
          if(/^(figure|table|wrapfigure|wraptable|longtable|equation|align|alignat|gather|multline|flalign|eqnarray|abstract)\*?$/.test(title))floater=undefined
        }else if(cmd==='caption'){
          if(floater)floater.name=title.slice(0,160)
        }else if(cmd==='label'){
          const item=floater&&!floater.label?floater:add(floater?.type||'标签',title,all)
          item.label=title
          if(item.name===title||/^[a-z]+\*?$/.test(item.name))item.name=title
        }else add(cmd==='bibitem'?'文献':'章节',title,all)
      }
      if(source.startsWith('\\['))add('公式',source.slice(2)||'显示公式','\\[')
      continue
    }
    const marker=source.match(/^([~]{3,}|\x60{3,})/)?.[1]
    if(fence){
      if(marker?.startsWith(fence)&&marker.length===source.length)fence=''
      continue
    }
    if(marker){fence=marker;prev='';continue}
    if(!source){prev='';continue}
    const heading=source.match(/^#{1,6}\s+(.+?)(?:\s+#+)?$/)
    if(heading)add('章节',heading[1],heading[1])
    else if(prev&&/^(?:={3,}|-{3,})$/.test(source))add('章节',prev,prev,line-1)
    else if(/^<summary>/i.test(source))add('章节',source.replace(/<[^>]*>/g,''),source)
    if(/^\$\$|^\\\[/.test(source)&&!math){
      add('公式',source.slice(2).trim()||'显示公式',source)
      math=!/(\$\$|\\\])$/.test(source.slice(2))
    }else if(math&&/(\$\$|\\\])$/.test(source))math=false
    const image=source.match(/!\[([^\]]*)\]\(([^)]+)\)/)
    if(image)add('图片',image[1]||image[2],image[0])
    if(prev.includes('|')&&source.includes('|')&&/^\|?\s*:?-{2,}:?\s*\|/.test(source))add('表格',prev,prev,line-1)
    if(/^\[\^[^\]]+\]:/.test(source))add('文献',source,source)
    prev=source
  }
  return items
}
export function entries(type:string){
  const nav=document.querySelectorAll<HTMLButtonElement>('nav button')
  if(nav.length&&document.querySelector('#page'))return Array.from(nav,(b,i)=>({name:b.title||b.textContent||'',type:'章节',line:i+1,nav:b}) as Anchor)
  const view=editor()
  if(!view)return []
  const list=outline(view.state.doc,type==='tex')
  const labels=new Set<string>(),duplicate=new Set<string>()
  for(const {label} of list)if(label){if(labels.has(label))duplicate.add(label);labels.add(label)}
  for(const item of list)if(item.label&&duplicate.has(item.label)){
    item.name+=' · 重复标签 '+item.label
    item.label=undefined
  }
  return list
}
