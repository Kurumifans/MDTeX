export type TextInputRequest = Readonly<{
  id: number
  message: string
  defaultValue: string
}>

type PendingRequest = {
  request: TextInputRequest
  resolve: (value: string | null) => void
}

const pendingRequests: PendingRequest[] = []
const listeners = new Set<() => void>()
let nextRequestId = 0

function notifyListeners() {
  for (const listener of listeners) listener()
}

/** Electron does not implement window.prompt; the application hosts this queue. */
export function requestTextInput(message: string, defaultValue = ''): Promise<string | null> {
  return new Promise((resolve) => {
    pendingRequests.push({
      request: { id: ++nextRequestId, message, defaultValue },
      resolve,
    })
    notifyListeners()
  })
}

export function getTextInputRequest(): TextInputRequest | null {
  return pendingRequests[0]?.request ?? null
}

export function subscribeTextInput(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function completeTextInput(id: number, value: string | null): void {
  // A late close/submit event from an old dialog must not resolve the next one.
  const pending = pendingRequests[0]
  if (!pending || pending.request.id !== id) return
  pendingRequests.shift()
  notifyListeners()
  pending.resolve(value)
}
