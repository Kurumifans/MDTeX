import {recordOrigin} from '../lib/readingPosition'
import {primary} from '../lib/commands'
import { wordHistory } from './wordHistory'
import { Text } from '@codemirror/state'
import { dismissMenus } from '../lib/menus'
import { installBar, paintLock } from '../lib/documentBar'
import { initAppearance, showAppearance } from '../lib/appearance'
import type { archive, Entry } from './archive'
import { openText } from './plain'
import type { setupWordTools } from './wordTools'
import type { openWord } from './word'
import {formatOf} from '../lib/formats'
import type { openEpub } from './epub'

import { documentSearch } from './find'
import './reader.css'
import {reviewing,reviewInfo,reviewSnapshot} from '../lib/reviewSlot'
import { confirmSave, desk, type PaneState } from '../desk'
import '../pane.css'
import { setupLayout, syncOutline, updateProgress } from './layout'

type Info = {
  preparing?: boolean
  checkpoint?:boolean
  untitled: boolean
  name: string
  type: string
  id: string
  info: string
}
declare global {
  interface Window {
    reader: {
      empty: boolean
      chunk(id: string): Promise<{ legacy?: boolean; text: string; last: boolean; info: string }>
      peek(id: string): Promise<string | null>
      sample(id: string): void
      load(
        id: string,
        legacy?: boolean,
      ): Promise<Info & { stream?: boolean; chapter?: number; data: Uint8Array | string }>
      review(id:string, action:'read'|'write'|'clear',value?:unknown): Promise<unknown>
      save(id: string, data: Uint8Array | string, as: boolean): Promise<Info | null>
      action(key: string, value?: unknown): void
      onEvent(handler: (key: string, value: boolean) => void): void
    }
  }
}
import { installDesktop } from '../desktop'
import shellHTML from '../../workspace.html?raw'
if (window.desktop) {
  const shell = new DOMParser().parseFromString(shellHTML, 'text/html').getElementById('shell')!
  for (const img of shell.querySelectorAll('img')) {
    img.src = './app-icon-24.png'
    img.removeAttribute('srcset')
  }
  document.body.prepend(shell)
  installDesktop()
}
const api = window.reader
const byId = (id: string) => document.getElementById(id)!
const page = byId('page')
const main = page.parentElement!
const aside = document.querySelector('aside')!
let text: ReturnType<typeof openText> | undefined
let word: Awaited<ReturnType<typeof openWord>> | undefined
let details: Info,
  dirty = false,
  busy = false,
  locked = false,
  revision = 0,
  ready = false
let zoom = 100
function title() {
  const name = (dirty ? '● ' : '') + details.name
  byId('bookname').textContent = details.name.replace(/\.[^.]+$/, '')
  document.body.classList.toggle('dirty', dirty)
  document.title = name + ' — MDTeX'
  if (ready) desk?.publish(paneState())
}
function message(s: string) {
  byId('warning').hidden = !s
  byId('warning').textContent = s
}
function rememberDraft(doc:Model) {
  clearTimeout(doc.timer)
  if(doc.details.untitled||doc.details.checkpoint||(!doc.review&&!reviewInfo(doc.text?.editor.state)&&!doc.staged))return
  doc.timer=window.setTimeout(()=>{
    if(models.get(doc.id)!==doc||busy){if(busy)rememberDraft(doc);return}
    const review=reviewSnapshot(doc.text?.editor.state)
    const dirtyNow=doc===current?dirty:doc.dirty
    const value=dirtyNow&&doc.review?.summary?doc.review.inspect({action:'checkpoint'},false):
      dirtyNow&&review?{text:doc.text!.value(),review}:undefined
    if(!value&&!doc.staged)return
    doc.staged=!!value
    void api.review(doc.id,value?'write':'clear',value).catch(e=>{if(current===doc)message(String(e))})
  },360)
}
window.addEventListener('mdtex-review-changed',()=>{
  for(const doc of models.values())if(doc.visible)rememberDraft(doc)
})
async function restoreDraft(doc:Model){
  if(!doc.details.checkpoint||doc.error)return
  page.inert=true
  try{
    const value=await api.review(doc.id,'read') as {text:string;review?:unknown}
    if(!value||typeof value.text!=='string'||doc!==current)throw Error('恢复内容不完整')
    if(doc.word?.canEdit&&doc.binding){
      const {wordReview}=await import('./wordReview')
      doc.review=wordReview(doc.word,doc.binding,()=>doc===current)
      doc.review.restore(value)
    }else if(doc.text){
      const {restoreReview}=await import('../lib/agentReview')
      restoreReview(doc.text.editor,value.review,value.text)
    }else throw Error('文稿当前无法编辑，已保留恢复记录。')
    doc.details.checkpoint=false
    doc.staged=true
    doc.dirty=dirty=true
    title()
    message('已恢复审阅草稿，尚未写入原文件。')
  }catch(e){message(String(e))}
  finally{page.inert=false}
}
function changed() {
  if(current)rememberDraft(current)
  revision++
  search.reset(false)
  if (!dirty) {
    dirty = true
    title()
  }
  byId('state').textContent = '未保存'
}
function setZoom(n: number) {
  zoom = Math.max(60, Math.min(240, n))
  updateProgress()
  if (page.classList.contains('txt')) {
    page.style.fontSize = (18 * zoom) / 100 + 'px'
    text?.measure()
  } else page.style.zoom = String(zoom / 100)
}
function toggleLock() {
  const button = byId('lock')
  if (!ready || button.hidden) return
  locked = !locked
  text?.lock(locked)
  word?.lock(locked)
  current?.review?.show()
  paintLock(locked)
  if(ready)desk?.publish(paneState())
}
function outline(entries: Entry[], current = -1) {
  const nav = document.querySelector('nav')!
  const keepOpen = !aside.hidden
  const filter = byId('filter') as HTMLInputElement
  nav.replaceChildren()
  byId('outline').hidden = true
  aside.hidden = true
  if (!entries.length) {
    filter.value = ''
    syncOutline()
    return
  }
  byId('outline').hidden = false
  aside.hidden = !keepOpen && !page.classList.contains('epub')
  byId('filter').hidden = entries.length < 8
  if (filter.hidden) filter.value = ''
  byId('empty').hidden = true
  for (const [i, entry] of entries.entries()) {
    const button = document.createElement('button')
    button.textContent = button.title = entry.label
    button.style.setProperty('--depth', String(Math.min(3, entry.depth ?? 0)))
    if (i === current) button.className = 'current'
    button.onclick = () => {
      try {
        recordOrigin()
        entry.go()
        nav.querySelectorAll('button').forEach((b) => b.classList.toggle('current', b === button))
        message('')
      } catch (err) {
        message(String(err))
      }
    }
    nav.append(button)
  }
  if (filter.value) filter.dispatchEvent(new Event('input'))
  syncOutline()
}

// The mounted page and the detached staging container share a single
// renderer. No standby document can change the toolbar or the active editor.
type Book = ReturnType<typeof openEpub>
type Model = {
  focus?: HTMLElement
  timer?:number
  staged?:boolean
  review?: ReturnType<typeof import('./wordReview').wordReview>
  binding?: ReturnType<typeof wordHistory>
  error?: string
  id: string
  details: Info
  root: HTMLElement
  book?: Book
  word?: typeof word
  text?: typeof text
  archive?: Pick<ReturnType<typeof archive>, 'dispose'>
  unlocked?:Uint8Array
  source?: string | Text
  entries: Entry[]
  dirty: boolean
  locked: boolean
  visible: boolean
  outlineOpen?: boolean
}
const models = new Map<string, Model>()
let current: Model | undefined
let binding = new AbortController()
let wordComposing=false
page.addEventListener('compositionstart',()=>{if(word)wordComposing=true})
page.addEventListener('compositionend',()=>{wordComposing=false})
const fonts = () => import('@fontsource-variable/noto-serif-sc/index.css')
let tools = false
let setupTools: typeof setupWordTools

function park() {
  if (!current) return
  const password = page.querySelector<HTMLInputElement>('.book-unlock input')
  if (password) password.value = ''
  current.focus =
    document.activeElement instanceof HTMLElement && page.contains(document.activeElement)
      ? document.activeElement
      : undefined
  wordComposing=false
  current.review?.hide()
  binding.abort()
  hideSearch()
  byId('format').hidden = true
  current.dirty = dirty
  current.locked = locked
  current.outlineOpen = !aside.hidden
  current.root.replaceChildren(...Array.from(page.childNodes))
  current = undefined
  text = word = undefined
  ready = false
  dirty = locked = false
  main.scrollTop = 0
  delete main.dataset.chapter
}
function mount(doc: Model) {
  if (current === doc) return
  park()
  current = doc
  binding = new AbortController()
  doc.visible = true
  details = doc.details
  dirty = doc.dirty
  locked = doc.locked
  word = doc.word
  text = doc.text
  page.className = doc.book ? 'epub' : details.type
  page.inert = false
  page.replaceChildren(...Array.from(doc.root.childNodes))
  page.style.zoom = ''
  page.style.fontSize = ''
  setZoom(zoom)
  message('')
  byId('info').textContent = details.info
  byId('author').textContent = doc.book?.author ?? ''
  byId('amount').textContent = doc.book ? '只读' : ''
  byId('book-tools').hidden = !doc.book
  byId('chapters').hidden = !doc.book
  if (!doc.book) byId('position').textContent = ''
  byId('state').textContent = dirty ? '未保存' : word && !word.canEdit ? '受保护 · 只读' : ''
  byId('query').setAttribute('placeholder', doc.book ? '查找当前章节' : '查找')
  query.value = ''
  ;(byId('filter') as HTMLInputElement).value = ''
  aside.hidden = !(doc.outlineOpen ?? !!doc.book)
  byId('search').hidden = !!doc.error || !!page.querySelector('.book-unlock')
  if (doc.error) {
    message(doc.error)
    page.textContent = '无法打开此文件'
  } else if (details.type === 'txt') {
    if (!doc.text) {
      doc.text = openText(
        page,
        doc.source ?? '',
        modified => {
          doc.dirty=modified
          if(current!==doc)return
          if(modified)changed()
          else {revision++;dirty=false;search.reset(false);byId('state').textContent='';title()}
        },
        (items) => {
          doc.entries = items
          if (current === doc) outline(items)
        },
        updateProgress,
      )
      delete doc.source
    }
    text = doc.text
    text.measure()
    text.refresh()
  } else if (word?.canEdit && !tools) {
    setupTools(page, byId('format'))
    tools = true
  }
  outline(doc.entries, doc.book?.active)
  if (doc.outlineOpen === false) aside.hidden = true
  doc.book?.attach(page, binding.signal)
  doc.binding?.(page, binding.signal)
  doc.review?.show()
  if (doc.focus?.isConnected) {
    if (text) text.focus()
    else doc.focus.focus({ preventScroll: true })
  }
  for (const id of ['save', 'lock', 'document']) byId(id).hidden = !(text || word?.canEdit)
  paintLock(locked)
  title()
  if (doc.book?.title) byId('bookname').textContent = doc.book.title
  ready = true
  syncOutline()
}
function release(id: string) {
  const doc = models.get(id)
  if (!doc) return
  if (current === doc) park()
  doc.text?.destroy()
  doc.archive?.dispose()
  doc.root.replaceChildren()
  models.delete(id)
}
async function openBook(loader:string|undefined,type:string,data:Uint8Array,root:HTMLElement,id:string,initial?:number){
  switch(loader){
    case 'mobi':return (await import('./mobi')).openMobi(data,root,id,initial)
    case 'fixed':return (await import('./fixedBook')).openFixed(type,data,root,id,initial)
    case 'fiction':return (await import('./additionalBooks')).openAdditional(type,data,root,id,initial)
    case 'xhtml':return (await import('./xhtml')).openXhtml(data,root,id)
    default:throw Error('此格式尚未注册阅读器。')
  }
}
async function prepare(id: string, background: boolean) {
  let meta = await api.load(id)
  let source: string | Text | undefined
  if (meta.stream) {
    let content = Text.empty
    for (;;) {
      const chunk = await api.chunk(id)
      if (chunk.legacy) {
        meta = await api.load(id, true)
        break
      }
      content = content.append(Text.of(chunk.text.split('\n')))
      if (chunk.last) {
        source = content
        meta.info = chunk.info
        break
      }
    }
  }
  const { data, ...details } = meta
  const root = document.createElement('article')
  const doc: Model = { id, root, details, entries: [], dirty: false, locked: false, visible: false }
  try {
    if (typeof data === 'string' || source !== undefined) doc.source = source ?? String(data)
    else if (details.type !== 'docx') {
      try {
        const kind=formatOf(details.type)
        if (kind?.loader !== 'epub') {
          const opened = await openBook(kind?.loader,details.type,data,root,details.id,details.chapter)
          doc.archive = opened
          doc.book = opened.reader
          details.info = opened.format
          doc.entries = doc.book.entries
        } else {
          const [{ archive }, { openEpub }, { checkRights, zipProtected }] = await Promise.all([
            import('./archive'),
            import('./epub'),
            import('./bookProtection'),
          ])
          const read = (bytes: Uint8Array) => {
            const pkg = archive(bytes, true)
            try {
              checkRights(pkg)
              const book = openEpub(pkg, root, details.id, details.chapter)
              doc.archive = pkg
              doc.book = book
              doc.entries = book.entries
            } catch (err) {
              pkg.dispose()
              throw err
            }
          }
          if (zipProtected(data)) {
            const { passwordForm } = await import('./passwordBook')
            passwordForm(root, data, (bytes) => {
              if (models.get(id) !== doc) return
              read(bytes)
              doc.unlocked=bytes
              doc.outlineOpen = true
              doc.focus = undefined
              if (current === doc) {
                const nodes = Array.from(root.childNodes)
                park()
                root.replaceChildren(...nodes)
                doc.outlineOpen = true
                mount(doc)
              }
            })
          } else read(data)
        }
      } catch (error) {
        doc.error =
          error instanceof Error && /^[\u4e00-\u9fff]/.test(error.message)
            ? error.message
            : '无法解析电子书，请检查文件格式和完整性。'
      }
    } else {
      const [{ archive, blankWord }, { openWord }, toolbar] = await Promise.all([
        import('./archive'),
        import('./word'),
        import('./wordTools'),
      ])
      setupTools = toolbar.setupWordTools
      const pkg = details.untitled ? blankWord() : archive(data)
      doc.archive = pkg
      doc.word = await openWord(
        pkg,
        root,
        () => { if(doc===current)changed(); else doc.dirty=true },
        background
          ? undefined
          : () => {
              // The incomplete sample is never editable.
              park()
              page.className = 'docx'
              page.inert = true
              page.replaceChildren(...Array.from(root.childNodes).map((n) => n.cloneNode(true)))
              api.sample(id)
            },
      )
      doc.entries = doc.word.entries
      if (doc.word.canEdit) doc.binding = wordHistory()
      root.querySelectorAll<HTMLElement>('[data-outline]').forEach((label, i) =>
        label.addEventListener('input', () => {
          if (current !== doc) return
          const btn = document.querySelector('nav')!.children[i] as HTMLButtonElement
          doc.entries[i].label = btn.textContent = btn.title = label.textContent?.trim() || '未命名标题'
        }),
      )
    }
    if (background && details.type !== 'txt') {
      try {
        await fonts()
        const preview = root.textContent?.slice(0, 2400)
        if (preview) {
          await document.fonts.load('18px "Noto Serif SC Variable"', preview)
          if (details.type === 'docx') {
            // Resolve the Latin/CJK fallback chain and shape a short sample
            // before attaching the editable runs. Never mount a hidden editor.
            const sample = document.createElement('span')
            sample.inert = true
            sample.style.cssText =
              'position:fixed;visibility:hidden;contain:layout style paint;top:0;left:0;width:42em;font:17px/1.7 "Times New Roman",var(--serif)'
            sample.textContent = preview.slice(0, 1024)
            document.body.append(sample)
            try {
              sample.getBoundingClientRect()
            } finally {
              sample.remove()
            }
          }
        }
      } catch {
        /* System fonts are available offline. */
      }
    } else if (details.type !== 'txt')
      requestIdleCallback(
        () => {
          void fonts().catch(() => {})
        },
        { timeout: 1000 },
      )
    models.set(id, doc)
    return doc
  } catch (e) {
    doc.archive?.dispose()
    throw e
  }
}
async function load(id: string) {
  if (busy) throw Error('正在保存，请稍候。')
  const preview = new AbortController()
  const before = current
  try {
    const cached = models.get(id)
    if (cached) {
      mount(cached)
      if(cached.details.checkpoint)await restoreDraft(cached)
      return
    }
    const sample = await api.peek(id)
    if (busy) throw Error('正在保存，请稍候。')
    if (sample) {
      park()
      page.className = 'txt txt-sample'
      page.inert = false
      const first = sample.slice(0, 16384)
      page.textContent = first
      main.scrollTop = 0
      if (sample.length > first.length)
        main.addEventListener(
          'scroll',
          () => {
            if (page.classList.contains('txt-sample')) page.append(sample.slice(first.length))
          },
          { once: true, signal: preview.signal },
        )
      api.sample(id)
    }
    const next = await prepare(id, false)
    if (busy) {
      release(id)
      throw Error('正在保存，请稍候。')
    }
    mount(next)
    if(next.details.checkpoint)await restoreDraft(next)
  } catch (err) {
    if (!current && before) mount(before)
    throw err
  } finally {
    preview.abort()
    page.inert = false
  }
}

async function save(as = false, close = false) {
  if (busy || !ready || byId('save').hidden) return
  if(current?.review?.pending||reviewing(text?.editor.state)){message('请先接受或拒绝 AI 助手 修改，再保存。');return}
  if (!dirty && !as && !details.untitled) {
    if (close) api.action('close')
    return
  }
  busy = true
  desk?.publish(paneState())
  const before = revision
  try {
    message('')
    byId('state').textContent = '正在保存…'
    const result = await api.save(current!.id, word ? word.save() : text!.value(), as)
    if (result) {
      current!.details = details = result
      byId('info').textContent = result.info
      if (before === revision) {
        clearTimeout(current!.timer)
        current!.staged=undefined
        text?.saved()
        dirty = false
        desk?.publish(paneState())
      }
      title()
      if (close && !dirty) api.action('close')
    }
    if (result && !dirty) confirmSave(byId('state'), '已保存')
    else byId('state').textContent = dirty ? '未保存' : ''
  } catch (err) {
    message(String(err))
    byId('state').textContent = '保存失败'
  } finally {
    busy = false
    desk?.publish(paneState())
  }
}
const query = byId('query') as HTMLInputElement
const search = documentSearch(page, main, byId('matches'), () => text)
const find = (back = false, next = false) => search.find(query.value, back, next)
function hideSearch() {
  byId('findbar').hidden = true
  byId('matches').textContent = ''
  search.reset()
}
function showSearch() {
  byId('findbar').hidden = false
  query.focus()
  query.select()
  if (query.value) find()
}
query.oninput = () => {
  byId('matches').textContent = ''
  find()
}
query.onkeydown = (e) => {
  if (!e.isComposing&&e.keyCode!==229&&e.key === 'Enter') find(e.shiftKey, true)
}
byId('prevMatch').onclick = () => find(true, true)
byId('nextMatch').onclick = () => find(false, true)
byId('endFind').onclick = hideSearch
initAppearance()
installBar(page, {
  save: () => void save(),
  lock: toggleLock,
  search: showSearch,
  zoom: setZoom,
  measure() {
    text?.measure()
    updateProgress()
  },
})
setupLayout(() => text?.chapter() ?? 0)
window.addEventListener('mdtex-dismiss', hideSearch)
byId('document').onclick = () => {
  dismissMenus()
  void save(true)
}
for (const key of ['min', 'max', 'close', 'open']) byId(key).onclick = () => api.action(key)
api.onEvent((key, value) => {
  if (key === 'max' && typeof value === 'boolean') {
    byId('max').classList.toggle('maximized', value)
    byId('max').title = value ? '还原' : '最大化'
    byId('max').setAttribute('aria-label', byId('max').title)
  }
  if (key === 'closeSave') void save(false, true)
})
window.addEventListener('keydown', (e) => {
  if (e.isComposing||e.keyCode===229||document.querySelector('dialog[open]')) return
  if (e.key === 'Escape' && !byId('findbar').hidden) hideSearch()
  if (!primary(e) || e.altKey) return
  if (locked && word && !(e.target instanceof HTMLInputElement) && ['z', 'y'].includes(e.key.toLowerCase())) {
    e.preventDefault()
    return
  }
  const actions: Record<string, () => void> = {
    s: () => void save(e.shiftKey),
    o: () => api.action('open'),
    w: () => api.action('close'),
    f: () => { if(!byId('search').hidden)byId('search').click() },
  }
  const fn = actions[e.key.toLowerCase()]
  if (fn) {
    e.preventDefault()
    fn()
  }
})
function paneState(): PaneState {
  return {
    active: current?.id ?? '',
    items: Array.from(models.values())
      .filter((d) => d.visible)
      .map((d) => ({
        id: d.id,
        name: d.details.name,
        dirty: d === current ? dirty : d.dirty,
        locked:!!d.book||!!d.error||!!(d.word&&!d.word.canEdit)||(d===current?locked:d.locked),
        review:d.review?.summary??reviewInfo(d.text?.editor.state), saving:d===current&&busy,
      })),
  }
}
async function connect() {
  if (!api.empty) {
    try {
      await load('1')
    } catch (err) {
      page.textContent = '无法打开此文件'
      message(String(err))
      const failed: Model = {
        id: '1',
        error: String(err),
        root: document.createElement('article'),
        details: { id: '', info: '', name: '文档', type: 'txt', untitled: false },
        locked: true,
        dirty: false,
        visible: true,
        entries: [],
      }
      models.set('1', failed)
      current = failed
    }
  }
  desk?.listen(async (action, id) => {
    if(action==='agentBuffer'){
      const req=JSON.parse(id)
      const target=models.get(String(req.id))
      if(target?.word){
        const {wordText,wordReview}=await import('./wordReview')
        if(busy||(wordComposing&&target===current)||!target.visible||models.get(target.id)!==target)throw Error('Word 文稿尚未就绪')
        const readOnly=!target.word.canEdit||(target===current?locked:target.locked)
        if(req.review){
          if(!target.binding)throw Error('文稿暂不可审阅')
          target.review??=wordReview(target.word,target.binding,()=>target===current)
          const result=target.review.inspect(req.review,readOnly)
          return {...paneState(),buffer:result}
        }
        if(!req.changes)return {...paneState(),buffer:{text:wordText(target.word.fields),locked:readOnly}}
        if(readOnly||!target.binding)throw Error('文稿已锁定')
        target.review??=wordReview(target.word,target.binding,()=>target===current)
        target.review.apply(req)
        return {...paneState(),buffer:{count:req.changes.length}}
      }
      const api=req.changes||req.review?await import('../lib/agentReview'):null
      const doc=models.get(String(req.id))
      const editor=doc?.text?.editor
      if(busy||!doc?.visible||!editor||editor.composing)throw Error('文本尚未就绪')
      const readOnly=(doc===current?locked:doc.locked)||editor.state.readOnly
      if(!api)return {...paneState(),buffer:{text:editor.state.doc.toString(),locked:readOnly}}
      if(readOnly&&!['inspect','jump','checkpoint'].includes(req.review?.action))throw Error('文稿已锁定')
      const {tr,result}=api.textOperation(editor.state,req,editor)
      if(tr)editor.dispatch(tr)
      return {...paneState(),buffer:result}
    }
    if(action==='diskUpdate'){
      const patch=JSON.parse(id)
      const result=(disk:string)=>({...paneState(),disk})
      if(!text||!current||current.id!==patch.id)return result('fallback')
      if(busy)return result('pending')
      if(dirty)return result('dirty')
      if(!text.updateFromDisk(patch.text))return result('pending')
      current.details.info=patch.info
      byId('info').textContent=patch.info
      if(query.value)find()
      return result('applied')
    }
    if(action==='convertSource'){
      if(busy||!current||current.id!==id||current.error)throw Error('文档尚未就绪，或该文件无法转换。')
      if(text)return {items:[],active:'',text:text.value()}
      if(word)return {items:[],active:'',bytes:word.canEdit?word.save():undefined}
      if(!current.book)throw Error('请先解锁电子书。')
      return {items:[],active:'',bytes:current.unlocked}
    }
    if (action === 'prepare') {
      await prepare(id, true)
      return { ...paneState(), prepared: id }
    }
    if (action === 'release') {
      if (!models.get(id)?.visible) release(id)
      return paneState()
    }
    if (busy) throw Error('正在保存，请稍候。')
    if (action === 'open' || action === 'select') await load(id)
    if (action === 'close') {
      const doc=models.get(id)
      if(doc){
        clearTimeout(doc.timer)
        if(doc.staged&&!doc.details.checkpoint)await api.review(id,'clear')
      }
      release(id)
    }
    if (action === 'beginEditing' && details?.untitled) {
      text?.focus()
      page.querySelector<HTMLElement>('.word-text')?.focus({ preventScroll: true })
    }
    if (action === 'theme') showAppearance()
    if (action === 'save') await save()
    if (action === 'saveAs') await save(true)
    return paneState()
  })
  desk?.publish(paneState())
}
void connect()
