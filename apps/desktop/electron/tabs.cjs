const path = require('node:path')
const { formats, engine, readerExtension } = require('./formats.cjs')
const {state:documentState,changed}=require('./documentState.cjs')
const { identity, displayNames } = require('./fileIdentity.cjs')
function paths(args, cwd = process.cwd()) {
  const unique = new Map()
  for (const arg of args) {
    if (typeof arg !== 'string' || arg.startsWith('--') || !engine(arg)) continue
    const file = path.resolve(cwd, arg)
    unique.set(identity(file), file)
  }
  return [...unique.values()]
}

// Keep global ordering independent of the local ordering in each editor.
class TabList {
  items = []
  active = null
  serial = 0
  reserve(file) {
    const existing = this.byFile(file)
    if (existing) return existing
    const tab = { key: 'rest:' + ++this.serial, name: path.basename(file), file, dirty: false }
    this.items.push(tab)
    return tab
  }
  forget(item) {
    this.items = this.items.filter((t) => t !== item)
    if (item.key === this.active) this.active = null
  }
  // The visible tab ID must survive both loading and eviction. Renderer IDs
  // only identify an editor while it is resident.
  release(item, slot) {
    delete item.id
    delete item.pane
    if (!this.items.includes(item)) this.items.splice(slot, 0, item)
  }
  coldCandidates(limit = 5, bytes = 96 * 1024 * 1024) {
    const live = this.items.filter((t) => t.pane)
    let count = live.length,
      size = live.reduce((sum, t) => sum + (t.bytes ?? 0), 0)
    return live
      .filter((t) => t.key !== this.active && t.file && !changed(t))
      .sort((a, b) => (a.used ?? 0) - (b.used ?? 0))
      .filter((t) => {
        if (count <= limit && size <= bytes) return false
        count--
        size -= t.bytes ?? 0
        return true
      })
  }
  update(pane, state) {
    const present = new Set()
    for (const item of state.items) {
      const local = pane.id + ':' + item.id
      const file = pane.reader?.pathFor?.(item.id) ?? pane.reader?.file ?? pane.native?.pathFor(item.token) ?? item.path
      const old =
        this.items.find((t) => t.pane === pane && t.id === item.id) ??
        (file && this.items.find((t) => !t.pane && identity(t.file) === identity(file)))
      const key = old?.key ?? (this.get(local) ? 'rest:' + ++this.serial : local)
      const row = {
        key,
        pane,
        id: item.id,
        name: file ? path.basename(file) : item.name,
        file,
        ...documentState(item,file),
        sources: pane.native?.sourcesFor?.(item.token),
      }
      // Save As may target a file that was restored but never read.
      if (old && file && identity(file) !== identity(old.file)) {
        this.items = this.items.filter((t) => t.pane || identity(t.file) !== identity(file))
      }
      if(old&&identity(old.file)!==identity(file)){delete old.conflict;delete old.manual}
      if(old&&old.dirty&&!row.dirty&&!row.pending&&!old.conflict)delete old.manual
      if (old) Object.assign(old, row)
      else this.items.push(row)
      present.add(key)
    }
    this.items = this.items.filter((t) => t.pane !== pane || present.has(t.key))
    pane.active =
      this.items.find((t) => t.pane === pane && String(t.id) === String(state.active))?.key ??
      pane.id + ':' + state.active
    if (!this.get(this.active)) this.active = null
  }
  get(key) {
    return this.items.find((t) => t.key === key)
  }
  byFile(file) {
    return this.items.find((t) => t.file && identity(t.file) === identity(file))
  }
  relative(step) {
    const i = this.items.findIndex((t) => t.key === this.active)
    return this.items[(i + step + this.items.length) % this.items.length]
  }
  move(key, before) {
    if (before === key || !this.get(key)) return
    const item = this.get(key)
    this.items.splice(this.items.indexOf(item), 1)
    const index = this.items.findIndex((t) => t.key === before)
    this.items.splice(index < 0 ? this.items.length : index, 0, item)
  }
  label(item){return displayNames(this.items).get(item)??item.name}
  model() {
    const labels=displayNames(this.items)
    return this.items.map((t) => ({
      key: t.key,
      name: labels.get(t),
      file: t.file,
      dirty: t.dirty,
      ...(t.pending?{pending:t.pending}:{}),...(t.conflict?{conflict:true}:{}),
      ...(t.locked?{locked:true}:{}),...(t.saving?{saving:true}:{}),
      active: t.key === this.active,
      type: readerExtension(t.name).slice(1),
    }))
  }
}
module.exports = { formats, engine, paths, TabList }
