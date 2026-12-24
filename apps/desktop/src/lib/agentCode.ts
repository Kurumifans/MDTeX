import {StreamLanguage} from '@codemirror/language'
import {javascript,json,typescript} from '@codemirror/legacy-modes/mode/javascript'
import {python} from '@codemirror/legacy-modes/mode/python'
import {shell} from '@codemirror/legacy-modes/mode/shell'
import {c,cpp,java,csharp} from '@codemirror/legacy-modes/mode/clike'
import {highlightTree} from '@lezer/highlight'
import {sourceHighlighter,texLanguage,markdownSyntax} from './sourceSyntax'

const modes={python,javascript,typescript,json,shell,c,cpp,java,csharp}
const alias:Record<string,string>={js:'javascript',ts:'typescript',py:'python',bash:'shell',sh:'shell',zsh:'shell','c++':'cpp','c#':'csharp',cs:'csharp',md:'markdown',latex:'tex'}
const parsers=new Map([['tex',texLanguage.parser],['markdown',markdownSyntax.language.parser]])
export function codeHtml(value:string,lang:string,escape:(s:string)=>string){
  if(value.length>40000)return escape(value)
  const key=Object.hasOwn(alias,lang)?alias[lang]:lang
  if(!parsers.has(key)&&Object.hasOwn(modes,key))parsers.set(key,StreamLanguage.define(modes[key as keyof typeof modes]).parser)
  const parser=parsers.get(key)
  if(!parser)return escape(value)
  let at=0,html=''
  highlightTree(parser.parse(value),sourceHighlighter,(from,to,cls)=>{
    html+=escape(value.slice(at,from))+'<span class="'+cls+'">'+escape(value.slice(from,to))+'</span>'
    at=to
  })
  return html+escape(value.slice(at))
}
