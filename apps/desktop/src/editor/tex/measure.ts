import type { EditorView } from '@codemirror/view'
import { projection } from './projection'
import { mathMetrics } from '../../lib/mathRenderCache'
export async function measure(view: EditorView, getVersion: () => number) {
  const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
  const started = performance.now()
  const initialRenders = mathMetrics.renders
  let peakHeap = 0
  const position = { width: innerWidth, height: innerHeight, scale: devicePixelRatio }
  const long: number[] = []
  const watcher = new PerformanceObserver((list) => {
    for (const event of list.getEntries()) long.push(event.duration)
  })
  watcher.observe({ type: 'longtask' })
  const results = []
  const source = view.state.doc.toString()
  const marker = 'Benchmark Middle '
  const i = source.indexOf(marker)
  if (i < 0) throw Error('missing marker')
  const anchor = i + marker.length
  view.dispatch({ selection: { anchor }, scrollIntoView: true })
  view.focus()
  await frame()
  const wait = async () => {
    const timeout = performance.now() + 5000
    while (!document.querySelector('#status')!.textContent!.startsWith('v' + getVersion() + ' ·')) {
      if (performance.now() > timeout) throw Error('stale preview')
      await frame()
    }
    await frame()
  }
  await wait()
  const before = () =>
    view.state.field(projection).items.find((x) => x.key === 'eq:mdtexbench' && x.kind === 'ref')?.value
  if (before() !== '(1)') throw Error('missing reference ' + before())
  for (const kind of ['input', 'local', 'number']) {
    const layoutStart = mathMetrics.renders
    const first: number[] = [],
      complete: number[] = []
    const equation = '\\begin{equation}\na=b\n\\end{equation}\n'
    for (let index = 0; index < (kind === 'input' ? 100 : 30); index++) {
      const number = kind === 'number'
      const insert = index % 2 === 0 ? (number ? equation : 'x') : ''
      const from = number ? i : anchor
      const begin = performance.now()
      view.dispatch({
        changes: { from, to: from + (insert ? '' : number ? equation : 'x').length, insert },
      })
      await frame()
      first.push(performance.now() - begin)
      peakHeap = Math.max(
        peakHeap,
        (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ??
          0,
      )
      if (kind !== 'input') {
        await wait()
        const expected = number && insert ? '(2)' : '(1)'
        if (before() !== expected || !view.dom.textContent?.includes(expected))
          throw Error('incorrect number ' + before())
        if (!number && !view.dom.textContent?.includes(marker + insert + 'End'))
          throw Error('rendered text mismatch')
        complete.push(performance.now() - begin)
      }
    }
    await wait()
    if (view.state.doc.toString() !== source) throw Error('source mismatch')
    results.push({ kind, first, complete, renders: mathMetrics.renders - layoutStart })
  }
  watcher.disconnect()
  return {
    results,
    long,
    elapsed: performance.now() - started,
    peakHeap,
    position,
    anchor,
    initialRenders,
    renders: mathMetrics.renders - initialRenders,
    merged: document.body.dataset.merged,
  }
}
