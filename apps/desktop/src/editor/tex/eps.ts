import { unzlibSync } from 'fflate'

// Only decode embedded RGB bitmap tiles. No PostScript interpreter or filesystem access.
function ascii85(source: string) {
  const out = new Uint8Array(source.length * 4)
  let n = 0,
    count = 0,
    value = 0
  for (const ch of source) {
    if (/\s/.test(ch)) continue
    if (ch === 'z' && count === 0) {
      n += 4
      continue
    }
    const c = ch.charCodeAt(0) - 33
    if (c < 0 || c > 84) throw Error('Bad ASCII85')
    value = value * 85 + c
    if (++count === 5) {
      for (let i = 3; i >= 0; i--) out[n++] = value >>> (8 * i)
      value = count = 0
    }
  }
  if (count === 1) throw Error('Truncated ASCII85')
  if (count) {
    for (let i = count; i < 5; i++) value = value * 85 + 84
    for (let i = 0; i < count - 1; i++) out[n++] = value >>> (24 - i * 8)
  }
  return out.subarray(0, n)
}
export function epsBitmap(bytes: Uint8Array) {
  if (bytes.length > 8000000) throw Error('EPS size')
  const s = new TextDecoder().decode(bytes)
  const bbox = /%%BoundingBox: 0 0 (\d+) (\d+)/.exec(s)
  const tiles = s.split('%AXGBeginBitmap:')
  if (!bbox || tiles.length < 2 || tiles.length > 33) throw Error('Unsupported EPS')
  const canvas = document.createElement('canvas')
  const w = Number(bbox[1]),
    h = Number(bbox[2])
  if (!w || !h || w * h > 3000000 || w > 4000 || h > 4000) throw Error('EPS bounds')
  canvas.width = w * 2
  canvas.height = h * 2
  const ctx = canvas.getContext('2d')!
  ctx.scale(2, 2)
  let total = 0
  for (let i = 1; i < tiles.length; i++) {
    const transforms = Array.from(
      tiles[i - 1]
        .split('%AXGEndBitmap')
        .at(-1)!
        .matchAll(/\[([\d.]+) 0 0 ([\d.]+) ([\d.]+) ([\d.]+)\] CT/g),
    )
    const m = transforms[0],
      part = tiles[i]
    const data =
      /\/DeviceRGB setcolorspace[^]*?\/Height (\d+)[^]*?\/Width (\d+)\s+\/BitsPerComponent 8[^]*?\} exec\s+([^]*?)~>/.exec(
        part,
      )
    if (!data || !m || !part.includes('/FlateDecode')) throw Error('Unsupported tile')
    const x = Number(data[2]),
      y = Number(data[1])
    total += x * y
    if (total > 14000000 || x > 8192 || y > 8192 || x * y === 0) throw Error('EPS size')
    const raw = unzlibSync(ascii85(data[3]), { out: new Uint8Array(x * y * 3 + 1) })
    if (raw.length !== x * y * 3) throw Error('EPS tile size')
    const tile = document.createElement('canvas')
    tile.width = x
    tile.height = y
    const t = tile.getContext('2d')!,
      pixels = t.createImageData(x, y)
    for (let k = 0, j = 0; k < raw.length;) {
      pixels.data[j++] = raw[k++]
      pixels.data[j++] = raw[k++]
      pixels.data[j++] = raw[k++]
      pixels.data[j++] = 255
    }
    t.putImageData(pixels, 0, 0)
    ctx.drawImage(tile, Number(m[3]), Number(m[4]), x * Number(m[1]), y * Number(m[2]))
  }
  canvas.title = 'EPS · 内嵌位图预览'
  return canvas
}
