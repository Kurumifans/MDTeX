const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { engine } = require('./tabs.cjs')

// Only the current open set needs paths. Closed documents keep a bounded
// bookmark indexed by path digest, without storing their text or filenames.
const {identity}=require('./fileIdentity.cjs')
const key = file => createHash('sha256').update(identity(file)).digest('hex')
function location(data) {
  if (!Number.isFinite(data?.top) || !Number.isFinite(data?.range)) return null
  const anchor = data.anchor
  return {
    anchor: Number.isSafeInteger(anchor?.length) && Number.isSafeInteger(anchor.from) &&
      anchor.from >= 0 && anchor.from <= anchor.length && Number.isFinite(anchor.offset)
      ? { length: anchor.length, from: anchor.from, offset: Math.max(0, Math.min(1, anchor.offset)), ...(anchor.focus === true ? { focus: true } : {}) }
      : undefined,
    ...(Number.isSafeInteger(data.cursor)&&data.cursor>=0?{cursor:data.cursor}:{}),
    ...(Number.isFinite(data.splitRatio) ? {splitRatio: Math.max(20, Math.min(80, data.splitRatio))} : {}),
    top: Math.max(0, Math.min(data.top, data.range)), range: Math.max(0, data.range),
    chapter: Number.isSafeInteger(data.chapter) && data.chapter >= 0 ? data.chapter : undefined,
    locked: data.locked === true, source: data.source === true,
  }
}
function valid(file) {
  return typeof file === 'string' && path.isAbsolute(file) && !file.includes('\0') && !!engine(file)
}
function preferences(input) {
  const option = (key, fallback) => [0, 1, 2].includes(input?.[key]) ? input[key] : fallback
  return {
    ...(input?.keys?{keys:require('./shortcuts.cjs').shortcuts(input.keys)}:{}),
    agentSpeed: ['default','priority'].includes(input?.agentSpeed)?input.agentSpeed:'',
    agentModel: typeof input?.agentModel==='string'&&/^[\w.-]{1,100}$/.test(input.agentModel)?input.agentModel:'',
    agentEffort: typeof input?.agentEffort==='string'&&/^[a-z]{1,20}$/.test(input.agentEffort)?input.agentEffort:'',
    language: input?.language === 'en' ? 'en' : 'zh',
    effects: input?.effects === 'quality' ? 'quality' : 'performance',
    remember: input?.remember !== false,
    format: ['tex','markdown','txt','docx'].includes(input?.format) ? input.format : 'current',
    layout: {
      face: input?.face === 3 ? 3 : option('face', 0), space: option('space', 1), width: option('width', 1),
      zoom: Number.isInteger(input?.zoom) ? Math.max(60, Math.min(240, input.zoom)) : 100,
    },
  }
}
function sessionStore(dir) {
  const filename = path.join(dir, 'workspace-session.json')
  let state = {}
  try { state = JSON.parse(fs.readFileSync(filename, 'utf8')) ?? {} }
  catch (e) { if (e.code !== 'ENOENT' && !(e instanceof SyntaxError)) throw e }
  let enabled = state.enabled !== false
  let prefs = preferences(state.preferences)
  const dock = state.agentDock
  let dockWidth = Number.isSafeInteger(dock?.width) && dock.width >= 240 && dock.width <= 720 ? dock.width : undefined
  const expanded = new Set(Array.isArray(dock?.expanded)
    ? dock.expanded.filter(id => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id)) : [])
  const positions = new Map()
  for (const [id, value] of Object.entries(state.positions ?? {})) {
    const pos = location(value)
    if (/^[a-f0-9]{64}$/.test(id) && pos) positions.set(id, pos)
  }
  const files = new Map()
  if (enabled && Array.isArray(state.files)) {
    for (const file of state.files) if (valid(file)) files.set(key(file), file)
  }
  return {
    get settings() { return { ...prefs.layout,...(prefs.keys?{keys:prefs.keys}:{}), agentSpeed:prefs.agentSpeed, agentModel:prefs.agentModel, agentEffort:prefs.agentEffort, language: prefs.language, effects: prefs.effects, format: prefs.format, remember: prefs.remember, restore: enabled } },
    get enabled() { return enabled },
    files: Array.from(files.values()),
    recent: Array.isArray(state.recent) ? state.recent.slice(-15).map(id => files.get(id)).filter(Boolean) : [],
    active: valid(state.active) ? files.get(key(state.active)) : undefined,
    dock(file) { return { agentOpen: expanded.has(key(file)), agentWidth: dockWidth } },
    setDock(file, open, width) {
      if (!valid(file) || typeof open !== 'boolean') return
      const id = key(file)
      expanded.delete(id)
      if (open) expanded.add(id)
      if (Number.isSafeInteger(width) && width >= 240 && width <= 720) dockWidth = width
    },
    lookup(file) { return prefs.remember && valid(file) ? positions.get(key(file)) : undefined },
    remember(file, value) {
      const pos = location(value)
      if (prefs.remember && valid(file) && pos) {
        const id = key(file)
        positions.delete(id)
        positions.set(id, pos)
      }
    },
    save(items, activeKey, restore = enabled, patch = {}) {
      const next = preferences({ ...this.settings, ...patch })
      const open = items.filter(t => valid(t.file))
      const active = open.find(t => t.key === activeKey)?.file
      const keep = new Set(open.map(t => key(t.file)))
      const recent = Array.from(positions).filter(([id]) => !keep.has(id)).slice(-300)
      for (const id of keep) if (positions.has(id)) recent.push([id, positions.get(id)])
      const ids = Array.from(expanded)
      const agentDock = { width: dockWidth, expanded: [
        ...ids.filter(id => !keep.has(id)).slice(-300), ...ids.filter(id => keep.has(id)),
      ] }
      const data = { agentDock, preferences: { ...next.layout,...(next.keys&&Object.keys(next.keys).length?{keys:next.keys}:{}), ...(next.agentSpeed?{agentSpeed:next.agentSpeed}:{}), agentModel:next.agentModel, agentEffort:next.agentEffort, language: next.language, effects: next.effects, remember: next.remember, format: next.format }, enabled: restore, files: restore ? open.map(t => t.file) : [],
        recent: restore ? open.filter(t => t.used).sort((a,b) => a.used - b.used).slice(-15).map(t => key(t.file)) : [],
        active: restore ? active : undefined, positions: Object.fromEntries(recent) }
      fs.writeFileSync(filename + '.tmp', JSON.stringify(data), 'utf8')
      fs.renameSync(filename + '.tmp', filename)
      prefs = next
      enabled = restore
    },
  }
}
module.exports = { sessionStore,location,key,preferences,valid }
