import { useCallback, useEffect, useRef, useState } from 'react'

/** Keep parent navigation and browser reload protection in sync with request edits. */
export function useRequestPanelGuard(dirty: boolean, onBusyChange?: (busy: boolean) => void, onDirtyChange?: (dirty: boolean) => void) {
  const [busy, setBusy] = useState(false)
  const callbacks = useRef({ onBusyChange, onDirtyChange })
  const current = useRef({ busy: false, dirty: false })
  const mounted = useRef(false)
  useEffect(() => { callbacks.current = { onBusyChange, onDirtyChange } }, [onBusyChange, onDirtyChange])
  useEffect(() => {
    current.current.dirty = dirty
    callbacks.current.onDirtyChange?.(dirty)
  }, [dirty])
  const setOperationBusy = useCallback((value: boolean) => {
    if (!mounted.current) return
    current.current.busy = value
    setBusy(value)
    callbacks.current.onBusyChange?.(value)
  }, [])
  useEffect(() => {
    mounted.current = true
    const warn = (event: BeforeUnloadEvent) => {
      if (!current.current.busy && !current.current.dirty) return
      event.preventDefault(); event.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => {
      mounted.current = false
      window.removeEventListener('beforeunload', warn)
      callbacks.current.onBusyChange?.(false)
      callbacks.current.onDirtyChange?.(false)
    }
  }, [])
  return [busy, setOperationBusy] as const
}
