// Run npm ci and npm run build in scripts/icons. Only needed after editing the SVG.
const fs = require('node:fs')
const path = require('node:path')
const { Resvg } = require('@resvg/resvg-js')
const { PNG } = require('pngjs')
const project = path.resolve(__dirname, '../..')
const assets = path.join(project, 'apps/desktop/public')
const write = (file, bytes) => fs.writeFileSync(path.join(assets, file), bytes)
const original = fs.readFileSync(path.join(assets, 'app-icon.svg'), 'utf8')

// Snap the outer page edges and widen the pen slit on low-resolution displays.
function artwork(size) {
  if (size > 32) return original
  const split = size <= 20 ? 3.1 : 2.5
  const r = size <= 20 ? 6.1 : 5.6
  const inset = Math.round((size * 22) / 128)
  const scale = (64 - (inset * 128) / size) / 42
  const tileScale = ((size - (size >= 24 ? 2 : 0)) * 128) / (size * 120)
  const transform = (s) => `transform="translate(64 64) scale(${s}) translate(-64 -64)"`
  return original
    .replace('<path fill="url', `<path ${transform(tileScale)} fill="url`)
    .replace('<path fill="#fff"', `<path ${transform(scale)} fill="#fff"`)
    .replace('66 61V76A5 5 0 1 1 62 76V61', `${64 + split} 60V76A${r} ${r} 0 1 1 ${64 - split} 76V60`)
}
function raster(size, svg = artwork(size)) {
  const aa = size <= 256 ? 4 : 2
  const render = new Resvg(svg, {
    fitTo: { mode: 'width', value: size * aa },
    font: { loadSystemFonts: false },
  }).render()
  const pixels = render.pixels // premultiplied RGBA
  const out = new PNG({ width: size, height: size })
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let red = 0,
        green = 0,
        blue = 0,
        alpha = 0
      for (let j = 0; j < aa; j++)
        for (let i = 0; i < aa; i++) {
          const k = 4 * ((y * aa + j) * size * aa + x * aa + i)
          red += pixels[k]
          green += pixels[k + 1]
          blue += pixels[k + 2]
          alpha += pixels[k + 3]
        }
      if (!alpha) continue
      const start = (y * size + x) * 4
      out.data[start] = Math.min(255, Math.round((255 * red) / alpha))
      out.data[start + 1] = Math.min(255, Math.round((255 * green) / alpha))
      out.data[start + 2] = Math.min(255, Math.round((255 * blue) / alpha))
      out.data[start + 3] = Math.round(alpha / (aa * aa))
    }
  return PNG.sync.write(out)
}
function ico(images) {
  const header = Buffer.alloc(6 + images.length * 16)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)
  let offset = header.length
  for (const [i, [size, bytes]] of images.entries()) {
    const row = 6 + 16 * i
    header[row] = header[row + 1] = size === 256 ? 0 : size
    header.writeUInt16LE(1, row + 4)
    header.writeUInt16LE(32, row + 6)
    header.writeUInt32LE(bytes.length, row + 8)
    header.writeUInt32LE(offset, row + 12)
    offset += bytes.length
  }
  return Buffer.concat([header, ...images.map(([, buf]) => buf)])
}
const sizes = [16, 20, 24, 28, 30, 32, 36, 40, 44, 48, 56, 60, 64, 72, 80, 96, 128, 256, 512, 1024]
const bitmaps = new Map(sizes.map((size) => [size, raster(size)]))
for (const size of [16, 20, 24, 32, 40, 48, 64, 128, 256, 512, 1024])
  write('app-icon-' + size + '.png', bitmaps.get(size))
write('app-icon-source.png', bitmaps.get(1024))
write('app-icon.png', bitmaps.get(512))
write('favicon.png', bitmaps.get(64))
write('favicon.svg', original)
const icon = ico([...bitmaps].filter(([size]) => size <= 256))
write('app-icon.ico', icon)
fs.writeFileSync(path.join(project, 'launcher-src/app.ico'), icon)

const { sheet, formats } = require('./files.cjs')
fs.mkdirSync(path.join(assets, 'formats'), { recursive: true })
for (const ext of Object.keys(formats)) {
  const images = sizes.filter(size=>size<=256).map(size=>[size,raster(size,sheet(ext,size))])
  write('formats/'+ext+'.ico', ico(images))
  write('formats/'+ext+'.svg',sheet(ext,24))
}
