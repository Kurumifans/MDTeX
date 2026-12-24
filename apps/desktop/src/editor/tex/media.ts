import { epsBitmap } from './eps'
type Asset = { bytes: Uint8Array; type: string }
const api = (window as unknown as { nativeTex?: { image: (key: string) => Promise<Asset | null> } }).nativeTex
// Token creation is synchronous. Only the print pass collects the asynchronous
// media work it started. Normal editing never waits for off-screen figures.
let batch: Promise<unknown>[] | undefined
export function collectPrintAssets(render: () => void) {
  const tasks: Promise<unknown>[] = []
  batch = tasks
  try { render() } finally { batch = undefined }
  return Promise.all(tasks)
}
export function trackAsset(task: Promise<unknown>) {
  batch?.push(task)
}
export function graphic(
  node: HTMLElement,
  key: string,
  options?: import('../../tex/semantics/layout').Graphic,
) {
  if (options?.width) node.style.width = options.width
  if (options?.height) node.style.height = options.height
  if (options?.scale) node.style.zoom = String(options.scale)
  if (options?.angle) {
    node.style.rotate = -options.angle + 'deg'
    if (options.origin)
      node.style.transformOrigin = [
        options.origin.includes('l') ? 'left' : options.origin.includes('r') ? 'right' : 'center',
        options.origin.includes('t') ? 'top' : options.origin.includes('b') ? 'bottom' : 'center',
      ].join(' ')
  }
  if (options?.height || options?.width) node.classList.add(options.keep ? 'graphic-fit' : 'graphic-sized')
  if (options?.trim) {
    const [l, b, r, t] = options.trim
    node.style.clipPath = options.viewport
      ? 'inset(calc(100% - ' + t + ') calc(100% - ' + r + ') ' + b + ' ' + l + ')'
      : 'inset(' + [t, r, b, l].join(' ') + ')'
  }
  const status = document.createElement('span')
  status.textContent = '图片 · ' + key
  node.append(status)
  if (!api) return
  const printing = !!batch
  trackAsset(api
    .image(key)
    .then(async (asset) => {
      if (!asset || !node.isConnected) return
      if (asset.type === 'application/postscript') {
        try {
          status.replaceChildren(epsBitmap(asset.bytes))
        } catch {
          status.textContent = 'EPS · ' + key
        }
        return
      }
      const blob = new Blob([new Uint8Array(asset.bytes)], { type: asset.type })
      if (printing && asset.type !== 'application/pdf') {
        const image = document.createElement('img')
        image.alt = key
        image.src = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(String(reader.result))
          reader.onerror = () => reject(reader.error)
          reader.readAsDataURL(blob)
        })
        status.replaceChildren(image)
        return
      }
      const url = URL.createObjectURL(blob)
      if (asset.type === 'application/pdf') {
        try {
          const { hydratePdfFigurePreviews } = await import('../../lib/pdfFigurePreview')
          if (!node.isConnected) {
            URL.revokeObjectURL(url)
            return
          }
          status.className = 'mdtex-pdf-preview'
          status.dataset.pdfSrc = url
          status.dataset.pdfTitle = key
          status.dataset.pdfPage = String(options?.page ?? 1)
          status.dataset.pdfFull = 'true'
          // PDF dimensions are in points. Apply absolute trim before scaling,
          // otherwise a narrow minipage can be clipped away entirely.
          if (options?.trim && !options.viewport && options.trim.every(v=>/^-?[\d.]+(?:pt|cm|mm|in|px)$/.test(v))) {
            const units: Record<string,number>={pt:1,cm:72/2.54,mm:72/25.4,in:72,px:0.75}
            status.dataset.pdfTrim=options.trim.map(v=>parseFloat(v)*units[v.slice(-2)]).join(',')
            node.style.clipPath=''
          }
          await hydratePdfFigurePreviews({ root: node, documentPath: null })
          // The loader owns the object URL until the page has been decoded.
        } catch {
          URL.revokeObjectURL(url)
          status.textContent = '无法显示 PDF · ' + key
        }
      } else {
        const image = document.createElement('img')
        image.alt = key
        image.onload = () => URL.revokeObjectURL(url)
        image.onerror = () => {
          URL.revokeObjectURL(url)
          status.textContent = '无法显示 · ' + key
        }
        image.src = url
        status.replaceChildren(image)
      }
    })
    .catch(() => {
      status.textContent = '无法读取 · ' + key
    }))
}
