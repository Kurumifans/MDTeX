// File silhouettes share the app gradient direction. At small sizes use the full
// sheet for one strong symbol, not a scaled-down label.
const formats = {
  md: ['965CFA', '743CE5', '5120B7', 'M57 36L49 80M79 36L71 80M45 50H86M42 66H83'],
  txt: ['14BBA7', '009582', '016868', 'M43 43H85M43 58H85M43 73H70'],
  docx: ['309FFF', '196BED', '1F39B6', 'M38 39L50 77L64 45L78 77L90 39'],
  epub: [
    'FF993B',
    'F06422',
    'BA3717',
    'M64 78C57 72 49 70 40 70V39Q55 39 64 47Q73 39 88 39V70C79 70 71 72 64 78ZM64 48V76',
  ],
  tex: ['F4508F', 'DB2462', 'A11752', 'M81 37C74 32 68 35 67 44L61 72C60 81 54 84 47 79M53 58H75'],
}
// Monoline capitals on a 10 x 14 unit grid. No system font dependencies.
const capitals = {
  M: 'M0 14V0L5 8 10 0V14',
  D: 'M0 0V14H4Q10 14 10 7Q10 0 4 0Z',
  T: 'M0 0H10M5 0V14',
  X: 'M0 0L10 14M0 14L10 0',
  E: 'M10 0H0V14H10M0 7H8',
  P: 'M0 14V0H5Q10 0 10 4Q10 8 5 8H0',
  U: 'M0 0V9Q0 14 5 14Q10 14 10 9V0',
  B: 'M0 0V14H5Q10 14 10 10.5Q10 7 5 7H0H5Q9 7 9 3.5Q9 0 5 0Z',
  O: 'M5 0Q10 0 10 7Q10 14 5 14Q0 14 0 7Q0 0 5 0Z',
  C: 'M10 2C7 -2 0 -1 0 7C0 15 7 16 10 12',
}
function signature(ext) {
  const scale = 0.9
  const start = 64 - (scale * (ext.length * 16 - 6)) / 2
  return `<g transform="translate(${start} 94) scale(${scale})" stroke-width="2.5">${Array.from(ext.toUpperCase(), (c, i) => `<path transform="translate(${16 * i} 0)" d="${capitals[c]}"/>`).join('')}</g>`
}
function sheet(ext, size) {
  const [top, mid, low, glyph] = formats[ext]
  const small = size < 48
  const scale = small ? 1.24 : 1
  const weight = ext === 'epub' ? (size <= 20 ? 6.2 : 5.6) : size <= 20 ? 9 : 8
  return `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">
 <defs>
  <linearGradient id="sheet" x1="16%" y1="0%" x2="92%" y2="100%">
   <stop stop-color="#${top}"/><stop offset=".54" stop-color="#${mid}"/><stop offset="1" stop-color="#${low}"/>
  </linearGradient>
 </defs>
 <path fill="url(#sheet)" d="M33 4H83Q87 4 90 7L109 26Q112 29 112 33V107Q112 124 95 124H33Q16 124 16 107V21Q16 4 33 4Z"/>
 <path fill="#fff" fill-opacity=".64" d="M85 4.25Q87.5 4.5 90 7L109 26Q111.5 28.5 111.75 31H96Q85 31 85 20Z"/>
 <g fill="none" stroke="#fff" stroke-linecap="round" stroke-linejoin="round">
  <path transform="translate(64 ${small ? 68 : 60}) scale(${scale}) translate(-64 -58)" stroke-width="${weight}" d="${glyph}"/>
  ${small ? '' : signature(ext)}
 </g>
</svg>`
}
module.exports = { sheet, formats }
