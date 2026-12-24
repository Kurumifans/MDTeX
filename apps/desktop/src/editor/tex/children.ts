import { EditorState } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { history, historyKeymap, defaultKeymap } from '@codemirror/commands'
import {diskTransaction} from '../../lib/externalEdit'
import { decode, serialize, endings, lineHistory, restore } from '../../document/fileSession'
import { embedded, projection, publish, controls, reading } from './projection'
import type { Occurrence } from '../../tex/semantics/analyze'

type Mounted = { view: EditorView; instance: Occurrence }
export class Children {
  states = new Map<string, EditorState>()
  boms = new Map<string, string>()
  live = new Map<HTMLElement, Mounted>()
  read = false
  preview = false
  changed = new Set<string>()
  onChange: () => void
  constructor(files: Record<string, string>, entry: string, onChange: () => void) {
    this.onChange = onChange
    for (const [key, raw] of Object.entries(files)) {
      if (key === entry) continue
      const d = decode(raw)
      this.boms.set(key, d.bom)
      this.states.set(
        key,
        EditorState.create({
          doc: d.text,
          extensions: [
            projection,
            controls,
            history(),
            lineHistory(d.endings),
            keymap.of([...defaultKeymap, ...historyKeymap]),
            EditorView.lineWrapping,
            EditorView.updateListener.of((update) => {
              if (!update.docChanged) return
              this.states.set(key, update.state)
              this.changed.add(key)
              for (const { view, instance } of this.live.values()) {
                if (view === update.view || instance.file !== key) continue
                // Share the text and history. Never borrow the origin's numbering.
                view.setState(update.state.update({ effects: publish.of([]) }).state)
              }
              this.onChange()
            }),
          ],
        }),
      )
    }
  }
  external(key:string,raw:string){
    const state=this.states.get(key)!
    const decoded=decode(raw)
    const next=state.update(diskTransaction(state.doc.toString(),decoded.text,[restore.of(decoded.endings)])).state
    this.states.set(key,next)
    this.boms.set(key,decoded.bom)
    this.changed.add(key)
    for(const m of this.live.values())if(m.instance.file===key){
      m.view.setState(next.update({effects:[reading.of(this.read||this.preview),publish.of([])]}).state)
    }
  }
  snapshot(raw = false, onlyChanged = false) {
    const result: Record<string, string> = Object.create(null)
    for (const [key, state] of this.states) {
      if (onlyChanged && !this.changed.has(key)) continue
      result[key] = raw
        ? serialize(state.doc, state.field(endings), this.boms.get(key)!)
        : state.doc.toString()
    }
    return result
  }
  display(list: Occurrence[]) {
    for (const instance of list.slice(1).reverse()) {
      const file = instance.file
      embedded.set(instance.id, {
        mount: (host) => {
          const label = document.createElement('small')
          label.textContent = file
          host.append(label)
          const state = this.states.get(file)!
          const view = new EditorView({
            parent: host,
            state: state.update({ effects: [reading.of(this.read || this.preview), publish.of(instance.items)] }).state,
          })
          this.live.set(host, { view, instance })
        },
        unmount: (host) => {
          this.live.get(host)?.view.destroy()
          this.live.delete(host)
        },
      })
    }
    for (const [host, m] of [...this.live]) {
      if (!this.live.has(host)) continue
      const next = list.find((x) => x.id === m.instance.id)
      if (next && next.file === m.instance.file) {
        m.instance = next
        m.view.dispatch({ effects: publish.of(next.items) })
      }
    }
  }
}
