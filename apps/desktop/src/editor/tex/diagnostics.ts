import type { Finding } from '../../tex/semantics/analyze'
import type { Text } from '@codemirror/state'
import './diagnostics.css'

const levels = {error:'编译错误',warning:'需要检查',layout:'排版建议',internal:'技术详情'}
function explain(d:Finding) {
  const k=d.key
  switch(d.kind){
    case 'duplicate':return ['标签重复 · '+k,'为各处标签使用不同名称，并更新对应的引用。']
    case 'reference':return ['未找到引用目标 · '+k,'核对 \\label 的拼写和子文件是否已载入。使用自定义宏时，请以编译结果为准。']
    case 'citation':return ['未找到文献条目 · '+k,'核对引用键和文献库路径，确认 .bib 或 .bbl 已更新。']
    case 'image':return ['图片未能载入 · '+k,'检查图片是否存在、路径及格式是否正确。预览仅加载项目内支持的图片。']
    case 'include':return ['子文件未载入 · '+k,'检查相对路径，并将引入命令单独放在一行。']
    case 'cycle':return ['子文件循环引入或超出限制','检查该文件是否直接或间接引入了自己，以及嵌套深度。']
    case 'brace':return [k==='{'?'左花括号可能未闭合':'右花括号可能多余','检查此处的括号配对。若使用自定义宏，请编译确认。']
    case 'heading':return ['标题可能未闭合','检查标题末尾是否缺少右花括号。']
    case 'delimiter':return ['数学定界符可能不匹配','检查公式前后的 $、\\( \\) 或 \\[ \\] 是否成对。']
    case 'syntax':return ['快速预览未能识别此处语法','此处保留源码。自定义命令也可能触发，请用 LaTeX 编译确认。']
    case 'preview':return [k,'此处的快速预览可能不完整，请对照编译后的 PDF。']
    case 'compile':{
      if(d.level==='layout'){
        const type=k.includes('\\vbox')?'页面':'行'
        return [k.startsWith('Over')?type+'内容可能超出边界':type+'内间距可能过大',
          '在 PDF 中检查实际排版，若视觉效果正常可忽略。']
      }
      if(/The definition of \\label has changed/i.test(k))return ['宏包调整了标签命令','检查 PDF 内的编号和链接是否正确。若跳转正常，通常无需调整；若有异常，再核对文档类与 hyperref 的加载顺序。']
      if(/Shell escape feature is not enabled/i.test(k))return ['编译时已禁用外部命令','这是 MDTeX 的默认编译设置。若 EPS 插图缺失，可先将它转换为 PDF 再插入。']
      if(/Undefined control sequence/i.test(k))return ['无法识别命令','检查命令拼写和相应宏包是否已加载。']
      if(/File .*not found|cannot find/i.test(k))return ['找不到所需文件','核对文件名、相对路径及宏包安装情况。']
      if(/Missing \$ inserted/i.test(k))return ['可能缺少数学定界符','检查该行及上一行的公式边界，以及正文中的下划线。']
      if(/multiply defined/i.test(k))return ['标签重复','请为各处标签使用不同名称。']
      if(/undefined/i.test(k))return [/citation/i.test(k)?'文献引用未解析':'交叉引用未解析','检查目标名称及文献库，必要时重新生成文献并编译。']
      return d.level==='error'?['编译未完成','请根据下方编译器信息检查源码或编译环境。']:['LaTeX 编译警告','对照下方编译信息和 PDF 检查是否需要调整。']
    }
  }
}
function el<K extends keyof HTMLElementTagNameMap>(tag:K,cls='',text=''){
  const node=document.createElement(tag)
  node.className=cls
  node.textContent=text
  return node
}
function button(text:string,fn:()=>void){
  const b=el('button','',text)
  b.type='button'
  b.onclick=fn
  return b
}
export function showProblems(groups:Finding[][],compiled:boolean,doc:(file:string)=>Text|undefined,
  jump:(row:Finding,at:number,end:number)=>void,build:()=>void){
  const dialog=el('dialog','tex-problems')
  dialog.id='tex-problems'
  dialog.setAttribute('aria-labelledby','tex-title')
  const head=el('div','tp-head'),title=el('h3','','文稿诊断')
  title.id='tex-title'
  const close=button('',()=>dialog.close())
  close.setAttribute('aria-label','关闭')
  head.append(title,close)
  const list=el('div','tp-list')
  const foot=el('div','tp-footer')
  foot.append(el('span','',compiled?'已包含本次 LaTeX 编译结果':'仅快速检查 · 尚无当前版本的编译结果'),
    button('编译并预览',()=>{dialog.close();build()}))
  dialog.append(head,list,foot)
  if(!groups.some(g=>g[0].level==='error'||g[0].level==='warning'))
    list.append(el('div','tp-empty','未发现需要处理的问题'))
  function card(rows:Finding[]){
    const block=el('article')
    let index=0
    function draw(){
      const d=rows[index]
      const [name,hint]=explain(d)
      const label=el('div','tp-meta')
      const text=doc(d.file)
      const ln=text&&(d.line&&d.line<=text.lines?text.line(d.line):
        d.at!=null&&d.at<=text.length?text.lineAt(d.at):undefined)
      const at=ln?Math.max(d.at??ln.from,ln.from+Math.max(0,ln.text.search(/\S/))):0
      const col=ln?at-ln.from:0
      let width=1
      const displayFile=/^[A-Za-z]:[\\/]/.test(d.file)?d.file.split(/[\\/]/).at(-1):d.file
      const location=displayFile+(ln?' · 第 '+ln.number+' 行'+(d.at==null?'':'，第 '+(col+1)+' 列'):d.line?' · 第 '+d.line+' 行':'')
      const origin=d.kind==='compile'?'LaTeX 编译':'快速预览'
      label.append(el('span','tp-source',origin),el('span','tp-location',location))
      if(rows.length>1){
        const shift=(n:number)=>{index=(index+rows.length+n)%rows.length;draw();block.scrollIntoView({block:'nearest'})}
        const prev=button('‹',()=>shift(-1)),next=button('›',()=>shift(1))
        prev.title='上一处';next.title='下一处'
        label.append(prev,el('span','tp-count',(index+1)+' / '+rows.length),next)
      }
      block.replaceChildren(el('strong','',name),label)
      let excerpt=''
      if(ln){
        const start=Math.max(0,col-48),end=Math.min(ln.length,start+158)
        excerpt=(start?'…':'')+ln.text.slice(start,end)+(end<ln.length?'…':'')
        const code=el('code')
        const pos=col-start+(start?1:0)
        const len=excerpt.slice(pos).match(/^\\[A-Za-z@]+\*?(?:\{[^{}]{1,64}\})?/)?.[0].length||1
        width=len
        code.append(excerpt.slice(0,pos),el('mark','',excerpt.slice(pos,pos+len)),excerpt.slice(pos+len))
        if(excerpt.trim())block.append(code)
      }
      block.append(el('p','',hint))
      if(d.kind==='compile')block.append(el('div','tp-raw',d.key))
      const actions=el('div','tp-actions')
      if(ln){
        const go=()=>{dialog.close();jump(d,at,Math.min(ln.to,at+width))}
        actions.append(button('跳转至源码',go))
        for(const target of block.querySelectorAll<HTMLElement>('strong,code,.tp-location')){
          target.title='跳转至源码'
          target.style.cursor='pointer'
          target.onclick=()=>{if(window.getSelection()?.isCollapsed!==false)go()}
        }
      }
      if(document.querySelector('#agent-toggle:not([hidden])')){
        const ask=button('询问 Codex',()=>{
          const prompt=['请分析这条 LaTeX 诊断，判断是否需要处理并给出最小修改建议，先不要修改文件。',
            origin+' · '+location,name,d.kind==='compile'?d.key:'',excerpt?'相关源码：\n'+excerpt:''].filter(Boolean).join('\n')
          dialog.close()
          window.dispatchEvent(new CustomEvent('tex-diagnostic-question',{detail:prompt}))
        })
        ask.title='将诊断和源码片段填入侧栏，确认后发送'
        actions.append(ask)
      }
      block.append(actions)
    }
    draw()
    return block
  }
  for(const level of ['error','warning','layout','internal'] as const){
    const rows=groups.filter(g=>g[0].level===level)
    if(!rows.length)continue
    const section=el('details',level)
    const summary=el('summary','',levels[level]+' · '+rows.length)
    section.append(summary)
    const render=()=>{
      if(!section.open||section.childElementCount>1)return
      let i=0
      const more=button('显示更多',()=>{
        more.remove()
        for(const g of rows.slice(i,i+40))section.append(card(g))
        i+=40
        if(i<rows.length)section.append(more)
      })
      more.click()
    }
    section.ontoggle=render
    section.open=level==='error'||level==='warning'
    render()
    list.append(section)
  }
  dialog.onclose=()=>dialog.remove()
  document.body.append(dialog)
  dialog.showModal()
}

