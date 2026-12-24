import 'katex/dist/katex.min.css'
import './formulaLayout.css'
import './agentMarkdown.css'
import {markdownEngine} from './markdownEngine'
import {normalizeTexMathDelimiters} from './texMathDelimiters'
import {renderMathCached} from './mathRenderCache'
import {markdownPurifier} from './markdownImageDom'
import {codeHtml} from './agentCode'
import {toggleMenu,type Item} from './menus'

const md=markdownEngine({},true)
const esc=md.utils.escapeHtml
const validate=md.validateLink
md.validateLink=url=>/^file:\/\/\/(?!\/)/i.test(url)||validate(url)
const rules=md.renderer.rules
rules.image=(tokens,i)=>esc(tokens[i].content||'图片')
rules.link_open=(tokens,i)=>{
  const href=esc(tokens[i].attrGet('href')||'')
  return '<a role="link" tabindex="0" data-target="'+href+'">'
}
for(const name of ['math_inline','math_inline_double','math_block','math_block_eqno']){
  rules[name]=(tokens,i)=>{
    const tex=tokens[i].content.trim()
    const displayMode=name!=='math_inline'
    const html=renderMathCached(tex,{displayMode,trust:false,strict:'ignore',throwOnError:false,maxSize:20,maxExpand:1000,output:'htmlAndMathml'})
    const number=name==='math_block_eqno'&&tokens[i].info?'<span class="ag-equation-number">('+esc(tokens[i].info)+')</span>':''
    return '<span class="ag-formula'+(displayMode?' display':'')+'" data-tex="'+esc(tex)+'">'+html+number+'</span>'
  }
}
rules.fence=rules.code_block=(tokens,i,_options,env)=>{
  const t=tokens[i],lang=t.info.trim().split(/\s/)[0].slice(0,40)
  return '<div class="ag-code"><div class="ag-bar">'+esc(lang||'代码')+'<button type="button" data-copy-code>复制代码</button></div><pre><code>'+
    (env.live&&t.content.length>4096?esc(t.content):codeHtml(t.content,lang.toLowerCase(),esc))+'</code></pre></div>'
}
rules.table_open=()=>'<div class="ag-table"><table>'
rules.table_close=()=>'</table></div>'
function fragment(tokens:ReturnType<typeof md.parse>,live=false){
  const html=md.renderer.render(tokens,md.options,{live})
  return markdownPurifier.sanitize(html,{RETURN_DOM_FRAGMENT:true,FORBID_TAGS:['img','iframe','object','embed','style','script','form'],FORBID_ATTR:['src','srcset','href','xlink:href']})
}
function normalize(text:string){
  return normalizeTexMathDelimiters(text.replace(/\r\n?/g,'\n'))
}
// Keep an unfinished display equation out of Markdown's setext/table
// parser. Dollar pairs inside code fences do not open an equation.
function openEquation(text:string){
  let start=-1,marker='',fence=''
  for(const match of text.matchAll(/^[ \t]*(`{3,}|~{3,}|\\\[|\\\]|\$\$)([^\n]*)/gm)){
    const [,tag,rest]=match
    if(fence){
      if(tag.startsWith(fence)&&!rest.trim())fence=''
    }else if(start>=0){
      if(tag===marker)start=-1
    }else if(tag.startsWith('~')||tag.charCodeAt(0)===96)fence=tag
    else if(tag!=='\\]'){
      marker=tag==='\\['?'\\]':'$$'
      if(!rest.includes(marker))start=match.index
    }
  }
  return start
}
function fallback(node:HTMLElement,source:string){
  node.classList.remove('ag-rich')
  node.textContent=source
}
export type ReferenceResult={ok?:boolean;error?:string;name?:string;kind?:string;value?:string;line?:number;endLine?:number;first?:number;parts?:string[]}
type Navigate=(url:string,peek?:boolean)=>Promise<ReferenceResult|undefined>
function previewFormula(tip:HTMLElement,info:ReferenceResult){
  if(!info.parts||!info.first||!info.line)return
  const index=info.line-info.first
  const source=info.parts.join('\n')
  const offset=info.parts.slice(0,index).reduce((n,row)=>n+row.length+1,0)
  const end=offset+(info.parts[index]?.length||0)
  for(const match of source.matchAll(/\\begin\{(equation\*?|align\*?|gather\*?)\}([\s\S]*?)\\end\{\1\}|\\\[([\s\S]*?)\\\]|\$\$([\s\S]*?)\$\$/g)){
    if(match.index>end||match.index+match[0].length<=offset||match[0].includes('…'))continue
    let tex=(match[2]??match[3]??match[4]).replace(/\\label\s*\{[^{}]*\}/g,'').trim()
    if(!tex||tex.length>900)return
    if(match[1]?.startsWith('align'))tex='\\begin{aligned}'+tex+'\\end{aligned}'
    if(match[1]?.startsWith('gather'))tex='\\begin{gathered}'+tex+'\\end{gathered}'
    try{
      const html=renderMathCached(tex,{displayMode:true,trust:false,strict:'ignore',throwOnError:true,maxSize:12,maxExpand:400,output:'html'})
      const math=document.createElement('section')
      math.append(markdownPurifier.sanitize(html,{RETURN_DOM_FRAGMENT:true,FORBID_TAGS:['img','style','script','iframe','object','embed']}))
      tip.append(math)
    }catch{ /* A partial equation or unknown macro still has its source excerpt. */ }
    return
  }
}
export function richChat(chat:HTMLElement,notice:HTMLElement,navigate:Navigate){
  const raw=new WeakMap<HTMLElement,string>()
  const cache=new Map<string,{content:DocumentFragment;size:number}>()
  let weight=0,frame=0,timer=0,tail:HTMLElement|undefined,previous='',offset=0
  let live:HTMLElement|undefined,latest='',lastPaint=0
  const bottom=()=>chat.scrollHeight-chat.scrollTop-chat.clientHeight<35
  const follow=()=>{chat.scrollTop=chat.scrollHeight}
  function paint(node:HTMLElement,source:string){
    try{
      let entry=cache.get(source)
      if(entry){
        cache.delete(source)
        cache.set(source,entry)
      }else{
        const content=fragment(md.parse(normalize(source),{}))
        const size=source.length+content.querySelectorAll('*').length*90
        entry={content,size}
        if(size<100000){
          while(cache.size>=32||weight+size>240000){
            const first=cache.keys().next().value!
            weight-=cache.get(first)!.size
            cache.delete(first)
          }
          cache.set(source,entry)
          weight+=size
        }
      }
      node.classList.add('ag-rich')
      node.replaceChildren(entry.content.cloneNode(true))
    }catch{fallback(node,source)}
  }
  const observer=new IntersectionObserver(entries=>{
    const pinned=bottom()
    for(const {target,isIntersecting} of entries){
      const node=target as HTMLElement
      if(!isIntersecting||!chat.contains(node)||!raw.has(node))continue
      observer.unobserve(node)
      paint(node,raw.get(node)!)
    }
    if(pinned)follow()
  },{root:chat,rootMargin:'240px 0px'})
  function history(){
    observer.disconnect()
    for(const node of chat.querySelectorAll<HTMLElement>('.ag-row .ag-answer')){
      if(!raw.has(node))raw.set(node,node.textContent||'')
      if(!node.dataset.raw&&!node.classList.contains('ag-rich'))observer.observe(node)
    }
  }
  // Commit only complete top-level blocks. Keep the final block mutable:
  // a following line can change it into a heading, table, list or fence.
  function flush(){
    frame=timer=0
    if(!live||!chat.contains(live)||!chat.clientHeight)return
    lastPaint=performance.now()
    const pinned=bottom()
    if(!tail||!latest.startsWith(previous)){
      offset=0
      tail=document.createElement('div')
      tail.className='ag-tail'
      live.replaceChildren(tail)
    }
    live.classList.add('ag-rich')
    const text=latest.slice(offset)
    try{
      const open=openEquation(text)
      const normalized=normalize(open<0?text:text.slice(0,open))
      const tokens=md.parse(normalized,{})
      const split=tokens.findLastIndex(t=>t.level===0&&!!t.map&&t.nesting!==-1)
      const line=split>0?tokens[split].map?.[0]:0
      if(line){
        const lines=text.split('\n',line)
        const cut=lines.join('\n').length+1
        // Don't commit a partial display equation across paragraph breaks.
        const prefix=normalized.split('\n',line).join('\n')
        if((prefix.match(/(?<!\\)\$\$/g)?.length||0)%2===0){
          tail.before(fragment(tokens.splice(0,split)))
          offset+=cut
        }
      }
      tail.replaceChildren(fragment(tokens,true))
      if(open>=0){
        const pending=document.createElement('div')
        pending.className='ag-pending-math'
        pending.textContent=text.slice(open)
        tail.append(pending)
      }
    }catch{
      fallback(live,latest)
      tail=undefined
    }
    previous=latest
    if(pinned)follow()
  }
  function stop(){
    clearTimeout(timer);cancelAnimationFrame(frame)
    frame=timer=offset=0
    latest=previous=''
    tail=live=undefined
  }
  function stream(node:HTMLElement,text:string){
    if(node!==live)stop()
    live=node
    latest=text
    if(!frame&&!timer)timer=window.setTimeout(()=>{
      timer=0
      frame=requestAnimationFrame(flush)
    },Math.max(0,60-(performance.now()-lastPaint)))
  }
  async function copy(text:string,b?:HTMLElement){
    try{
      await navigator.clipboard.writeText(text)
      if(b){
        b.textContent='已复制'
        setTimeout(()=>b.textContent='复制代码',1400)
      }
    }catch{notice.textContent='复制失败，请选中文字后复制'}
  }
  function onClick(e:MouseEvent|KeyboardEvent){
    if(!(e.target instanceof Element)||!e.isTrusted)return
    const link=e.target.closest<HTMLElement>('.ag-rich a[data-target]')
    if(link){
      e.preventDefault()
      hidePreview()
      void navigate(link.dataset.target!).catch(error=>{notice.textContent=error.message})
    }else if(e.type==='click'){
      const b=e.target.closest<HTMLElement>('[data-copy-code]')
      if(b)void copy(b.closest('.ag-code')?.querySelector('code')?.textContent||'',b)
    }
  }
  const controller=new AbortController()
  const opts={signal:controller.signal}
  let serial=0,delay=0,tip:HTMLElement|undefined
  function hidePreview(){
    ++serial
    clearTimeout(delay)
    tip?.remove()
    tip=undefined
  }
  function hover(e:Event){
    if(!e.isTrusted||!(e.target instanceof Element))return
    const link=e.target.closest<HTMLElement>('.ag-rich a[data-target]')
    const url=link?.dataset.target
    if(!url||!link||/^https?:/i.test(url))return
    hidePreview()
    const id=serial
    delay=window.setTimeout(async()=>{
      let info:ReferenceResult|undefined
      try{info=await navigate(url,true)}catch{return}
      if(id!==serial||!info?.name||!link.isConnected||!link.getClientRects().length)return
      const rect=link.getBoundingClientRect()
      tip=document.createElement('div')
      tip.className='ag-citation'
      tip.setAttribute('role','tooltip')
      const head=document.createElement('strong')
      const part=info.kind==='chapter'?'章':info.kind==='page'?'页':''
      head.textContent=info.name+(info.line?' · 第 '+info.line+' 行':part?' · 第 '+info.value+' '+part:'')
      const siblings=link.closest('.ag-answer')?.querySelectorAll<HTMLAnchorElement>('a[data-target]')
      if(siblings&&Array.from(siblings).some(a=>a!==link&&a.dataset.target===url))head.textContent+=' · 多处引用同一位置'
      tip.append(head)
      previewFormula(tip,info)
      for(const [i,text] of (info.parts||[]).entries()){
        const row=document.createElement('div')
        if(info.first&&info.line&&info.first+i>=info.line&&info.first+i<=(info.endLine||info.line))row.className='current'
        const phrase=info.kind==='text'?info.value:''
        const at=phrase?text.indexOf(phrase):-1
        if(phrase&&at>=0&&(!info.first||info.first+i===info.line)){
          const mark=document.createElement('mark')
          mark.textContent=phrase
          row.append(text.slice(0,at),mark,text.slice(at+phrase.length))
        }else row.textContent=text||' '
        tip.append(row)
      }
      const hint=document.createElement('small')
      hint.textContent='点击定位原文　·　'+(/Mac/.test(navigator.platform)?'⌥':'Alt + ')+'← 返回'
      tip.append(hint)
      document.body.append(tip)
      const formula=tip.querySelector('section')
      if(formula&&(formula.scrollWidth>formula.clientWidth||formula.offsetHeight>105))formula.remove()
      tip.style.left=Math.max(10,Math.min(rect.left,innerWidth-tip.offsetWidth-12))+'px'
      tip.style.top=Math.max(10,rect.top>tip.offsetHeight+14?rect.top-tip.offsetHeight-8:
        Math.min(innerHeight-tip.offsetHeight-10,rect.bottom+8))+'px'
    },320)
  }
  for(const type of ['pointerover','focusin'])chat.addEventListener(type,hover,opts)
  for(const type of ['pointerout','focusout','scroll','pointerdown'])chat.addEventListener(type,hidePreview,opts)
  for(const type of ['blur','resize','desk-deactivate'])window.addEventListener(type,hidePreview,opts)
  chat.addEventListener('keydown',e=>{if(e.key==='Escape')hidePreview()},opts)
  chat.addEventListener('click',onClick,opts)
  chat.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target instanceof HTMLAnchorElement)onClick(e)},opts)
  chat.addEventListener('contextmenu',e=>{
    if(!(e.target instanceof Element))return
    const node=e.target.closest<HTMLElement>('.ag-answer')
    if(!node)return
    const source=raw.get(node)??(node===live?latest:undefined)
    if(source===undefined)return
    e.preventDefault();e.stopPropagation()
    const items:Item[]=[]
    const tex=e.target.closest<HTMLElement>('[data-tex]')?.dataset.tex
    if(tex)items.push(['tex','复制 LaTeX 公式','',()=>void copy(tex)])
    const selection=window.getSelection()
    if(selection?.anchorNode&&node.contains(selection.anchorNode)&&selection.toString()){
      const text=selection.toString()
      items.push(['copyPath','复制选中文本','',()=>void copy(text)])
    }
    items.push(['copyPath','复制 Markdown','',()=>void copy(source)])
    if(node!==live){
      const rich=node.classList.contains('ag-rich')
      items.push(['syntax',rich?'查看 Markdown 源码':'显示渲染结果','',()=>{
        const y=node.getBoundingClientRect().top
        if(rich){node.dataset.raw='true';fallback(node,source)}
        else{delete node.dataset.raw;paint(node,source)}
        chat.scrollTop+=node.getBoundingClientRect().top-y
      }])
    }
    toggleMenu('agent-text-menu','回答',e.clientX,[items])
    const menu=document.getElementById('agent-text-menu')
    if(menu)menu.style.top=Math.max(6,Math.min(e.clientY,innerHeight-menu.offsetHeight-6))+'px'
  },opts)
  return {history,stream,stop,destroy(){
    hidePreview();controller.abort();observer.disconnect();stop();cache.clear()
  }}
}
