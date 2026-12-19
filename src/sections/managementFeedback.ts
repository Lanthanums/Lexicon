import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import type { LibraryState } from '@/types'

type Undo = () => void
type DraftUndo = { run: Undo; wordId: string; notices: Map<string | number, string> }
export type ManagementUndo = Undo | DraftUndo | void

/** Only the open draft can service these actions. A committed edit outlives its editor. */
export function useDraftUndo(words: LibraryState['words']) {
  const [notices] = useState(() => new Map<string | number, string>())
  useEffect(() => {
    for (const [id, wordId] of notices) {
      if (!words[wordId]) {
        notices.delete(id)
        toast.dismiss(id)
      }
    }
  }, [notices, words])
  useEffect(() => () => {
    for (const id of notices.keys()) toast.dismiss(id)
    notices.clear()
  }, [notices])
  return (wordId: string, run: Undo): DraftUndo => ({ wordId, run, notices })
}

export function notifyManagementChange(title: string, undo: ManagementUndo, description?: string) {
  const run = typeof undo === 'function' ? undo : undo?.run
  const draft = typeof undo === 'object' ? undo : undefined
  function release() {
    draft?.notices.delete(id)
  }
  const id = toast.success(title, {
    description,
    duration: 10_000,
    onDismiss: release,
    onAutoClose: release,
    action: run ? {
      label: '撤销',
      onClick() {
        if (draft && !draft.notices.has(id)) return
        release()
        try { run() } catch (error) {
          toast.error(error instanceof Error ? error.message : '无法撤销，当前数据已保留')
        }
      },
    } : undefined,
  })
  draft?.notices.set(id, draft.wordId)
}

export function useManagementConfirmation() {
  const [busy, setBusy] = useState(false)
  function confirm(message: string, change: () => ManagementUndo, close: () => void) {
    if (busy) return
    setBusy(true)
    try {
      const undo = change()
      close()
      notifyManagementChange(message, undo)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '操作未完成')
    } finally {
      setBusy(false)
    }
  }
  return { busy, confirm }
}
