const fs = require('node:fs/promises')
const {readerExtension,bookExtensions,describe}=require('./formats.cjs')
const MiB = 1024 * 1024

// Speculative work is bounded independently of user-opened editors.
function quota(total) {
  if (total < 6) return Math.max(0, total - 1)
  if (total <= 15) return 5
  return total <= 50 ? 2 : 1
}
function strategy(file, size) {
  const ext = readerExtension(file)
  if (size > 128 * MiB || size <= 0) return null
  if (ext === '.txt') return size >= 2 * MiB ? 'slice' : 'full'
  if (ext === '.tex' && size > 4000000) return null
  if (ext!=='.epub'&&bookExtensions.includes(ext))return 'range'
  if (ext === '.docx' || ext === '.epub') return size <= 4 * MiB ? 'full' : 'range'
  return size <= MiB ? 'full' : 'range'
}
function rank(items, active, hint, transitions) {
  const current = items.findIndex((t) => t.key === active)
  if (current === -1) return []
  const score = (t, i) => [
    Number(t.key === hint),
    Number(t.key === transitions.get(active)),
    items.length > 15 ? Number(Math.abs(current - i) === 1) : 0,
    t.used ?? 0,
    -Math.abs(current - i),
    Number(i > current),
  ]
  return items
    .map((t, i) => ({ t, score: score(t, i) }))
    .filter(({ t }) => t.file && t.key !== active && !t.dirty && !t.pane && !t.file.startsWith('\\\\'))
    .sort((a, b) => {
      for (let i = 0; i < a.score.length; i++) if (a.score[i] !== b.score[i]) return b.score[i] - a.score[i]
      return 0
    })
    .map((x) => x.t)
}
function version(stat) {
  return [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':')
}
async function fresh(file, stamp) {
  try {
    return version(await fs.stat(file)) === stamp
  } catch {
    return false
  }
}
// Only warm the OS page cache for large structured files. Opening a ZIP or
// parsing a project in full here would make memory depend on expanded size.
async function readRange(file, size, position) {
  const handle = await fs.open(file, 'r')
  try {
    const data = Buffer.alloc(Math.min(size, 256 * 1024))
    const archive = describe(file)?.archive===true
    const fraction = position?.range ? position.top / position.range : 0
    const middle = archive ? size : Math.floor(fraction * size)
    const offset = Math.min(size - data.length, Math.max(0, middle - (data.length >> 1)))
    if (offset && !archive) await handle.read(data, 0, Math.min(data.length, 65536), 0)
    await handle.read(data, 0, data.length, offset)
  } finally {
    await handle.close()
  }
}

// No parallel queue of stale choices. Recompute from the current tabs after
// every job. Foreground commands never wait on unrelated speculative work.
class IdleQueue {
  constructor(step, now = Date.now) {
    this.step = step
    this.now = now
    this.until = 0
    this.running = false
    this.stopped = false
    this.hint = ''
  }
  defer(ms = 480) {
    this.until = Math.max(this.until, this.now() + ms)
    this.wake()
  }
  hover(key) {
    clearTimeout(this.dwell)
    this.hint = ''
    if (key && !this.stopped)
      this.dwell = setTimeout(() => {
        this.hint = key
        this.wake()
      }, 100)
  }
  wake(delay = 0) {
    if (this.running || this.stopped) return
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.tick(), Math.max(delay, this.until - this.now()))
    this.timer.unref?.()
  }
  async tick() {
    if (this.running || this.stopped) return
    if (this.now() < this.until) return this.wake()
    this.running = true
    let more = false
    try {
      more = await this.step(this.hint)
    } catch {
      /* Speculation must not surface errors or prevent a normal open. */
    } finally {
      this.running = false
      if (more || this.until > this.now()) this.wake(35)
    }
  }
  stop() {
    this.stopped = true
    clearTimeout(this.timer)
    clearTimeout(this.dwell)
  }
}
module.exports = { quota, rank, strategy, version, fresh, readRange, IdleQueue, MiB }
