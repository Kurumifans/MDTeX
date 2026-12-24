import type { CSSProperties } from 'react'

export type AppIconName =
  | 'document' | 'chevron-right' | 'chevron-down' | 'close' | 'plus' | 'source' | 'writing' | 'reading'
  | 'sun' | 'moon' | 'globe' | 'save' | 'save-as' | 'folder' | 'minimize' | 'maximize' | 'restore'
  | 'file-plus' | 'tex' | 'demo' | 'export' | 'print' | 'close-others' | 'undo' | 'redo'
  | 'cut' | 'copy' | 'paste' | 'select-all' | 'link' | 'paragraph' | 'heading' | 'quote'
  | 'bullet-list' | 'ordered-list' | 'task-list' | 'image' | 'table' | 'formula' | 'citation'
  | 'xref' | 'rule' | 'view' | 'info' | 'check' | 'bold' | 'italic'

const ICON_PATHS: Record<AppIconName, string> = {
  document: 'M6 3h8l4 4v14H6V3Z M14 3v5h4 M9 12h6 M9 16h6',
  'chevron-right': 'M9 6l6 6-6 6',
  'chevron-down': 'm8 10 4 4 4-4',
  close: 'm6 6 12 12 M18 6 6 18',
  plus: 'M12 5v14 M5 12h14',
  source: 'm8 7-5 5 5 5 M16 7l5 5-5 5 M14 4l-4 16',
  writing: 'm15 4 5 5 M4 20l4-1 12-12a2.2 2.2 0 0 0-4-4L4 15v5Z',
  reading: 'M3 5c3-1 6-1 9 1 3-2 6-2 9-1v15c-3-1-6-1-9 1-3-2-6-2-9-1V5Z M12 6v15',
  sun: 'M12 3V1 M12 23v-2 M3 12H1 M23 12h-2 M5.6 5.6 4.2 4.2 M19.8 19.8l-1.4-1.4 M5.6 18.4l-1.4 1.4 M19.8 4.2l-1.4 1.4 M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  moon: 'M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5a8.5 8.5 0 1 0 10.7 10.7Z',
  globe: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z M3 12h18 M12 3c5 5 5 13 0 18-5-5-5-13 0-18Z',
  save: 'M4 3h13l4 4v14H4V3Z M8 3v6h9V3 M8 21v-8h9v8',
  'save-as': 'M4 3h13l4 4v5 M4 3v18h8 M8 3v6h9V3 M15 21l2.5-.5 5-5-2-2-5 5L15 21Z',
  folder: 'M3 8V5h6l2 3h10v12H3V8Z M3 11h18',
  minimize: 'M5 12h14',
  maximize: 'M5 5h14v14H5V5Z',
  restore: 'M8 8V4h12v12h-4 M4 8h12v12H4V8Z',
  'file-plus': 'M6 3h8l4 4v4 M6 3v18h6 M14 3v5h4 M18 14v8 M14 18h8',
  tex: 'M3 5h10 M8 5v14 M16 12l5 7 M21 12l-5 7',
  demo: 'M4 4h16v16H4V4Z M8 8h8 M8 12h8 M8 16h4',
  export: 'M12 15V3 M8 7l4-4 4 4 M4 14v7h16v-7',
  print: 'M7 8V3h10v5 M7 17H3V8h18v9h-4 M7 13h10v8H7v-8Z M17 11h1',
  'close-others': 'M7 3h13v14 M4 7h12v14H4V7Z M8 12l4 4 M12 12l-4 4',
  undo: 'M8 4 3 9l5 5 M3 9h11a6 6 0 0 1 0 12',
  redo: 'm16 4 5 5-5 5 M21 9H10a6 6 0 0 0 0 12',
  cut: 'M9 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z M9 17a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z M8.5 8.5 21 21 M8.5 15.5 21 3',
  copy: 'M8 8V3h13v13h-5 M3 8h13v13H3V8Z',
  paste: 'M9 4H5v17h14V4h-4 M9 2h6v5H9V2Z M9 12h6 M9 16h6',
  'select-all': 'M8 3H3v5 M16 3h5v5 M21 16v5h-5 M8 21H3v-5 M8 8h8v8H8V8Z',
  link: 'm10 13 4-4 M8 15l-2 2a3 3 0 0 1-4-4l5-5a3 3 0 0 1 4 0 M13 16a3 3 0 0 0 4 0l5-5a3 3 0 0 0-4-4l-2 2',
  paragraph: 'M20 4H9a5 5 0 0 0 0 10h3 M12 4v17 M17 4v17',
  heading: 'M5 4v16 M19 4v16 M5 12h14',
  quote: 'M4 12h6v7H3v-7c0-4 2-7 6-7 M16 12h5v7h-7v-7c0-4 2-7 6-7',
  'bullet-list': 'M9 6h12 M9 12h12 M9 18h12 M3 6h1 M3 12h1 M3 18h1',
  'ordered-list': 'M10 6h11 M10 12h11 M10 18h11 M3 3h2v6 M3 9h4 M3 14c4-3 5 1 2 3l-2 3h4',
  'task-list': 'M10 6h11 M10 12h11 M10 18h11 M2 6l2 2 3-4 M2 16l2 2 3-4',
  image: 'M3 3h18v18H3V3Z M3 17l6-6 4 4 3-3 5 5 M16 7h.01',
  table: 'M3 3h18v18H3V3Z M3 9h18 M3 15h18 M9 3v18 M15 3v18',
  formula: 'M20 4h-4L9 20 4 10H1 M14 13l6 6 M20 13l-6 6',
  citation: 'M8 3h12v15H8 M4 6v15h12 M11 7h6 M11 11h6',
  xref: 'M14 4h6v6 M20 4 9 15 M10 5H4v15h15v-6',
  rule: 'M3 12h18',
  view: 'M3 4h18v16H3V4Z M3 9h18 M9 9v11',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z M12 11v6 M12 7h.01',
  check: 'm5 12 4 4L19 6',
  bold: 'M6 4h7a4 4 0 0 1 0 8H6V4Z M6 12h8a4 4 0 0 1 0 8H6v-8Z',
  italic: 'M10 4h9 M5 20h9 M15 4 9 20',
}

export function AppIcon({ name, size = 18, className, style }: {
  name: AppIconName
  size?: number
  className?: string
  style?: CSSProperties
}) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className={className} style={style}>
      <path d={ICON_PATHS[name]} />
    </svg>
  )
}
