import type { Diagram } from '../../tex/semantics/diagram'
export function diagramView(node: HTMLElement, model: Diagram) {
  const box = document.createElement('span')
  box.className = 'cd-grid'
  box.style.gridTemplateColumns =
    'repeat(' + Math.max(...model.cells.map((r) => r.length)) + ',max-content)'
  const cells = model.cells.map((r, y) =>
    r.map((html, x) => {
      const item = document.createElement('span')
      item.innerHTML = html
      item.style.gridArea = y + 1 + ' / ' + (x + 1)
      box.append(item)
      return item
    }),
  )
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  box.append(svg)
  node.append(box, model.tail)
  node.title = '交换图 · 布局近似，点击编辑源码'
  const labels = model.edges.map((e) => {
    const label = document.createElement('span')
    label.className = 'cd-label'
    label.innerHTML = e.label
    box.append(label)
    return label
  })
  const draw = () => {
    const origin = box.getBoundingClientRect()
    if (!origin.width) return
    svg.replaceChildren()
    const center = ({ row, col }: { row: number; col: number }) => {
      const b = cells[row][col].getBoundingClientRect()
      return {
        x: b.left - origin.left + b.width / 2,
        y: b.top - origin.top + b.height / 2,
        w: b.width / 2,
        h: b.height / 2,
      }
    }
    model.edges.forEach((edge, i) => {
      const a = center(edge.from),
        b = center(edge.to)
      const len = Math.hypot(b.x - a.x, b.y - a.y)
      if (!len) return
      const x = (b.x - a.x) / len,
        y = (b.y - a.y) / len
      const inset = (c: typeof a) =>
        Math.min(c.w / (Math.abs(x) || 1e-9), c.h / (Math.abs(y) || 1e-9)) + 6
      const start = inset(a),
        end = len - inset(b)
      const line = (d: string, dashed = false) => {
        const path = document.createElementNS(svg.namespaceURI, 'path')
        path.setAttribute('d', d)
        path.setAttribute(
          'transform',
          'translate(' + a.x + ' ' + a.y + ') rotate(' + (Math.atan2(y, x) * 180) / Math.PI + ')',
        )
        if (dashed) path.setAttribute('stroke-dasharray', '5 4')
        svg.append(path)
      }
      const { style, bend } = edge
      const control = (bend * (end - start) * Math.tan(Math.PI / 12)) / 2
      if (style !== 'phantom' && style !== 'corner') {
        line(
          'M' +
            start +
            (bend ? ' 0 Q' + (start + end) / 2 + ' ' + control + ' ' + end + ' 0' : ' 0 H' + end),
          style === 'dashed',
        )
        const head = (p: number) => line('M' + (p - 6) + ' -4 L' + p + ' 0 l-6 4')
        if (bend) {
          const tilt = 6 * bend * Math.sin(Math.PI / 12)
          line('M' + (end - 6) + ' ' + (tilt - 4) + ' L' + end + ' 0 l-6 ' + (tilt + 4))
        } else head(end)
        if (style === 'two heads') head(end - 5)
        if (style === '|->') line('M' + start + ' -4 v8')
        if (style.startsWith('hook')) line('M' + (start + 4) + ' 0 a3 3 0 1 1 0 -6')
      }
      const distance = style === 'corner' ? start + 6 : (start + end) / 2
      const label = labels[i],
        shift = style === 'phantom' || style === 'corner' ? 0 : (edge.below ? 1 : -1) * 14 + control / 2
      label.style.left = a.x + x * distance - y * shift + 'px'
      label.style.top = a.y + y * distance + x * shift + 'px'
    })
  }
  const observer = new ResizeObserver(draw)
  observer.observe(box)
  return () => observer.disconnect()
}
