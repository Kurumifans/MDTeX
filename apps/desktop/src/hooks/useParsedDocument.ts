import { useEffect, useRef, useState } from 'react'
import { parseSourceByFormat } from '../lib/documentParser'
import { parseTexProject } from '../lib/texProject'
import { LatestParseQueue, type ParseInput, type ParseReply } from '../lib/parseProtocol'
import type { ParsedDocumentSource } from '../lib/documentMetadata'

const empty = parseSourceByFormat('', 'markdown')

export function useParsedDocument(input: ParseInput, enabled: boolean) {
  const [result, setResult] = useState<{ input: ParseInput; document: ParsedDocumentSource } | null>(null)
  const queueRef = useRef<LatestParseQueue | null>(null)
  useEffect(() => {
    let disposed = false
    let worker: Worker | null = null
    let inFlight: { id: number; input: ParseInput } | null = null
    const fallback = (request: { id: number; input: ParseInput }) => {
      // Worker failures retain the same parser semantics; never silently drop content.
      void Promise.resolve().then(() => {
        if (disposed) return
        try {
          const value = request.input
          const document = value.project ? parseTexProject(value.project) : parseSourceByFormat(value.source, value.format)
          document.diagnostics.push({ severity: 'warning', line: 1, code: 'PARSER_WORKER_UNAVAILABLE', message: 'Background parser unavailable; using the foreground parser.' })
          queue.receive({ id: request.id, document })
        } catch (error) { queue.receive({ id: request.id, error: String(error) }) }
      })
    }
    let attempted=false
    const queue = new LatestParseQueue(request => {
      // Small stand-alone Markdown already has its parser in the renderer.
      // Keep the worker for projects, large sources and complex formats.
      if (!worker && !request.input.project && request.input.format==='markdown' && request.input.source.length<=8192) {
        queueMicrotask(()=>{
          if(disposed)return
          try { queue.receive({id:request.id,document:parseSourceByFormat(request.input.source,request.input.format)}) }
          catch(e){queue.receive({id:request.id,error:String(e)})}
        })
        return
      }
      if(!attempted) launch()
      inFlight = request
      if (worker) worker.postMessage(request)
      else fallback(request)
    }, (value, reply) => {
      if (disposed) return
      const document = reply.document ?? {
        ...empty,
        body: '```tex\n' + value.source.replace(/```/g, '` ` `') + '\n```',
        diagnostics: [{ severity: 'error' as const, line: 1, code: 'PARSER_FAILURE', message: reply.error ?? 'Parser failed; source retained.' }],
      }
      setResult({ input: value, document })
    })
    function launch(){
    attempted=true
    try {
      worker = new Worker(new URL('../workers/documentParser.worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = (event: MessageEvent<ParseReply>) => queue.receive(event.data)
      worker.onerror = event => {
        event.preventDefault()
        worker?.terminate()
        worker = null
        if (inFlight) fallback(inFlight)
      }
    } catch { worker = null }
    }
    queueRef.current = queue
    return () => { disposed = true; queue.invalidate(); worker?.terminate(); queueRef.current = null }
  }, [])
  useEffect(() => {
    if (enabled) queueRef.current?.enqueue(input)
    else queueRef.current?.invalidate()
  }, [input, enabled])
  return { document: result?.document ?? empty, pending: !enabled || result?.input !== input }
}
