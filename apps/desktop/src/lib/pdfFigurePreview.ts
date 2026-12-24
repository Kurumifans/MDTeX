import { GlobalWorkerOptions, getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import PdfJsWorker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?worker'

const PDF_LOAD_TIMEOUT_MS = 10000
const PDF_RENDER_TIMEOUT_MS = 12000
const MAX_TRIM_SCAN_PIXELS = 4_000_000

let pdfWorkerInstance: Worker | null = null

export function ensurePdfWorker() {
  if (typeof Worker === 'undefined' || GlobalWorkerOptions.workerPort) {
    return
  }

  if (!pdfWorkerInstance) {
    pdfWorkerInstance = new PdfJsWorker()
  }

  GlobalWorkerOptions.workerPort = pdfWorkerInstance
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string) {
  let timer: number | null = null

  const timeoutPromise = new Promise<T>((_resolve, reject) => {
    timer = window.setTimeout(() => {
      reject(new Error(message))
    }, timeoutMs)
  })

  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer !== null) {
      window.clearTimeout(timer)
    }
  })
}

const PDF_PREVIEW_SIZES = new Map<string, { width: number; height: number }>()

const sizes = new Map<string, number>()
const PDF_PREVIEW_CACHE = new Map<string, Promise<string>>()

type HydratePdfFigurePreviewsOptions = {
  documentPath: string | null
  root: HTMLElement
  uiText?: {
    pdfFigureLabel: string
    pdfPreviewUnavailable: string
  }
}

const DEFAULT_PDF_PREVIEW_UI_TEXT = {
  pdfFigureLabel: 'PDF figure',
  pdfPreviewUnavailable: 'PDF preview unavailable',
}

function trimCanvasWhitespace(sourceCanvas: HTMLCanvasElement) {
  const context = sourceCanvas.getContext('2d')
  if (!context) {
    return sourceCanvas
  }

  const { width, height } = sourceCanvas
  if (width < 2 || height < 2) {
    return sourceCanvas
  }

  if (width * height > MAX_TRIM_SCAN_PIXELS) {
    return sourceCanvas
  }

  const imageData = context.getImageData(0, 0, width, height)
  const { data } = imageData

  const cornerSamples = [0, width - 1, (height - 1) * width, height * width - 1].map((index) => {
    const offset = index * 4
    return {
      r: data[offset],
      g: data[offset + 1],
      b: data[offset + 2],
    }
  })

  const background = cornerSamples.reduce(
    (accumulator, sample) => ({
      r: accumulator.r + sample.r,
      g: accumulator.g + sample.g,
      b: accumulator.b + sample.b,
    }),
    { r: 0, g: 0, b: 0 },
  )

  background.r = Math.round(background.r / cornerSamples.length)
  background.g = Math.round(background.g / cornerSamples.length)
  background.b = Math.round(background.b / cornerSamples.length)

  const tolerance = 14
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4
      const delta =
        Math.abs(data[offset] - background.r) +
        Math.abs(data[offset + 1] - background.g) +
        Math.abs(data[offset + 2] - background.b)

      if (delta > tolerance) {
        minX = Math.min(minX, x)
        minY = Math.min(minY, y)
        maxX = Math.max(maxX, x)
        maxY = Math.max(maxY, y)
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return sourceCanvas
  }

  const padding = 8
  const cropLeft = Math.max(0, minX - padding)
  const cropTop = Math.max(0, minY - padding)
  const cropRight = Math.min(width, maxX + padding + 1)
  const cropBottom = Math.min(height, maxY + padding + 1)
  const cropWidth = cropRight - cropLeft
  const cropHeight = cropBottom - cropTop

  if (cropWidth >= width - 8 && cropHeight >= height - 8) {
    return sourceCanvas
  }

  const trimmedCanvas = document.createElement('canvas')
  trimmedCanvas.width = cropWidth
  trimmedCanvas.height = cropHeight
  trimmedCanvas.style.width = `${cropWidth / Math.min(window.devicePixelRatio || 1, 2)}px`
  trimmedCanvas.style.height = `${cropHeight / Math.min(window.devicePixelRatio || 1, 2)}px`

  const trimmedContext = trimmedCanvas.getContext('2d', { alpha: false })
  if (!trimmedContext) {
    return sourceCanvas
  }

  trimmedContext.drawImage(
    sourceCanvas,
    cropLeft,
    cropTop,
    cropWidth,
    cropHeight,
    0,
    0,
    cropWidth,
    cropHeight,
  )

  return trimmedCanvas
}

function getPdfPreviewCacheKey(documentPath: string | null, assetPath: string, pdfSrc: string) {
  return `${documentPath ?? ''}::${assetPath}::${pdfSrc}`
}

async function loadPdfBytes(documentPath: string | null, assetPath: string, pdfSrc: string) {
  if (window.mdtex && documentPath) {
    const file = await window.mdtex.readBinaryFile({
      documentPath,
      targetPath: assetPath,
    })
    return file.data instanceof Uint8Array ? file.data : new Uint8Array(file.data)
  }

  const response = await fetch(pdfSrc)
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} while loading PDF preview.`)
  }

  return new Uint8Array(await response.arrayBuffer())
}

async function renderPdfDataUrl(
  documentPath: string | null,
  assetPath: string,
  pdfSrc: string,
  preferredWidth: number,
  page = 1,
  full = false,
  trim = '',
) {
  ensurePdfWorker()

  const pdfData = await withTimeout(
    loadPdfBytes(documentPath, assetPath, pdfSrc),
    PDF_LOAD_TIMEOUT_MS,
    'Timed out while loading PDF bytes.',
  )
  // Dev servers and proxies can return their HTML fallback with HTTP 200.
  // Do not hand that response to PDF.js as if it were a document.
  if (!new TextDecoder('ascii').decode(pdfData.subarray(0, 1024)).includes('%PDF-')) {
    throw new Error('The image resource is not a PDF document.')
  }
  const loadingTask = getDocument({
    data: pdfData,
    isEvalSupported: false,
    useSystemFonts: true,
  })

  try {
    const pdfDocument = await withTimeout(
      loadingTask.promise,
      PDF_LOAD_TIMEOUT_MS,
      'Timed out while opening the PDF document.',
    )
    const firstPage = await withTimeout(
      pdfDocument.getPage(page),
      PDF_LOAD_TIMEOUT_MS,
      'Timed out while loading the first PDF page.',
    )
    try {
      const baseViewport = firstPage.getViewport({ scale: 1 })
      const cssWidth = Math.min(Math.max(preferredWidth || 720, 480), 960)
      const [left,bottom,right,top] = trim ? trim.split(',').map(Number) : [0,0,0,0]
      const width=baseViewport.width-left-right, height=baseViewport.height-top-bottom
      const crop=!!trim && width>0 && height>0 && height/width<12
      const cssScale = cssWidth / (crop ? width : baseViewport.width)
      const deviceScale = Math.min(window.devicePixelRatio || 1, 2)
      const cssViewport = firstPage.getViewport({ scale: cssScale })
      const renderViewport = firstPage.getViewport({ scale: cssScale * deviceScale })

      const canvas = document.createElement('canvas')
      const scale = cssScale * deviceScale
      canvas.width = Math.max(1, Math.ceil(crop ? width*scale : renderViewport.width))
      canvas.height = Math.max(1, Math.ceil(crop ? height*scale : renderViewport.height))
      canvas.style.width = (crop ? cssWidth : cssViewport.width) + 'px'
      canvas.style.height = (crop ? height*cssScale : cssViewport.height) + 'px'

      const context = canvas.getContext('2d', { alpha: false })
      if (!context) {
        throw new Error('Canvas 2D context is unavailable.')
      }

      await withTimeout(
        firstPage.render({
          canvas,
          canvasContext: context,
          viewport: renderViewport,
          transform: crop ? [1,0,0,1,-left*scale,-top*scale] : undefined,
        }).promise,
        PDF_RENDER_TIMEOUT_MS,
        'Timed out while rasterizing the PDF preview.',
      )

      const trimmedCanvas = full ? canvas : trimCanvasWhitespace(canvas)
      return trimmedCanvas.toDataURL('image/png')
    } finally {
      firstPage.cleanup()
    }
  } finally {
    await loadingTask.destroy()
  }
}

function getOrCreatePdfPreview(
  documentPath: string | null,
  assetPath: string,
  pdfSrc: string,
  preferredWidth: number,
  page = 1,
  full = false,
  trim = '',
) {
  // Object URLs are unique per request and never reused. Do not retain their data URLs.
  if (pdfSrc.startsWith('blob:'))
    return renderPdfDataUrl(documentPath, assetPath, pdfSrc, preferredWidth, page, full, trim)
  const cacheKey =
    page + ':' + full + ':' + preferredWidth + ':' + getPdfPreviewCacheKey(documentPath, assetPath, pdfSrc)
  const existing = PDF_PREVIEW_CACHE.get(cacheKey)
  if (existing) {
    return existing
  }

  const next = renderPdfDataUrl(documentPath, assetPath, pdfSrc, preferredWidth, page, full).catch(
    (error) => {
      PDF_PREVIEW_CACHE.delete(cacheKey)
      throw error
    },
  )

  void next.then(
    (data) => {
      if (PDF_PREVIEW_CACHE.get(cacheKey) !== next) return
      sizes.set(cacheKey, data.length * 2)
      let bytes = [...sizes.values()].reduce((a, b) => a + b, 0)
      while (bytes > 12 * 1024 * 1024 || sizes.size > 24) {
        const oldest = sizes.keys().next().value!
        bytes -= sizes.get(oldest)!
        sizes.delete(oldest)
        PDF_PREVIEW_CACHE.delete(oldest)
      }
    },
    () => {},
  )
  PDF_PREVIEW_CACHE.set(cacheKey, next)
  return next
}

async function hydratePdfFigurePreview(
  element: HTMLElement,
  documentPath: string | null,
  uiText: {
    pdfFigureLabel: string
    pdfPreviewUnavailable: string
  },
) {
  const pdfSrc = element.dataset.pdfSrc
  const assetPath = element.dataset.pdfAsset ?? pdfSrc
  const title = element.dataset.pdfTitle ?? uiText.pdfFigureLabel

  if (!pdfSrc || !assetPath) {
    return
  }

  const requestKey = `${pdfSrc}::${assetPath}`
  element.dataset.pdfRequestKey = requestKey
  const size = PDF_PREVIEW_SIZES.get(`${documentPath ?? ''}::${requestKey}`)
  if (size) {
    element.style.aspectRatio = `${size.width} / ${size.height}`
    element.dataset.pdfRatio = 'true'
  }
  element.classList.add('is-loading')
  element.classList.remove('is-error')

  try {
    const dataUrl = await getOrCreatePdfPreview(
      documentPath,
      assetPath,
      pdfSrc,
      Math.round(element.clientWidth || 960),
      Number(element.dataset.pdfPage) || 1,
      element.dataset.pdfFull === 'true',
      element.dataset.pdfTrim,
    ).finally(() => {
      if (element.dataset.pdfFull && pdfSrc.startsWith('blob:')) URL.revokeObjectURL(pdfSrc)
    })

    if (!element.isConnected || element.dataset.pdfRequestKey !== requestKey) {
      return
    }

    const image = document.createElement('img')
    image.className = 'mdtex-pdf-preview-image'
    image.alt = title
    image.src = dataUrl
    await image.decode()
    if (!element.isConnected || element.dataset.pdfRequestKey !== requestKey) return
    image.width = image.naturalWidth
    image.height = image.naturalHeight
    if (PDF_PREVIEW_SIZES.size >= 256) PDF_PREVIEW_SIZES.delete(PDF_PREVIEW_SIZES.keys().next().value!)
    if (PDF_PREVIEW_SIZES.size >= 128) PDF_PREVIEW_SIZES.delete(PDF_PREVIEW_SIZES.keys().next().value!)
    if (!pdfSrc.startsWith('blob:'))
      PDF_PREVIEW_SIZES.set(`${documentPath ?? ''}::${requestKey}`, {
        width: image.naturalWidth,
        height: image.naturalHeight,
      })
    element.style.aspectRatio = `${image.naturalWidth} / ${image.naturalHeight}`
    element.dataset.pdfRatio = 'true'
    element.replaceChildren(image)
    element.classList.remove('is-loading')
  } catch (error) {
    if (!element.isConnected || element.dataset.pdfRequestKey !== requestKey) {
      return
    }

    const fallback = document.createElement('div')
    fallback.className = 'mdtex-pdf-placeholder'
    fallback.textContent =
      error instanceof Error
        ? `${uiText.pdfPreviewUnavailable}: ${error.message}`
        : `${uiText.pdfPreviewUnavailable}.`

    const retry = document.createElement('button')
    retry.type = 'button'
    retry.className = 'pdf-preview-retry'
    retry.textContent = document.documentElement.lang.startsWith('zh') ? '重试' : 'Retry'
    retry.addEventListener(
      'click',
      (event) => {
        event.stopPropagation()
        fallback.textContent = document.documentElement.lang.startsWith('zh')
          ? '正在加载 PDF 预览…'
          : 'Loading PDF preview…'
        void hydratePdfFigurePreview(element, documentPath, uiText)
      },
      { once: true },
    )
    fallback.append(document.createElement('br'), retry)
    element.replaceChildren(fallback)
    element.classList.remove('is-loading')
    element.classList.add('is-error')
  }
}

export async function resolvePrintFigures(html: string, documentPath: string | null) {
  const root = document.createElement('template')
  root.innerHTML = html
  for (const node of root.content.querySelectorAll<HTMLElement>('.mdtex-pdf-preview[data-pdf-src]')) {
    const src = node.dataset.pdfSrc!
    const img = document.createElement('img')
    img.src = await getOrCreatePdfPreview(documentPath, node.dataset.pdfAsset ?? src, src,
      960, Number(node.dataset.pdfPage) || 1, node.dataset.pdfFull === 'true')
    node.replaceWith(img)
  }
  return root.innerHTML
}

export function hydratePdfFigurePreviews(options: HydratePdfFigurePreviewsOptions) {
  const targets = options.root.querySelectorAll<HTMLElement>('.mdtex-pdf-preview[data-pdf-src]')
  return Promise.all(Array.from(targets, target =>
    hydratePdfFigurePreview(target, options.documentPath, options.uiText ?? DEFAULT_PDF_PREVIEW_UI_TEXT)))
}
