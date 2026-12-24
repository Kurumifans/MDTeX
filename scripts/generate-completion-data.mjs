import fs from 'node:fs'
const dir='apps/desktop/src/lib/completion-data/'
const commands=JSON.parse(fs.readFileSync(dir+'latex-commands.json','utf8'))
const markdown=JSON.parse(fs.readFileSync(dir+'markdown-snippets.json','utf8'))
// Adapt the upstream TextMate subset to CodeMirror's numbered snippet fields.
function convert(text) {
 if(text.includes('TM_SELECTED_TEXT/^/> /gm')) text='> ${1:text}'
 text=text.replace(/\$\{TM_SELECTED_TEXT:\$\{(\d+):([^}]*)\}\}/g,'${$1:$2}')
  .replace(/\$\{TM_SELECTED_TEXT\}/g,'')
  .replace(/\$\{TM_SELECTED_TEXT\/\^\/> \/gm\}/g,'> ${1:text}')
 const fields=[]
 text=text.replace(/\$\{(\d+)(?:\|([^}]*?)\||:([^{}]*))?\}|\$(\d+)/g,(_,a,choices,defaultText,b)=>{
  const n=Number(a??b)
  const value=choices?.split(',')[0]??defaultText??''
  fields.push('${'+(n===0?999:n)+(value?':'+value:'')+'}')
  return '\u0001'+(fields.length-1)+'\u0002'
 })
 if(/\$\{/.test(text))throw Error('Unsupported snippet '+text)
 text=text.replace(/\\\\/g,'\\').replace(/\\([{}])/g,'\\\\$1')
 return text.replace(/\u0001(\d+)\u0002/g,(_,n)=>fields[Number(n)]) + (fields.length && !fields.some(f=>f.startsWith('${999')) ? '${999}' : '')
}
const latex=Object.entries(commands).map(([label,item])=>({label:'\\'+label,template:convert('\\'+(item.snippet??label)),detail:item.detail??'LaTeX command',postAction:!!item.postAction}))
const md=Object.values(markdown).map(item=>({label:Array.isArray(item.prefix)?item.prefix[0]:item.prefix,template:convert(Array.isArray(item.body)?item.body.join('\n'):item.body),detail:item.description}))
fs.writeFileSync(dir+'completions.json',JSON.stringify({latex,markdown:md},null,2)+'\n')
console.log({latex:latex.length,markdown:md.length})



