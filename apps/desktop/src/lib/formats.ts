import formats from '../../electron/formats.json'

export const extensions=formats.flatMap(format=>format.extensions.map(s=>'.'+s))
const kinds=new Map(formats.flatMap(format=>format.extensions.map(s=>[s,format] as const)))
export const formatOf=(suffix:string)=>kinds.get(suffix.toLowerCase())
export function isReader(path:string){
  const name=path.toLowerCase()
  return formats.some(d=>d.engine==='reader'&&d.extensions.some(ext=>name.endsWith('.'+ext)))
}
