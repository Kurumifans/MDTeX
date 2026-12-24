import {btn,el,frame,request,tr,type Tab} from './ui'
type Mark={prefix?:string;suffix?:string;id:string;task:string;line:number;before:string;insert:string}
type Review={rows:Mark[];accepted:Mark[];version:string;changed:string[]}
type Document=Tab&{manual?:boolean;version?:string;review?:Review}
type Result={ok:boolean;name:string;note:string}

export function closePlan(rows:Document[]){
  const ui=frame(tr('关闭前检查修改','Review changes before closing'),'wb-close')
  return new Promise<{discard?:string[];review?:string}>(resolve=>{
    const choices=new Map<string,HTMLSelectElement>()
    const finish=(result:{discard?:string[];review?:string})=>{resolve(result);ui.close()}
    const go=btn(tr('继续','Continue'),()=>{
      const discard=[...choices].filter(([,select])=>select.value==='discard').map(([key])=>key)
      if(discard.length&&!go.dataset.confirm){
        go.dataset.confirm='yes'
        ui.warn(tr('将放弃 '+discard.length+' 份未保存草稿。再次确认后才会关闭。','Discard '+discard.length+' drafts? Confirm to close.'))
        go.textContent=tr('确认并关闭','Confirm and close')
        return
      }
      finish({discard})
    },'primary')
    const check=()=>{
      go.disabled=[...choices.values()].some(el=>el.value==='keep')
      delete go.dataset.confirm
      go.textContent=tr('继续','Continue')
      ui.note.textContent=''
    }
    for(const doc of rows){
      const row=el('div','wb-row wb-section')
      row.append(el('span','grow wb-title',doc.name))
      const select=el('select')
      select.setAttribute('aria-label',doc.name)
      if(!doc.reason)select.add(new Option(tr('保存','Save'),'save'))
      select.add(new Option(tr('返回工作区','Go back'),'keep'))
      select.add(new Option(tr('放弃草稿','Discard draft'),'discard'))
      choices.set(doc.key,select)
      select.onchange=check
      if(doc.reason)row.append(btn(doc.reason+' ›',()=>finish({review:doc.key}),'link'))
      row.append(select)
      ui.body.append(row)
    }
    ui.footer.append(btn(tr('取消','Cancel'),ui.close),go)
    ui.box.addEventListener('close',()=>resolve({}),{once:true})
    check()
  })
}

export function changes(focus?:string){
  const ui=frame(tr('文稿修改','Document changes'))
  const {body,footer,guard,close,warn}=ui
  const checked=new Map<string,string>()
  const label=(a:'accept'|'reject'|'undo')=>a==='accept'?tr('接受','Accept'):a==='reject'?tr('拒绝','Reject'):tr('撤销本次任务','Undo task')
  const back=()=>void guard(refresh)
  async function compare(doc:Document){
    const data=await request<{before:string;after:string;line:number;word:boolean;version:string;equal:boolean;clipped:boolean}>({op:'compare',key:doc.key})
    body.replaceChildren(el('div','wb-title',doc.name),el('div','muted',data.equal?tr('正文相同，文件结构或格式可能有变化','Same text, file structure may differ'):tr('从第 '+data.line+' 行开始有差异','First change at line '+data.line)))
    if(data.word||data.clipped)body.append(el('div','muted',tr('仅比较正文节选','Text excerpt only')))
    for(const [title,value] of [[tr('磁盘版本','On disk'),data.before],[tr('当前草稿','Draft'),data.after]])
      body.append(el('strong','',title),el('pre','wb-detail',value||'∅'))
    footer.replaceChildren(btn(tr('返回','Back'),back))
    if(doc.conflict){
      const resolve=(mode:'copy'|'reload')=>void guard(async()=>{
        await request({op:'conflict',mode,key:doc.key,version:data.version})
        close()
      })
      const copy=btn(tr('另存为…','Save as…'),()=>resolve('copy'))
      copy.disabled=!!doc.pending
      if(copy.disabled)copy.title=tr('请先逐处审阅','Finish review first')
      footer.append(btn(tr('重新读取磁盘版…','Reload from disk…'),()=>resolve('reload'),'danger'),copy)
    }
  }
  const run=(fn:()=>unknown)=>()=>void guard(fn)
  async function batch(action:'accept'|'reject'|'undo'|'save',targets:{key:string;version:string}[],task?:string){
    const results=await request<Result[]>({op:'batch',action,targets,task})
    warn(results.map(r=>(r.ok?'✓ ':'! ')+r.name+' · '+r.note).join('\n'))
    checked.clear()
    await refresh()
  }
  async function refresh(){
    const docs=await request<Document[]>({op:'reviews'})
    const top=body.scrollTop
    body.replaceChildren()
    footer.replaceChildren()
    if(!docs.length){body.append(el('div','muted',tr('没有待处理的修改','No changes to review')));return}
    const tasks=new Set(docs.flatMap(d=>d.review?[...d.review.rows,...d.review.accepted].map(r=>r.task):[]))
    let seq=0
    for(const task of tasks){
      const files=docs.filter(d=>d.review&&[...d.review.rows,...d.review.accepted].some(r=>r.task===task))
      const count=files.reduce((n,d)=>n+d.review!.rows.filter(r=>r.task===task).length,0)
      const group=el('section','wb-section'),title=el('div','wb-row wrap')
      seq++
      title.append(el('strong','grow',tr('任务 '+seq+' · '+files.length+' 份文稿 · '+count+' 处待审阅','Task '+seq+' · '+files.length+' files · '+count+' pending')))
      for(const action of ['accept','reject','undo'] as const){
        const items=files.filter(d=>action==='undo'||d.review!.rows.some(r=>r.task===task))
        if(!items.length)continue
        title.append(btn((action==='undo'?'':tr('全部',''))+label(action)+(action==='undo'?'':tr('',' all')),
          run(()=>batch(action,items.map(d=>({key:d.key,version:d.review!.version})),task)),action==='accept'?'link':''))
      }
      group.append(title)
      for(const doc of files){
        const {rows,version}=doc.review!
        const heading=el('div','muted',doc.name)
        heading.title=doc.file||doc.name
        group.append(heading)
        for(const mark of rows.filter(r=>r.task===task)){
          const decide=(action:'jump'|'accept'|'reject')=>run(async()=>{
            await request({op:'decision',key:doc.key,id:mark.id,action,task,version})
            if(action==='jump')close()
            else await refresh()
          })
          const row=el('div','wb-item')
          const jump=btn('',decide('jump'))
          const context=el('div','wb-context')
          context.append(mark.prefix??'',el('del','',mark.before||'∅'),' ',el('ins','',mark.insert||'∅'),mark.suffix??'')
          jump.append(el('small','',tr('第 '+mark.line+' 行','Line '+mark.line)),context)
          jump.title=tr('跳转至修改处','Go to change')
          row.append(jump)
          for(const action of ['reject','accept'] as const){
            const button=btn(label(action),decide(action),action==='accept'?'link':'')
            button.disabled=!!doc.locked
            row.append(button)
          }
          group.append(row)
        }
      }
      body.append(group)
    }
    const save=btn('',run(()=>batch('save',[...checked].map(([key,version])=>({key,version})))),'primary')
    const count=()=>{save.textContent=tr('保存选中 ('+checked.size+')','Save selected ('+checked.size+')');save.disabled=!checked.size}
    const section=el('section','wb-section')
    section.append(el('strong','',tr('保存整份草稿','Save entire draft')),el('div','muted',tr('包括手动编辑。接受建议后仍需单独保存。','Includes manual edits. Accepting a change does not save the file.')))
    for(const [key,rev] of checked)if(!docs.some(d=>d.key===key&&d.version===rev))checked.delete(key)
    for(const doc of docs){
      const row=el('div','wb-row')
      const choice=el('label','grow wb-check')
      const box=el('input')
      box.type='checkbox'
      box.checked=checked.has(doc.key)
      box.disabled=!doc.version
      box.onchange=()=>{if(box.checked)checked.set(doc.key,doc.version!);else checked.delete(doc.key);count()}
      choice.append(box,doc.name)
      choice.title=doc.file||doc.name
      row.append(choice)
      const edited=doc.review?.changed.length??0
      if(edited||doc.manual)row.append(el('small','',edited?tr('手工改写 '+edited+' 处','Manually changed '+edited):tr('含原有编辑','Pre-existing edits')))
      if(doc.reason)row.append(el('small','',doc.reason))
      if(doc.file)row.append(btn(doc.conflict?tr('磁盘冲突 ›','Conflict ›'):tr('比较','Compare'),run(()=>compare(doc)),doc.conflict?'danger':'link'))
      if(focus===doc.key)row.dataset.focus='true'
      section.append(row)
    }
    body.append(section)
    count()
    if(tasks.size)footer.append(btn(tr('下一处','Next change'),()=>{close();window.desk?.send('nextReview')}))
    footer.append(btn(tr('刷新','Refresh'),back),save)
    body.scrollTop=top
    if(focus){body.querySelector<HTMLElement>('[data-focus]')?.scrollIntoView({block:'nearest'});focus=undefined}
  }
  void guard(refresh)
}
