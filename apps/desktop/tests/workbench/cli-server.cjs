'use strict'
const http=require('node:http')
const fs=require('node:fs')
const path=require('node:path')
const secret='fixture-only-fake-value'
async function server(answer){
  const records=[]
  const svc=http.createServer(async(req,res)=>{
    let b=''
    for await(const c of req)b+=c
    const send=(tag,data)=>res.write((tag?'event: '+tag+'\n':'')+'data: '+JSON.stringify(data)+'\n\n')
    if(!/\/messages(?:\?|$)|\/chat\/completions/.test(req.url)){
      res.writeHead(404);res.end('{}');return
    }
    const q=JSON.parse(b)
    const t=q.messages.at(-1).content
    const text=typeof t==='string'?t:t.map(x=>x.text).join('\n')
    const value=answer(text)
    records.push({request:req.url,model:q.model,stream:q.stream,tools:q.tools?.length||0,auth:[secret,'Bearer '+secret].includes(req.headers['x-api-key']||req.headers.authorization),promptLength:text.length})
    const claude=req.url.includes('messages')
    const model=q.model
    const parts=[value.slice(0,8),value.slice(8)]
    res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'})
    if(claude){
      const msg={id:'msg_1234567',type:'message',role:'assistant',model,content:[],stop_reason:null,stop_sequence:null,usage:{input_tokens:10,output_tokens:1}}
      send('message_start',{type:'message_start',message:msg})
      send('content_block_start',{type:'content_block_start',index:0,content_block:{type:'text',text:''}})
      for(const text of parts){send('content_block_delta',{type:'content_block_delta',index:0,delta:{type:'text_delta',text}});await new Promise(r=>setTimeout(r,80))}
      send('content_block_stop',{type:'content_block_stop',index:0})
      send('message_delta',{type:'message_delta',delta:{stop_reason:'end_turn',stop_sequence:null},usage:{output_tokens:16}})
      send('message_stop',{type:'message_stop'})
    }else{
      const chunk={id:'chatcmpl-1234',object:'chat.completion.chunk',created:Math.round(Date.now()/1000),model}
      for(const text of parts){
        send(null,{...chunk,choices:[{index:0,delta:{role:'assistant',content:text},finish_reason:null}]})
        await new Promise(r=>setTimeout(r,80))
      }
      send(null,{...chunk,choices:[{index:0,delta:{},finish_reason:'stop'}]})
      res.write('data: [DONE]\n\n')
    }
    res.end()
  })
  await new Promise((ok,fail)=>svc.once('error',fail).listen(0,'127.0.0.1',ok))
  return {url:'http://127.0.0.1:'+svc.address().port,records,close(){svc.closeAllConnections();svc.close()}}
}
function setup(p,dir){
  if(!process.env.MDTEX_TEST_TOOLS)return
  const modules=path.join(process.env.MDTEX_TEST_TOOLS,'node_modules')
  p.configure(dir)
  p.choose('pi',path.join(modules,'@earendil-works','pi-coding-agent','dist','bundle','cli.js'))
  p.choose('claude',path.join(modules,'@anthropic-ai','claude-code-win32-x64','claude.exe'))
}
module.exports={server,setup,secret}
