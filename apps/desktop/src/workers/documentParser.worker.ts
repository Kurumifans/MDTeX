import { parseSourceByFormat } from '../lib/documentParser'
import { parseTexProject } from '../lib/texProject'
import type { ParseInput, ParseReply } from '../lib/parseProtocol'

self.onmessage = (event: MessageEvent<{ id: number; input: ParseInput }>) => {
  const { id, input } = event.data
  try {
    const document = input.project ? parseTexProject(input.project) : parseSourceByFormat(input.source, input.format)
    self.postMessage({ id, document } satisfies ParseReply)
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) } satisfies ParseReply)
  }
}
