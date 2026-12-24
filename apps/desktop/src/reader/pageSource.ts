type Page = { bitmap: ImageBitmap; text?: string }
export type Pages = { count: number; load: (index: number) => Promise<Page>; dispose: () => void }
const deadline = <T>(work: Promise<T>, worker: Worker) =>
  new Promise<T>((resolve, reject) => {
    const stop = () => {
      worker.terminate()
      reject(Error('解码器未能读取此书。'))
    }
    const timer = setTimeout(stop, 25000)
    worker.onerror = stop
    work.then(resolve, reject).finally(() => {
      clearTimeout(timer)
      worker.onerror = null
    })
  })

async function djvu(data: Uint8Array): Promise<Pages> {
  const worker = new Worker(new URL('./djvu.worker.ts', import.meta.url), { type: 'module' })
  const request = (input: number | ArrayBuffer) =>
    deadline(
      new Promise<Page & { count: number }>((resolve, reject) => {
        worker.onmessage = (e) => (e.data.error ? reject(Error(e.data.error)) : resolve(e.data))
        worker.postMessage(input, typeof input === 'number' ? [] : [input])
      }),
      worker,
    )
  try {
    const { count } = await request(data.slice().buffer)
    return { count, load: request, dispose: () => worker.terminate() }
  } catch (e) {
    worker.terminate()
    throw e
  }
}

type Entry = { path: string; size: number; type: string; fileData: ArrayBuffer }
interface Decoder {
  open(file: File, done: () => void): void
  listFiles(): Entry[]
  hasEncryptedData(): boolean
  extractSingleFile(path: string): Entry
}
async function comics(data: Uint8Array): Promise<Pages> {
  const { wrap, proxy } = await import('comlink')
  const worker = new Worker(new URL('archive/worker-bundle.js', document.baseURI), { type: 'module' })
  try {
    const Client = wrap<new (done: () => void) => Decoder>(worker)
    let ready!: () => void
    const start = new Promise<void>((r) => {
      ready = r
    })
    const client = await deadline(new Client(proxy(ready)), worker)
    await deadline(start, worker)
    await deadline(
      new Promise<void>((resolve, reject) => {
        client
          .open(
            new File([data.slice()], 'book'),
            proxy(() => resolve()),
          )
          .catch(reject)
      }),
      worker,
    )
    const list = await deadline(client.listFiles(), worker)
    if (list.length > 30000) throw Error('压缩包内的文件过多。')
    if (await deadline(client.hasEncryptedData(), worker)) throw Error('暂不支持加密漫画包。')
    const names = list.filter(
      (e) =>
        e.type === 'FILE' &&
        !/(^|\/)(__MACOSX\/|\._)/.test(e.path) &&
        /\.(jpe?g|png|gif|webp|avif|bmp)$/i.test(e.path),
    )
    const collator = new Intl.Collator('zh', { numeric: true })
    names.sort((a, b) => collator.compare(a.path, b.path))
    if (names.some((e) => e.size < 0 || e.size > 64 * 1024 * 1024)) throw Error('漫画单页超过大小限制。')
    return {
      count: names.length,
      async load(index) {
        const item = await deadline(client.extractSingleFile(names[index].path), worker)
        const bitmap = await createImageBitmap(new Blob([item.fileData]))
        return { bitmap }
      },
      dispose: () => worker.terminate(),
    }
  } catch (e) {
    worker.terminate()
    throw e
  }
}

export const pageSource = (type: string, data: Uint8Array) =>
  type.startsWith('dj') ? djvu(data) : comics(data)
