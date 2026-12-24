import {commands,caption,defaultKey,binding,describeKey,present,mac} from '../lib/commands'
import {preferences,changePreferences} from '../lib/preferences'
import {el,btn,tr} from './ui'
export function shortcuts(dialog:HTMLDialogElement){
  const list=dialog.querySelector<HTMLElement>('.shortcut-list')!
  const filter=dialog.querySelector<HTMLInputElement>('.key-filter')!
  const keys=()=>preferences().keys??{}
  const reset=btn(tr('恢复快捷键默认值','Restore default bindings'),()=>{
    changePreferences({keys:{}})
    paint()
  },'pref-link')
  const message=el('small','key-message')
  message.setAttribute('role','status')
  function paint(){
    list.replaceChildren(message)
    for(const c of commands){
      const row=el('div','pref-row')
      const label=el('span','',caption(c))
      row.append(label)
      const text=present(binding(c))||tr('未设置','Unassigned')
      if(c.mac)row.append(el('kbd','',text))
      else{
        const button=btn(text,()=>{
          const before=button.textContent
          button.textContent=tr('按下组合键…','Press keys…')
          message.textContent=tr('使用 '+(mac?'⌘':'Ctrl')+' + Shift 或 Alt + 字母，或功能键。Esc 取消，退格还原。','Use Mod + Shift or Alt + letter, or a function key. Esc cancels, Backspace resets.')
          button.onblur=()=>{button.onkeydown=null;button.textContent=before;message.textContent=''}
          button.onkeydown=e=>{
            e.preventDefault()
            e.stopPropagation()
            if(e.repeat||e.isComposing||e.keyCode===229)return
            if(e.key==='Escape'){button.blur();return}
            const key=describeKey(e)
            if(!key)return
            const next={...keys()}
            if(key==='Backspace'||key===defaultKey(c))delete next[c.id]
            else {
              const other=commands.find(d=>d!==c&&(binding(d)===key||d.key===key||d.mac===key))
              if(other){message.textContent='已由「'+caption(other)+'」使用';return}
              next[c.id]=key
            }
            changePreferences({keys:next})
            if(keys()[c.id]!==next[c.id]){message.textContent=tr('组合键不可用，请换一个。','Shortcut is unavailable.');return}
            button.blur()
            paint()
            list.querySelector<HTMLButtonElement>('[data-key="'+c.id+'"]')?.focus()
          }
        },'key-change')
        button.dataset.key=c.id
        button.setAttribute('aria-label',caption(c)+' · '+text)
        button.title=tr('点击修改快捷键','Edit shortcut')
        row.append(button)
      }
      list.append(row)
    }
    for(const [text,combo] of [['打印','Mod+P'],['导出 PDF','Mod+Shift+P'],['编译校对','Mod+Enter'],['手动补全','Mod+Space / Alt+/'],['接受候选','Enter / Tab'],['切换模板参数','Tab / Shift+Tab']]){
      const row=el('div','pref-row',text);row.append(el('kbd','',present(combo)));list.append(row)
    }
    list.append(reset)
    filter.dispatchEvent(new Event('input'))
  }
  paint()
}
