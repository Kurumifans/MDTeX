'use strict'
// In-memory history stores locations, never source text. Stale or closed
// document IDs are skipped, even if a new document reuses its former title.
function navigation({tabs,current,activate,restore,render}) {
  const past=[],future=[]
  const entry=(item,pos)=>item&&({key:item.key,file:item.file,position:pos??item.position})
  const live=e=>e&&tabs.get(e.key)?.file===e.file&&!!tabs.get(e.key)
  const equal=(a,b)=>a&&b&&a.key===b.key&&a.position?.chapter===b.position?.chapter&&
    a.position?.cursor===b.position?.cursor&&a.position?.anchor?.from===b.position?.anchor?.from&&
    Math.abs((a.position?.top||0)-(b.position?.top||0))<2
  function add(stack,e){
    if(!e||equal(stack.at(-1),e))return
    stack.push(e)
    if(stack.length>96)stack.shift()
  }
  function push(item,target,position){
    if(!item||!target)return
    add(past,entry(item,position))
    future.length=0
    render()
  }
  function flags(){return {canBack:past.some(live),canForward:future.some(live)}}
  async function move(forward=false){
    const from=forward?future:past,to=forward?past:future
    const here=entry(current())
    while(from.length){
      const e=from.pop()
      if(!live(e)||equal(here,e))continue
      const item=tabs.get(e.key)
      try{
        if(item!==current())await activate(item)
        if(current()!==item)throw Error('无法切换至目标文稿')
        if(e.position)await restore(item,e.position)
      }catch(err){from.push(e);throw err}
      add(to,here)
      render()
      return true
    }
    render()
    return false
  }
  return {push,move,flags}
}
module.exports={navigation}
