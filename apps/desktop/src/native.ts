import {recordOrigin} from './lib/readingPosition'
import {primary} from './lib/commands'
import { catalogueText, installReferenceUI, indexReferences, resetReferences } from './editor/tex/referenceUI'
import { metadata } from './tex/semantics/references'
import { capture, restore } from './lib/readingSync'
import { localEdit } from './lib/localEditing'
import { paperModel, joinPaper } from './tex/semantics/paper'
import { livePreview } from './editor/tex/livePreview'
import { EditorState, Compartment } from '@codemirror/state'
import { EditorView, keymap, lineNumbers } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import {reviewing,reviewInfo,reviewSnapshot} from './lib/reviewSlot'
import {applyDisk} from './lib/externalEdit'
import { decode, serialize, endings, lineHistory, FileSession, restore as diskEndings } from './document/fileSession'
import { projection, publish, writing, expandPreamble } from './editor/tex/projection'
import { buildError, groups, previewFindings } from './tex/semantics/diagnostics'
import type { Report, Occurrence, Finding } from './tex/semantics/analyze'
import { Children } from './editor/tex/children'
import { embedded, controls, reading, Token } from './editor/tex/projection'
import type { Patch } from './tex/syntax/buffer'
import 'katex/dist/katex.min.css'
import './native.css'
import { initAppearance, showAppearance } from './lib/appearance'
import { setupIcons, syntaxColors } from './editor/tex/chrome'
import './studio.css'
import { newMenu, documentMenu } from './lib/menus'
import { installBar, paintLock, paintSource } from './lib/documentBar'
import documentMenuIcons from './lib/documentMenuIcons.html?raw'
import { SEARCH_ZH } from './lib/searchPhrases'
import { preferences } from './lib/preferences'
import { openSearchPanel } from '@codemirror/search'
import { confirmSave, desk, type PaneState } from './desk'
import './pane.css'

const sourceColors = new Compartment()
const searchLanguage = new Compartment()
const searchPhrases = () => EditorState.phrases.of(preferences().language === 'zh' ? SEARCH_ZH : {})
const byId = (id: string) => document.getElementById(id)!
const status = byId('status'),
  notice = byId('notice')
const bridge = (
  window as unknown as {
    nativeTex?: {
      printPdf: NonNullable<Window['mdtex']>['printPdf']
      proof(token:string,query:{kind:'compile'}):Promise<import('./editor/tex/proof').Build>
      proof(token:string,query:object):Promise<import('./editor/tex/proof').Hit>
      build: string
      fixture?: string
      caption(action: 'minimize' | 'toggle' | 'close'): void
      onMaximized(handler: (maximized: boolean) => void): void
      references(token: string, source: string): Promise<Record<string, string> | undefined>
      active(token?: string): void
      release(token: string): void
      onOpen(handler: (ticket: string) => void): void
      open(ticket?: string): Promise<{
        name: string
        entryId: string
        token?: string
        refs?: Record<string, string>
        files: Record<string, string>
        edges: Record<string, string>
      } | null>
      save(
        raw: string | Record<string, string>,
        firstEntry?: string,
      ): Promise<string | { name: string; token: string } | null>
      discard(): Promise<boolean>
      commit(token: string, files: Record<string, string>): Promise<string[]>
    }
  }
).nativeTex
initAppearance()
setupIcons()
const demo = bridge?.fixture
let landing = false
const untitled = new WeakSet<FileSession>()
let sequence = 0
if (demo) document.title += ' · ' + bridge?.build
if (bridge) {
  byId('minimize').onclick = () => bridge.caption('minimize')
  byId('maximize').onclick = () => bridge.caption('toggle')
  byId('exit-window').onclick = () => bridge.caption('close')
  bridge.onMaximized((maximized) => {
    const toggle = byId('maximize')
    toggle.classList.toggle('restoring', maximized)
    toggle.title = maximized ? '还原' : '最大化'
    toggle.setAttribute('aria-label', toggle.title)
  })
} else document.querySelector('.window-actions')?.remove()
let latest: { revision: number; occurrences: Occurrence[] } | undefined
byId('library').onclick = () => {
  byId('diagnostics').querySelector('h3')!.textContent = '参考文献'
  byId('issues').textContent =
    catalogueText() ||
    Object.entries(bibliography)
      .filter(([k]) => !k.startsWith('\0'))
      .map(([key, text]) => '[' + key + ']  ' + text)
      .join('\n\n') ||
    '未读取到文献条目'
  ;(byId('diagnostics') as HTMLDialogElement).showModal()
}
let quick:Finding[]=[]
let built:Finding[]|undefined
let diagnosticGroups:Finding[][]=[]
function updateStatus(){
  diagnosticGroups=groups(built ? [...built,...quick] : quick)
  const count=(level:Finding['level'])=>diagnosticGroups.filter(g=>g[0].level===level).length
  const errors=count('error'),warnings=count('warning')
  status.textContent=[errors?errors+' 项错误':'',warnings?warnings+' 项警告':''].filter(Boolean).join(' · ')
  status.dataset.level=errors?'error':warnings?'warning':''
  status.title='查看文稿诊断'
}
function invalidate(){
  document.querySelector<HTMLDialogElement>('#tex-problems')?.close()
  built=undefined
  quick=[]
  diagnosticGroups=[]
  if(status.dataset.level)status.textContent=''
  delete status.dataset.level
}
async function problems(){
  if(!view||landing||!session)return
  const owner=session,revision=session.revision
  const {showProblems}=await import('./editor/tex/diagnostics')
  if(owner!==session||revision!==session.revision||document.getElementById('tex-problems'))return
  if(latest?.revision!==revision&&built===undefined&&!quick.length){notice.textContent='正在解析，请稍后查看';return}
  showProblems(diagnosticGroups,built!==undefined,
    file=>file===entry?view.state.doc:children.states.get(file)?.doc,
    (d,at,end)=>{
      if(owner!==session||revision!==session.revision)return
      const id=d.id??latest?.occurrences.find(o=>o.file===d.file)?.id
      if(!id){notice.textContent='当前文件尚不可定位';return}
      recordOrigin()
      if(d.file!==entry&&split)mode(true,children.read)
      else if(d.file===entry&&children.read&&!split)mode(false,true)
      goToTarget(id,at,end)
    },()=>void compileProof())
}
status.onclick=()=>void problems()
let goToTarget: (id: string, at: number, end?: number) => void = () => {}
window.addEventListener('native-jump', (e) => {
  const { id, at } = (e as CustomEvent).detail
  recordOrigin()
  goToTarget(id, at)
})
const parts = byId('parts') as HTMLSelectElement
parts.onchange = () => {
  if (parts.value) {
    recordOrigin()
    if (!view.state.field(projection).enabled) mode(true, children.read)
    goToTarget(parts.value, 0)
    parts.selectedIndex = 0
  }
}
let saving = false
let epoch = 0,
  view: EditorView,
  session: FileSession,
  bom = '',
  worker: Worker
let working = false,
  changed = false,
  entry = '',
  children: Children
let savedChildren: Record<string, string> = {}
let token: string | undefined,
  edgesForRecovery: Record<string, string> = {}
const draftKey = 'mdtex-native-recovery-1'
let timer = 0,
  watchdog = 0
let sendActive: (changes?: Patch[]) => void
type Draft = { reviewData?:unknown; entry: string; files: Record<string, string>; edges: Record<string, string> }
type Parked = {
  draft: Draft
  session: FileSession
  state: EditorState
  children: Children
  savedChildren: Record<string, string>
  token?: string
  refs: Record<string, string>
  dirty: boolean
  scroll: number
  name: string
  source: boolean
}
const parked = new Map<number, Parked>()
let currentTab = 0,
  nextTab = 0
let bibliography: Record<string, string> = {}
let recoveryBlocked = false
function snapshot(): Draft {
  return { entry, reviewData:reviewSnapshot(view.state), files: { ...children.snapshot(true), [entry]: raw() }, edges: edgesForRecovery }
}
function park() {
  parked.set(currentTab, {
    draft: snapshot(),
    session,
    state: view.state,
    children,
    savedChildren,
    token,
    refs: bibliography,
    dirty: dirty(),
    scroll: view.scrollDOM.scrollTop,
    name: byId('name').textContent ?? entry,
    source: !view.state.field(projection).enabled,
  })
}
function busy() {
  return opening || saving || view.composing || [...children.live.values()].some((m) => m.view.composing)
}
function switchTab(id: number, discard = false) {
  if (id === currentTab || !parked.has(id) || busy()) return
  const doc = parked.get(id)!
  if (!discard) park()
  parked.delete(id)
  currentTab = id
  const d = doc.draft
  load(d.entry, d.files[d.entry], d.files, d.edges, doc.token, doc.refs, doc)
  recoverable()
}
let connected = false
function paneState(): PaneState {
  const items = [...parked].map(([id, doc]) => ({
    id: String(id),
    name: doc.name,
    dirty: doc.dirty, locked:doc.state.readOnly, review:reviewInfo(doc.state), saving:false,
    token: doc.token,
  }))
  if (!landing)
    items.push({ id: String(currentTab), name: byId('name').textContent || entry, dirty: dirty(), locked:view.state.readOnly, review:reviewInfo(view.state), saving, token })
  return { active: landing ? '' : String(currentTab), items }
}
function refreshTabs() {
  if (desk) {
    if (connected) desk.publish(paneState())
    return
  }
  const list = byId('tabs')
  const tabs = [...parked.keys(), currentTab].sort((a, b) => a - b)
  list.replaceChildren(
    ...tabs.map((id) => {
      const item = parked.get(id)
      const el = document.createElement('button')
      el.setAttribute('role', 'tab')
      el.setAttribute('aria-selected', String(id === currentTab))
      el.dataset.id = String(id)
      el.textContent = ((item?.dirty ?? dirty()) ? '● ' : '') + (item?.name ?? byId('name').textContent)
      el.onclick = () => switchTab(id)
      el.title = item?.name ?? entry
      return el
    }),
  )
  list.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}
function recoverable() {
  clearTimeout(timer)
  try {
    const drafts:Draft[] = [...parked.values()].filter((p) => p.dirty).map((p) => ({...p.draft,reviewData:reviewSnapshot(p.state)}))
    if (dirty()) drafts.unshift(snapshot())
    refreshTabs()
    if (recoveryBlocked) throw Error('恢复数据异常')
    if (!drafts.length) localStorage.removeItem(draftKey)
    else localStorage.setItem(draftKey, JSON.stringify({ schema: 2, drafts }))
  } catch {
    notice.textContent = '草稿恢复存储失败，请立即保存或导出'
  }
}
function scheduleRecovery() {
  clearTimeout(timer)
  timer = window.setTimeout(recoverable, 600)
}
function raw() {
  return serialize(view.state.doc, view.state.field(endings), bom)
}
function dirty() {
  return (
    (session.saved < 0 || session.revision !== session.saved) &&
    (session.saved < 0 ||
      raw() !== session.baseline ||
      JSON.stringify(children.snapshot(true)) !== JSON.stringify(savedChildren))
  )
}
window.onbeforeunload = (e) => {
  if (dirty() || [...parked.values()].some((x) => x.dirty)) {
    recoverable()
    e.preventDefault()
    e.returnValue = false
  }
}
let split: ReturnType<typeof livePreview> | undefined
installReferenceUI(
  Token,
  () => view,
  ({ id, at }, key, isEntry, cross) => {
    if(!latest||latest.revision!==session.revision)return
    recordOrigin()
    if (cross) {
      if (!latest || latest.revision !== session.revision) return
      const dest = split?.preview ?? view
      const items = dest.state.field(projection).items
      const hit = items.find((it) =>
        isEntry ? it.anchors?.includes(key) : it.origin?.id === id && it.origin.at === at,
      )
      if (!hit && id !== latest.occurrences[0].id) {
        goToTarget(id, at)
        return
      }
      if (split) dest.scrollDOM.dispatchEvent(new WheelEvent('wheel'))
      dest.dispatch({ effects: EditorView.scrollIntoView(hit?.from ?? at, { y: 'center' }) })
      let frames = 0
      const flash = () => {
        const node = Array.from(
          dest.dom.querySelectorAll<HTMLElement>(isEntry ? '[data-anchor]' : '[data-xref]'),
        ).findLast((el) => JSON.parse(el.dataset.anchor ?? el.dataset.xref ?? '[]').includes(key))
        if (node?.closest('.tag')) node.scrollIntoView({ block: 'nearest' })
        if (node)
          node.animate(
            [
              { backgroundColor: 'color-mix(in srgb,var(--ui-accent) 30%,transparent)' },
              { backgroundColor: 'transparent' },
            ],
            { duration: 1200 },
          )
        else if (++frames < 12) requestAnimationFrame(flash)
      }
      requestAnimationFrame(flash)
      return
    }
    if (!latest || latest.revision !== session.revision) return
    if (split) {
      const items = split.preview.state.field(projection).items
      const found = items.filter(
        (it) => it.box?.tag === (isEntry ? 'entry' : 'citation') && it.box.keys?.includes(key),
      )
      const hit =
        found.find((it) => it.citationOrigin?.id === id && it.citationOrigin.at === at) ??
        found[0] ??
        (isEntry ? items.find((it) => it.box?.tag === 'bibliography') : undefined)
      if (hit) {
        split.preview.scrollDOM.dispatchEvent(new WheelEvent('wheel'))
        split.preview.dispatch({ effects: EditorView.scrollIntoView(hit.from, { y: 'center' }) })
        return
      }
    }
    if (id === latest.occurrences[0].id)
      view.dispatch({ effects: EditorView.scrollIntoView(at, { y: 'center' }) })
    else goToTarget(id, at)
    if (isEntry) {
      let count = 0
      const locate = () => {
        const node = Array.from(document.querySelectorAll<HTMLElement>('.paper-entry[data-cites]')).find(
          (el) => JSON.parse(el.dataset.cites!)[0] === key,
        )
        if (node) node.scrollIntoView({ block: 'center' })
        else if (++count < 12) requestAnimationFrame(locate)
      }
      requestAnimationFrame(locate)
    }
  },
)
let proof:ReturnType<typeof import('./editor/tex/proof').proofPanel>|undefined
let compiling:string|undefined
async function compileProof(){
 if(!bridge||!token||dirty()||busy()){
 notice.textContent='请先保存文稿，再编译 PDF。'
 return
 }
 const id=token,owner=session,version=session.revision
 if(compiling===id)return
 compiling=id
 notice.textContent='正在编译 LaTeX…'
 try{
 const [result,module]=await Promise.all([bridge.proof(id,{kind:'compile'}),import('./editor/tex/proof')])
 if(id!==token||session!==owner)return
 if(owner.revision!==version){notice.textContent='文稿已修改，请重新编译。';return}
 built=result.findings??[]
 updateStatus()
 const previous=proof?.active()?proof.location():undefined
 proof?.dispose()
 if(!split)mode(false,children.read)
 proof=module.proofPanel(view,children,entry,result,query=>bridge.proof(id,query),()=>void compileProof(),notice,()=>owner.revision!==version,previous)
 notice.textContent=result.unresolved?'编译完成，部分引用未解析':result.engine+' · 编译完成'
 }catch(e){
 if(owner===session&&id===token&&owner.revision===version){
   built=[buildError(e instanceof Error?e.message:String(e),entry)]
   updateStatus()
   notice.textContent='编译失败，点击左侧错误查看详情'
 }
 }finally{if(compiling===id)compiling=undefined}
}
window.addEventListener('keydown',e=>{
 if(!e.isComposing&&e.keyCode!==229&&e.key==='Enter'&&primary(e)&&!e.shiftKey&&!e.altKey&&!document.querySelector('dialog[open]')){
 e.preventDefault();e.stopImmediatePropagation();if(!e.repeat)void compileProof()
 }
},true)
function closePreview() {
  proof?.dispose();proof=undefined
  split?.destroy()
  split = undefined
}
function previewPaper() {
  if (!latest || latest.revision !== session.revision || !split) return
  const files = { ...children.snapshot(), [entry]: view.state.doc.toString() }
  try {
    split.render(joinPaper(latest.occurrences, files))
  } catch {
    children.display(latest.occurrences)
    split.render()
    notice.textContent = '部分内容已切回基础预览'
  }
}
function mode(active: boolean, read = false) {
  if (proof?.active())proof.dispose()
  if (active) {
    closePreview()
    if (latest) children.display(latest.occurrences)
  }
  children.preview = !active
  children.read = read
  for (const m of [...children.live.values()]) m.view.dispatch({ effects: reading.of(read || !active) })
  paintLock(read)
  if(connected)desk?.publish(paneState())
  view.dispatch({
    effects: [
      reading.of(read),
      writing.of(active),
      sourceColors.reconfigure(
        active ? [] : [syntaxColors, lineNumbers(), EditorView.editorAttributes.of({ class: 'source' })],
      ),
    ],
  })
  if (!active && !split) {
    split = livePreview(view)
    previewPaper()
  }
  paintSource(!active)
  document.body.classList.toggle('reading', read)
}
// A TeX-only window need not fetch the CJK stylesheets on English papers.
let cjkRequested = false
function load(
  name: string,
  text: string,
  files: Record<string, string> = {},
  edges: Record<string, string> = {},
  id?: string,
  refs: Record<string, string> = {},
  restored?: Parked,
) {
  if (!cjkRequested && /[\u3400-\u9fff]/.test(text)) {
    cjkRequested = true
    void import('@fontsource-variable/noto-serif-sc/index.css').catch(() => { cjkRequested = false })
  }
  landing = false
  byId('home').hidden = true
  document.body.classList.remove('landing')
  clearTimeout(timer)
  invalidate()
  bibliography = refs
  document.querySelector<HTMLDialogElement>('#md-print')?.close()
  latest = undefined
  resetReferences()
  if (restored) bridge?.active(id)
  parts.hidden = true
  parts.replaceChildren()
  token = id
  edgesForRecovery = edges

  clearTimeout(watchdog)
  closePreview()
  view?.destroy()
  worker?.terminate()
  embedded.clear()
  epoch++
  working = false
  changed = false
  entry = name
  const decoded = decode(text)
  session = restored?.session ?? new FileSession(text)
  ;(byId('save') as HTMLButtonElement).disabled = !id && !untitled.has(session)
  if (!demo) document.title = (restored?.name ?? name) + ' · MDTeX'
  bom = decoded.bom
  byId('name').textContent = restored?.name ?? name
  byId('name').title = byId('name').textContent
  let failures = 0,
    asleep = false,
    stopped = false
  const myEpoch = epoch
  function boot(initial?: string) {
    asleep = false
    worker = new Worker(new URL('./workers/native.worker.ts', import.meta.url), { type: 'module' })
    const current = worker
    current.onerror = (e) => {
      e.preventDefault()
      if (current === worker) restart(e.message)
    }
    current.onmessage = (e) => {
      if (current === worker) receive(e)
    }
    send(undefined, initial)
  }
  function restart(reason: string) {
    if (myEpoch !== epoch) return
    clearTimeout(watchdog)
    worker.terminate()
    working = false
    if (++failures > 1) {
      stopped = true
      quick=[{kind:'preview',level:'internal',key:reason,file:entry}]
      updateStatus()
      status.textContent='快速预览暂停'
      mode(false, children.read)
      return
    }
    boot()
  }
  const send = (changes?: Patch[], initial?: string) => {
    if (stopped) return
    if (asleep) {
      boot()
      return
    }
    clearTimeout(watchdog)
    watchdog = window.setTimeout(() => restart('超时'), 12000)
    working = true
    changed = false
    const version = session.revision
    const extra = !changes
      ? {
          files: children.snapshot(),
          edges,
          refs: Object.fromEntries(
            Object.keys(refs)
              .filter((k) => k !== metadata)
              .map((k) => [k, k]),
          ),
        }
      : { modified: children.snapshot(false, true) }
    children.changed.clear()
    worker.postMessage({
      epoch,
      version,
      entry,
      ...extra,
      ...(changes ? { base: version - 1, changes } : { full: initial ?? view.state.doc.toString() }),
    })
  }
  sendActive = send
  const declarations = (all: string[]) =>
    all
      .map((s) =>
        s
          .replace(/(?<!\\)%[^\n]*/g, '')
          .match(/\\graphicspath\s*\{(?:\s*\{[^{}]*\}\s*)+\}|\\(?:includegraphics|pgfimage|plotone)\*?\s*(?:\[[^\]]*\]\s*)?\{[^{}]+\}|\\(?:bibliography|addbibresource|input)\s*(?:\[[^\]]*\]\s*)?\{[^}]+\}|\\printbibliography/g)
          ?.filter((x) => !x.startsWith('\\input') || x.includes('.bbl'))
          .join('\n'),
      )
      .filter(Boolean)
      .join('\n')
  let last = declarations(Object.values(files)),
    ticket = 0
  const refresh = async (source: string) => {
    if (!token || !bridge || myEpoch !== epoch || !source) return
    const n = ++ticket
    try {
      const next = await bridge.references(token, source)
      if (myEpoch !== epoch || n !== ticket || !next || (next[metadata] === refs[metadata] && next['\0unavailable']===refs['\0unavailable'])) return
      if(refs[metadata]?.includes('"inline":true')){
        if(next['\0unavailable']===refs['\0unavailable'])return
        const kept={...refs}
        if(next['\0unavailable'])kept['\0unavailable']=next['\0unavailable']
        else delete kept['\0unavailable']
        bibliography=refs=kept
        if(working)changed=true
        else send()
        return
      }
      if (refs['\0cross']) next['\0cross'] = refs['\0cross']
      bibliography = refs = next
      if (working) changed = true
      else send()
    } catch {
      /* Keep the last usable catalogue during an external build. */
    }
  }
  let blurTime = 0
  window.onblur = () => {
    blurTime = Date.now()
  }
  window.onfocus = () => {
    if (last && blurTime && Date.now() - blurTime > 450) void refresh(last)
  }
  const childEdit = () => {
    invalidate()
    session.revision++
    scheduleRecovery()
    notice.textContent = '子文件有未保存修改'
    if (working) changed = true
    else send([])
  }
  children = restored?.children ?? new Children(files, entry, childEdit)
  children.onChange = childEdit
  savedChildren = restored?.savedChildren ?? children.snapshot(true)
  const start = /\\begin\{document\}\s*/.exec(decoded.text)
  const anchor = start ? start.index + start[0].length : 0
  const state =
    restored?.state.update({ effects: [publish.of([]), searchLanguage.reconfigure(searchPhrases())] }).state ??
    EditorState.create({
      doc: decoded.text,
      selection: { anchor },
      extensions: [
        history(),
        sourceColors.of([]),
        searchLanguage.of(searchPhrases()),
        lineHistory(decoded.endings),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        EditorView.lineWrapping,
        controls,
        projection,
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return
          if (split && !split.joined) split.preview.dispatch({ changes: update.changes })
          invalidate()
          session.revision++
          scheduleRecovery()
          notice.textContent = desk ? '' : '有未保存修改'
          if (working) {
            changed = true
            return
          }
          const patches: Patch[] = []
          update.changes.iterChanges((from, to, _a, _b, insert) =>
            patches.push({ from, to, insert: insert.toString() }),
          )
          sendActive(patches)
        }),
      ],
    })
  // Parse while CodeMirror builds its DOM. Worker messages are delivered after
  // this synchronous mount, and the initial text belongs to this exact state.
  if (desk && !id && !text) asleep = true
  else boot(state.doc.toString())
  view = new EditorView({ parent: document.querySelector('main')!, state })
  mode(!restored?.source, children.read)
  refreshTabs()
  let restoreScroll = restored?.scroll
  status.textContent = '正在解析'
  function receive({ data }: MessageEvent) {
    if (data.epoch !== epoch) return
    clearTimeout(watchdog)
    working = false
    if (data.error || !data.report) {
      restart(data.error ?? '版本失配')
      return
    }
    failures = 0
    if (changed) {
      if (location.search === '?measure')
        document.body.dataset.merged = String(Number(document.body.dataset.merged ?? 0) + 1)
      send()
      return
    }
    const report: Report & { occurrences: Occurrence[]; findings:Finding[] } = data.report
    const commit = () => {
      if (data.epoch !== epoch || data.version !== session.revision) return
      if (view.composing || [...children.live.values()].some((m) => m.view.composing)) {
        setTimeout(commit, 80)
        return
      }
      goToTarget = async (id, at, end) => {
        const valid = () => data.epoch === epoch && data.version === session.revision
        if (!valid()) {
          notice.textContent = '等待最新解析结果后再定位'
          return
        }
        const chain: Occurrence[] = []
        for (
          let x = report.occurrences.find((o) => o.id === id);
          x?.parent;
          x = report.occurrences.find((o) => o.id === x?.parent)
        )
          chain.unshift(x)
        let current = view
        for (const child of chain) {
          const meta = current.state.field(projection).items.find((i) => i.kind === 'meta')
          if (meta && child.from! < meta.to) current.dispatch({ effects: expandPreamble.of(true) })
          current.dispatch({ effects: EditorView.scrollIntoView(child.from!, { y: 'center' }) })
          let mounted
          for (let i = 0; i < 15 && !mounted; i++) {
            await new Promise((r) => setTimeout(r, 24))
            if (!valid()) return
            mounted = [...children.live.values()].find((m) => m.instance.id === child.id)
          }
          if (!mounted) {
            notice.textContent = '引用所在的子文件暂不可见'
            return
          }
          current = mounted.view
        }
        if (!valid() || at > current.state.doc.length) return
        if(end!=null){
          const line=current.state.doc.lineAt(at)
          const meta=current.state.field(projection).items.find(i=>i.kind==='meta')
          if(meta&&at<meta.to)current.dispatch({effects:expandPreamble.of(true)})
          current.focus()
          current.dispatch({selection:{anchor:Math.min(end,line.to),head:at},userEvent:'move.agent',
            effects:EditorView.scrollIntoView(at,{y:'center'})})
          return
        }
        current.dispatch({
          selection: { anchor: at },
          effects: EditorView.scrollIntoView(at, { y: 'center' }),
        })
        if (!current.state.readOnly) current.focus()
      }
      let pendingModel: Parameters<typeof indexReferences>[0] | undefined
      let objects: Parameters<typeof indexReferences>[2]
      let list = report.occurrences
      quick=previewFindings(report.findings,list,bibliography['\0unavailable'])
      // Both surfaces share the same semantic snapshot. Joining files is a
      // layout operation only, never a change to editable source offsets.
      try {
        list = paperModel(
          list,
          { ...children.snapshot(), [entry]: view.state.doc.toString() },
          report.labels,
          bibliography,
          (model, cross) => {
            pendingModel = model
            objects = cross.destinations
          },
        )
        if (pendingModel) {
          indexReferences(pendingModel, list, objects)
          if(quick.length)quick=previewFindings(quick,[],undefined,objects,pendingModel.records)
        }
      } catch {
        notice.textContent = '部分内容已切回基础预览'
      }
      if (list.length > 1) {
        if (parts.length !== list.length + 1 || list.some((o, i) => parts.options[i + 1]?.value !== o.id)) {
          parts.replaceChildren(
            new Option('定位文件', ''),
            ...list.map((o, i) => new Option(i + 1 + ' · ' + o.file, o.id)),
          )
        }
        parts.hidden = false
      } else parts.hidden = true
      // Navigation closes over the worker report. Keep just one projected tree.
      report.occurrences = list
      report.items = list[0].items
      latest = { revision: data.version, occurrences: list }
      const deps = declarations([view.state.doc.toString(), ...Object.values(children.snapshot())])
      if (deps !== last) {
        last = deps
        void refresh(deps)
      }
      if (!split) children.display(list)
      view.dispatch({ effects: publish.of(list[0].items) })
      previewPaper()
      if (restoreScroll !== undefined) {
        const top = restoreScroll
        restoreScroll = undefined
        requestAnimationFrame(() => {
          if (epoch === myEpoch) view.scrollDOM.scrollTop = top
        })
      }
      updateStatus()
      if(demo)status.textContent='v'+data.version+' · '+report.items.length+' 个对象 · '+report.issues.length+' 项提示'
    }
    commit()
    // Keep the projection, release the speculative parser and rebuild it from
    // the authoritative document on the first edit (never replay a stale patch).
    if (
      desk?.preparing &&
      !working &&
      !changed &&
      data.version === session.revision &&
      !document.hasFocus()
    ) {
      worker.terminate()
      asleep = true
    }
  }
  notice.textContent = children.states.size ? '导出副本仅包含已载入的 TeX 文件' : ''
}
let preparingPrint = false
async function printPreview(quick = false) {
  if (!bridge || preparingPrint || landing || document.querySelector('dialog[open]')) return
  const origin = session, id = currentTab
  const current = () => origin === session && id === currentTab && !landing
  preparingPrint = true
  notice.textContent = '正在生成 PDF…'
  try {
    // An edit can still be in flight when the shortcut is pressed.
    const deadline = performance.now() + 8000
    while (!latest || latest.revision !== session.revision || busy()) {
      if (performance.now() >= deadline) throw Error('文稿尚未完成解析，请稍后再试')
      await new Promise(resolve => setTimeout(resolve, 40))
      if (!current()) return
    }
    const files = { ...children.snapshot(), [entry]: view.state.doc.toString() }
    const paper = joinPaper(latest.occurrences, files)
    const { texPrintHtml } = await import('./editor/tex/printPaper')
    if (!current()) return
    const html = await texPrintHtml(paper, view)
    if (!current()) return
    const payload: MdtexPdfPrintPayload = {
      documentPath: null, title: byId('name').textContent || entry, html,
      mode: quick ? 'export' : 'preview', en: false, themeMode: 'paper', tex: true, token,
    }
    const result = await bridge.printPdf(payload)
    if (!current()) return
    notice.textContent = ''
    if (!result.ok) {
      notice.textContent = result.message
    } else if ('pdf' in result) {
      const { openPrintPreview } = await import('./lib/printPreview')
      if (current()) await openPrintPreview(result.pdf, payload, bridge.printPdf)
    } else if ('outputPath' in result) confirmSave(notice, '已导出 PDF')
  } catch (error) {
    if (current()) notice.textContent = error instanceof Error ? error.message : String(error)
  } finally {
    preparingPrint = false
  }
}
byId('print').onclick = () => void printPreview()
function home() {
  if (demo) {
    load('编号示例.tex', demo)
    return
  }
  load('未命名.tex', '')
  if (recoveryBlocked) return
  landing = true
  refreshTabs()
  byId('home').hidden = false
  document.body.classList.add('landing')
  document.title = 'MDTeX'
}
function createPaper(template='') {
  if (busy()) return
  if (!landing) {
    park()
    currentTab = ++nextTab
  }
  const name = '未命名' + (++sequence > 1 ? ' ' + sequence : '') + '.tex'
  const content = template || '\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\n\n\\end{document}\n'
  load(name, content)
  untitled.add(session)
  if(template)session.saved=-1
  ;(byId('save') as HTMLButtonElement).disabled = false
  view.dispatch({ selection: { anchor: content.indexOf('\n\n') + 1 }, effects: localEdit.of(true) })
  view.focus()
  recoverable()
}
byId('start-open').onclick = () => (desk ? desk.send('open') : void openPaper())
byId('start-new').onclick = () => (desk ? newMenu(byId('start-new')) : createPaper())
byId('new-tab').onclick = () => createPaper()
async function init() {
  try {
    const saved = localStorage.getItem(draftKey)
    if (saved) {
      const data = JSON.parse(saved)
      const drafts: Draft[] = data.schema === 2 ? data.drafts : [data]
      if (
        !drafts.length ||
        drafts.some(
          (d) =>
            typeof d.files?.[d.entry] !== 'string' ||
            Object.values(d.files).some((v) => typeof v !== 'string'),
        )
      )
        throw Error('损坏')
      const api=drafts.some(d=>d.reviewData)?await import('./lib/agentReview'):undefined
      for (const draft of drafts.reverse()) {
        if (view) {
          park()
          currentTab = ++nextTab
        }
        load(draft.entry, draft.files[draft.entry], draft.files, draft.edges)
        byId('name').textContent='恢复的草稿 · '+draft.entry
        if(draft.reviewData)api?.restoreReview(view,draft.reviewData)
        session.baseline = ''
        session.saved = -1
      }
      refreshTabs()
      notice.textContent = '已恢复草稿，请导出副本后再打开原件'
      return
    }
  } catch {
    recoveryBlocked = true
  }
  home()
  if (recoveryBlocked) notice.textContent = '旧恢复数据无法读取，已保护原记录。请手动导出。'
}
window.addEventListener('cross-file-rejected', () => {
  notice.textContent = '已阻止跨文件修改，请分别编辑各文件'
})
installBar(document.documentElement, {
  lock: () => mode(view.state.field(projection).enabled, !children.read),
  source: () => {
    const pos = capture(view)
    mode(!view.state.field(projection).enabled, children.read)
    if (!children.read) view.focus()
    restore(view, pos)
  },
  measure: () => {
    view?.requestMeasure()
    split?.preview.requestMeasure()
  },
  save: () => void save(true),
  search: () => openSearchPanel(view),
})
let currentLanguage = preferences().language
window.addEventListener('preferences-changed', () => {
  if (currentLanguage === preferences().language) return
  currentLanguage = preferences().language
  if (view?.dom.isConnected) view.dispatch({ effects: searchLanguage.reconfigure(searchPhrases()) })
})
byId('document').innerHTML = documentMenuIcons
byId('document').onclick = () =>
  documentMenu(
    byId('document'),
    () => void save(false),
    [
      ['proof','编译并预览 PDF','Ctrl+Enter',()=>void compileProof()],
      ['problems','文稿诊断', '',()=>void problems()],
      ['library', '参考文献', '', () => byId('library').click()],
      ['print', '打印与导出…', 'Ctrl+P', () => byId('print').click()],
    ],
    '导出副本…',
  )
const recovered=init()
window.addEventListener('mdtex-review-changed',()=>{if(!landing)scheduleRecovery()})
if (location.search === '?measure') {
  window.addEventListener('measure', async () => {
    try {
      const { measure } = await import('./editor/tex/measure')
      const result = await measure(view, () => session.revision)
      document.body.dataset.measurement = JSON.stringify(result)
    } catch (e) {
      document.body.dataset.measurement = JSON.stringify({ error: String(e) })
    }
  })
}
let opening = false
byId('open').onclick = () => openPaper()
byId('add').onclick = () => openPaper(undefined, true)
async function closeTab(approvedByHost = false) {
  if (!bridge || busy() || landing) return
  opening = true
  const main = document.querySelector('main')!
  main.inert = true
  let approved = false
  try {
    approved = approvedByHost || !dirty() || (await bridge.discard())
  } finally {
    main.inert = false
    opening = false
  }
  if (!approved) return
  if (token) bridge.release(token)
  const id = parked.keys().next().value
  if (id !== undefined) switchTab(id, true)
  else {
    bridge.active()
    home()
    recoverable()
  }
}
byId('close').onclick = () => void closeTab()
bridge?.onOpen((ticket) => void openPaper(ticket, !!token || dirty()))
async function openPaper(ticket?: string, add = false) {
  if (!bridge || busy()) return
  opening = true
  const main = document.querySelector('main')!
  main.inert = true
  try {
    if (!add && dirty() && !(await bridge.discard())) return
    const file = await bridge.open(ticket)
    if (file) {
      if (add && !landing) {
        park()
        currentTab = ++nextTab
      } else if (token) bridge.release(token)
      load(file.entryId, file.files[file.entryId], file.files, file.edges, file.token, file.refs)
      recoverable()
    }
  } catch (e) {
    notice.textContent = String(e)
  } finally {
    main.inert = false
    opening = false
  }
}
async function save(inPlace = false) {
  if (!bridge || opening || landing) return
  if(reviewing(view.state)){notice.textContent='请先接受或拒绝 AI 助手修改，再保存。';return}
  const version = session.revision,
    owner = session
  if (saving) return
  saving = true
  refreshTabs()
  try {
    const data = raw()
    const subs = children.snapshot(true)
    if (inPlace && token) {
      const targets = await bridge.commit(token, { ...subs, [entry]: data })
      if (owner !== session) return
      savedChildren = subs
      session.baseline = data
      session.saved = version
      recoverable()
      if (dirty()) notice.textContent = '已保存旧版本，仍有修改'
      else confirmSave(notice, targets.length === 1 ? '已保存' : '已保存 ' + targets.length + ' 个文件')
      return
    }
    const first = inPlace && untitled.has(session) && !children.states.size
    const result = await bridge.save(
      children.states.size ? { ...subs, [entry]: data } : data,
      first ? entry : undefined,
    )
    const file = typeof result === 'string' ? result : result?.name
    if (!file || owner !== session) return
    savedChildren = subs
    session.baseline = data
    session.saved = version
    if (token) bridge.release(token)
    token = typeof result === 'object' ? result?.token : undefined
    untitled.delete(session)
    ;(byId('save') as HTMLButtonElement).disabled = !token
    if (!demo) document.title = file + ' · MDTeX'
    byId('name').textContent = file
    recoverable()
    byId('name').title = file
    if (dirty()) notice.textContent = '已导出先前版本，仍有修改'
    else confirmSave(notice, token ? '已保存' : '已导出副本')
  } catch (e) {
    notice.textContent = String(e)
  } finally {
    saving = false
    refreshTabs()
  }
}
window.addEventListener('keydown', (e) => {
  if (e.isComposing||e.keyCode===229||document.querySelector('dialog[open]')) return
  if (primary(e) && e.key.toLowerCase() === 'n') {
    e.preventDefault()
    createPaper()
    return
  }
  if (landing && !(primary(e) && e.key.toLowerCase() === 'o')) return
  if (primary(e) && !e.altKey && e.key.toLowerCase() === 'p') {
    e.preventDefault()
    if (!e.repeat && !e.isComposing) void printPreview(e.shiftKey)
    return
  }
  if (primary(e) && e.key.toLowerCase() === 'w') {
    e.preventDefault()
    void closeTab()
  }
  if (primary(e) && e.key === 'Tab') {
    e.preventDefault()
    const ids = [...parked.keys(), currentTab].sort((a, b) => a - b)
    switchTab(ids[(ids.indexOf(currentTab) + (e.shiftKey ? -1 : 1) + ids.length) % ids.length])
  }
  if (primary(e) && e.key.toLowerCase() === 'o') {
    e.preventDefault()
    void openPaper(undefined, e.shiftKey)
  }
  if (primary(e) && e.key.toLowerCase() === 's') {
    e.preventDefault()
    void save(!e.shiftKey)
  }
})

if (desk) {
  byId('document').after(parts)
  desk.listen(async (action, data) => {
    await recovered
    if(action==='agentBuffer'){
      const req=JSON.parse(data)
      const api=req.changes||req.review?await import('./lib/agentReview'):null
      const id=Number(req.id)
      const parkedTab=parked.get(id)
      const state=id===currentTab?view.state:parkedTab?.state
      if(landing||!state||busy()||preparingPrint)throw Error('文稿正忙或已关闭')
      if(!api)return {...paneState(),buffer:{text:state.doc.toString(),locked:state.readOnly}}
      const {tr,result}=api.textOperation(state,req,parkedTab?undefined:view)
      if(!tr)return {...paneState(),buffer:result}
      if(parkedTab){
        const doc=parkedTab.draft
        const old=doc.files[doc.entry]
        doc.files[doc.entry]=serialize(tr.newDoc,tr.state.field(endings),decode(old).bom)
        parkedTab.state=tr.state
        parkedTab.session.revision++
        parkedTab.dirty=true
      }else view.dispatch(tr)
      recoverable()
      return {...paneState(),buffer:result}
    }
    if(action==='diskUpdate'){
      const {id,patch}=JSON.parse(data) as {id:string;patch:Record<string,string>}
      const result=(disk:string)=>({...paneState(),disk})
      if(Number(id)!==currentTab||landing||Object.keys(patch).some(k=>k!==entry&&!children.states.has(k)))return result('fallback')
      if(busy()||preparingPrint)return result('pending')
      if(dirty())return result('dirty')
      const before=session.revision
      for(const [key,text] of Object.entries(patch))if(key!==entry){
        children.external(key,text);savedChildren[key]=text
      }
      if(Object.hasOwn(patch,entry)){
        const raw=patch[entry],decoded=decode(raw)
        bom=decoded.bom
        applyDisk(view,view.state.doc.toString(),decoded.text,[diskEndings.of(decoded.endings)])
        session.baseline=raw
      }
      if(before===session.revision&&children.changed.size){
        invalidate()
        session.revision++
        if(working)changed=true
        else sendActive([])
      }
      session.saved=session.revision
      scheduleRecovery()
      return result('applied')
    }
    if(action==='convertPrint')void printPreview()
    if(action==='convertSource'){
      if(Number(data)!==currentTab||busy())throw Error('请完成输入后再转换')
      return {items:[],active:'',text:view.state.doc.toString(),children:children.snapshot(),entry}
    }
    if (action === 'theme') showAppearance()
    else if (action === 'snapshot' || action === 'flush') {
      if (busy()) throw Error('请先完成当前输入或保存。')
      if (!landing) recoverable()
    } else if (action === 'open') await openPaper(data, true)
    else if (action === 'new') createPaper(data)
    else if (action === 'beginEditing') view.focus()
    else if (action === 'select') switchTab(Number(data))
    else if (action === 'close') {
      if (busy()) throw Error('当前文稿仍在编辑中。')
      if (Number(data) === currentTab) await closeTab(true)
      else {
        const item = parked.get(Number(data))
        if (item?.token) bridge?.release(item.token)
        parked.delete(Number(data))
        recoverable()
      }
    } else if (action === 'save') await save(!!token || untitled.has(session))
    else if(action==='saveAs')await save(false)
    return paneState()
  })
  void recovered.then(()=>{ connected = true; refreshTabs() })
}
