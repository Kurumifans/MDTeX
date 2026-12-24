// Shared by the live CodeMirror view and bounded, on-demand previews of other files.
export function locate(doc,{line,endLine,kind,value}){
  const raw=typeof doc==='string'
  let lines
  if(kind){
    if(doc.length>12*1024*1024)throw Error('文稿较大，请使用行号链接')
    const text=raw?doc:doc.toString()
    let hit=-1
    function accept(at){
      if(hit>=0)throw Error('找到多个匹配位置，请使用行号或更长的原文')
      hit=at
    }
    if(kind==='label'){
      let verbatim=''
      for(const m of text.matchAll(/\\(?:begin|end)\{(verbatim\*?|lstlisting|minted|comment)\}|\\label\s*\{([^{}\r\n]*)\}|%[^\n]*|\\[\\%]/g)){
        if(m[1]){
          if(m[0].startsWith('\\begin')&&!verbatim)verbatim=m[1]
          else if(m[0].startsWith('\\end')&&verbatim===m[1])verbatim=''
        }else if(!verbatim&&m[2]===value)accept(m.index)
      }
    }else if(kind==='text'&&value){
      const at=text.indexOf(value)
      if(at>=0){
        accept(at)
        const next=text.indexOf(value,at+1)
        if(next>=0)accept(next)
      }
    }
    if(hit<0)throw Error('原文标记已改变，未找到对应位置')
    if(!raw)line=doc.lineAt(hit).number
    else{
      line=1
      for(let i=text.indexOf('\n');i>=0&&i<hit;i=text.indexOf('\n',i+1))line++
    }
  }
  if(raw)lines=doc.split('\n')
  const count=raw?lines.length:doc.lines
  if(!Number.isSafeInteger(line)||line<1||line>count)throw Error('引用行号超出文稿范围')
  if(endLine!=null&&(!Number.isSafeInteger(endLine)||endLine<line||endLine>count))throw Error('引用范围超出文稿')
  const parts=[]
  const first=Math.max(1,line-2)
  for(let n=first;n<=Math.min(count,Math.min(line+4,(endLine||line)+2));n++){
    const row=raw?lines[n-1]:doc.line(n).text
    const from=n===line&&value?Math.max(0,row.indexOf(value)-Math.min(55,200-value.length)):0
    parts.push((from?'…':'')+row.slice(from,from+220)+(from+220<row.length?'…':''))
  }
  return {line,first,parts,...(endLine?{endLine}:{})}
}
