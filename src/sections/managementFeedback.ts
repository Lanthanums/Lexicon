import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { showNotice } from '@/components/ui/actionNotice'
import { useLibrary } from '@/store/libraryContext'
import type { LibrarySnapshot } from '@/types'

type Undo = () => void
type DraftUndo = { run: Undo; signal: AbortSignal }
export type ManagementUndo = Undo | DraftUndo | void

/** Only the open draft can service these actions. A committed edit outlives its editor. */
export function useDraftUndo(words: LibrarySnapshot['words']) {
  const [owners] = useState(() => new Map<string, AbortController>())
  useEffect(() => {
    for (const [wordId, controller] of owners) {
      if (!words[wordId]) {
        owners.delete(wordId)
        controller.abort()
      }
    }
  }, [owners, words])
  useEffect(() => () => {
    for (const controller of owners.values()) controller.abort()
    owners.clear()
  }, [owners])
  return useCallback((wordId: string, run: Undo): DraftUndo => {
    let controller = owners.get(wordId)
    if (!controller) {
      controller = new AbortController()
      owners.set(wordId, controller)
    }
    return { run, signal: controller.signal }
  }, [owners])
}

export function notifyManagementChange(library: AbortSignal, title: string, undo: ManagementUndo, description?: string) {
  const run = typeof undo === 'function' ? undo : undo?.run
  const signal = typeof undo === 'object' ? AbortSignal.any([library, undo.signal]) : library
  showNotice(signal, 'success', title, {
    description,
    duration: 10_000,
    action: run ? {
      label: '撤销',
      onClick() {
        try { run() } catch (error) {
          toast.error(error instanceof Error ? error.message : '无法撤销，当前数据已保留')
        }
      },
    } : undefined,
  })
}

export function useManagementConfirmation() {
  const { librarySignal } = useLibrary()
  const [busy, setBusy] = useState(false)
  function confirm(message: string, change: () => ManagementUndo, close: () => void) {
    if (busy) return
    setBusy(true)
    try {
      const undo = change()
      close()
      notifyManagementChange(librarySignal, message, undo)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '操作未完成')
    } finally {
      setBusy(false)
    }
  }
  return { busy, confirm }
}
