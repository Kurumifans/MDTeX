import { useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  completeTextInput,
  getTextInputRequest,
  subscribeTextInput,
  type TextInputRequest,
} from '../lib/textInputDialog'
import type { LanguageMode } from '../lib/uiText'

function TextInputPrompt({ request, languageMode }: {
  request: TextInputRequest
  languageMode: LanguageMode
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState(request.defaultValue)
  const labelId = `text-input-label-${request.id}`

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialog.showModal()
    inputRef.current?.focus()
    inputRef.current?.select()
    return () => {
      if (dialog.open) dialog.close()
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true })
    }
  }, [])

  function handleKeyDown(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key === 'Enter' && event.nativeEvent.isComposing) {
      event.preventDefault()
      return
    }
    if (event.key !== 'Tab') return
    const focusable = dialogRef.current?.querySelectorAll<HTMLElement>('input, button:not([disabled])')
    if (!focusable?.length) return
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if ((event.shiftKey && document.activeElement === first) || (!event.shiftKey && document.activeElement === last)) {
      event.preventDefault()
      const target = event.shiftKey ? last : first
      target.focus()
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="text-input-dialog"
      aria-labelledby={labelId}
      onKeyDown={handleKeyDown}
      onCancel={(event) => {
        event.preventDefault()
        completeTextInput(request.id, null)
      }}
    >
      <form onSubmit={(event) => {
        event.preventDefault()
        completeTextInput(request.id, value)
      }}>
        <label id={labelId} htmlFor={`text-input-${request.id}`}>{request.message}</label>
        <input
          id={`text-input-${request.id}`}
          ref={inputRef}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
        <div className="text-input-dialog-actions">
          <button type="button" onClick={() => completeTextInput(request.id, null)}>
            {languageMode === 'zh' ? '取消' : 'Cancel'}
          </button>
          <button type="submit" className="primary">
            {languageMode === 'zh' ? '确定' : 'OK'}
          </button>
        </div>
      </form>
    </dialog>
  )
}

export function TextInputDialog({ languageMode }: { languageMode: LanguageMode }) {
  const request = useSyncExternalStore(subscribeTextInput, getTextInputRequest, getTextInputRequest)
  return request ? createPortal(
    <TextInputPrompt key={request.id} request={request} languageMode={languageMode} />,
    document.body,
  ) : null
}
