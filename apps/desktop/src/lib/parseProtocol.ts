import type { DocumentFormat } from './documentFormat'
import type { ParsedDocumentSource } from './documentMetadata'
import type { TexProjectSnapshot } from './texProject'

export type ParseInput = { source: string; format: DocumentFormat; project: TexProjectSnapshot | null }
export type ParseReply = { id: number; document?: ParsedDocumentSource; error?: string }

// At most one running task and one replacement. Do not accumulate every keystroke.
export class LatestParseQueue {
  private nextId = 0
  private running: number | null = null
  private latest: { id: number; input: ParseInput } | null = null
  private send: (request: { id: number; input: ParseInput }) => void
  private publish: (input: ParseInput, reply: ParseReply) => void
  constructor(send: (request: { id: number; input: ParseInput }) => void,
    publish: (input: ParseInput, reply: ParseReply) => void) { this.send = send; this.publish = publish }
  enqueue(input: ParseInput) {
    this.latest = { id: ++this.nextId, input }
    this.pump()
  }
  invalidate() { this.latest = null }
  receive(reply: ParseReply) {
    if (reply.id !== this.running) return
    this.running = null
    if (this.latest?.id === reply.id) {
      const input = this.latest.input
      this.latest = null
      this.publish(input, reply)
    }
    this.pump()
  }
  private pump() {
    if (this.running !== null || !this.latest) return
    this.running = this.latest.id
    this.send(this.latest)
  }
}
