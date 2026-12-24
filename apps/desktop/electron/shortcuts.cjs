const commands=require('./commands.json')
// Portable shortcuts use Mod for Command on macOS or Control elsewhere. Do not
// remap OS, clipboard, completion, print, history or text formatting bindings.
const protectedKeys=new Set(['Mod+P','Mod+Shift+P','Mod+Shift+V','Mod+Shift+Z','Mod+Shift+T','Mod+Alt+E','Mod+Tab','Mod+Shift+Tab','Mod+Enter','Mod+G','Mod+Alt+Q','Alt+F4','Mod+Shift+Q'])
function shortcuts(input) {
  const keys={}
  if(!input||typeof input!=='object'||Array.isArray(input))return keys
  const taken=new Set(commands.flatMap(c=>[c.mac,c.key]).filter(Boolean))
  for(const {id,key,mac} of commands){
    const v=input[id]
    if(typeof v!=='string'||!v||v.length>32||v===key||mac||protectedKeys.has(v)||taken.has(v))continue
    if(!/^(?:Mod\+(?:Alt\+)?Shift\+[A-Z]|Mod\+Alt\+[A-Z]|(?:Shift\+)?F(?:[1-46-9]|1[0-2]))$/.test(v))continue
    keys[id]=v
    taken.add(v)
  }
  return keys
}
module.exports={shortcuts}
