import {all,parseXml} from './archive'
import {openSpine} from './epub'

// Use the same static, allowlisted content builder as EPUB. No script, style,
// arbitrary link or remote resource is ever attached to the live document.
export function openXhtml(data:Uint8Array,page:HTMLElement,id:string){
  if(data.byteLength>16*1024*1024)throw Error('XHTML 文档过大。')
  const xml=parseXml(new TextDecoder('utf-8',{fatal:true}).decode(data))
  const body=all(xml,'body')[0]
  if(xml.documentElement.localName!=='html'||!body)throw Error('未找到 XHTML 正文。')
  const path='article.xhtml'
  const title=all(xml,'title')[0]?.textContent?.trim()||all(body,'h1')[0]?.textContent?.trim()||'XHTML'
  const links=Array.from(body.querySelectorAll('h1,h2,h3,h4,h5,h6')).map((node,i)=>{
    const hash=node.id||('mdtex-section-'+i)
    node.setAttribute('id',hash)
    return {hash,path,label:(node.textContent||'').trim().slice(0,160),depth:Number(node.localName[1])-1}
  })
  const images=new Map<string,string>()
  for(const node of all(body,'img')){
    const src=node.getAttribute('src')||''
    if(src.length>5*1024*1024||!/^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(src))continue
    const name='img'+images.size
    images.set(name,src)
    node.setAttribute('src',name)
  }
  const reader=openSpine(page,id,0,{spine:[path],links,chapterXml:()=>xml,
    image:key=>images.get(key)||'',transient:()=>'',title,author:''})
  return {reader,dispose(){images.clear()},format:'XHTML'}
}
