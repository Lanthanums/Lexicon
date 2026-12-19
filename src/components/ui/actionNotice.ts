import { toast } from 'sonner'

export type NoticeKind = 'success' | 'info' | 'error'
export interface NoticeOptions {
  duration?: number
  description?: string
  action?: { label: string; onClick: () => void }
}

/** Sonner retains the history of notices. Release action closures, including undo snapshots, on every exit. */
export function showNotice(signal: AbortSignal, kind: NoticeKind, title: string, {
  duration, description, action,
}: NoticeOptions = {}) {
  if (signal.aborted) return
  let active = true
  function release() {
    active = false
    action = undefined
    signal.removeEventListener('abort', dismiss)
  }
  function dismiss() {
    if (!active) return
    release()
    toast.dismiss(id)
  }
  const id = toast[kind](title, {
    duration, description,
    onDismiss: release,
    onAutoClose: release,
    action: action && {
      label: action.label,
      onClick() {
        const run = action?.onClick
        release()
        run?.()
      },
    },
  })
  signal.addEventListener('abort', dismiss, { once: true })
  return dismiss
}
