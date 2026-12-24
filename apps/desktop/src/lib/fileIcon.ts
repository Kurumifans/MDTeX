import {formatOf} from './formats'
export function fileIcon(type: string) {
  const image = document.createElement('img')
  const d=formatOf(type)
  const ext = type === 'markdown' ? 'md' : d?.engine==='reader'&&!d.edit ? 'epub' : type
  const format = ['md', 'tex', 'txt', 'docx', 'epub'].includes(ext) ? ext : 'txt'
  image.src = './formats/' + format + '.svg'
  image.alt = ''
  image.width = image.height = 18
  image.draggable = false
  return image
}
