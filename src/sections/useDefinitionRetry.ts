import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { replaceDefinition, StaleDefinition } from '@/lib/libraryEdits'
import { retryDefinition } from '@/platform/dictionary'
import { useLibrary } from '@/store/libraryContext'
import type { Word } from '@/types'

/** A word can appear in several cards or the list. They share one request and busy indicator. */
export function useDefinitionRetry(notify: (title: string, undo: () => void) => void) {
  const { state, dictionarySignal, managementTransaction } = useLibrary()
  const requests = useRef(new Map<string, AbortController>())
  const [retrying, setRetrying] = useState<string[]>([])

  useEffect(() => {
    const pending = requests.current
    function abortAll() {
      for (const controller of pending.values()) controller.abort()
      pending.clear()
    }
    function onReplace() {
      if (!pending.size) return
      abortAll()
      setRetrying([])
    }
    dictionarySignal.addEventListener('abort', onReplace)
    return () => {
      dictionarySignal.removeEventListener('abort', onReplace)
      abortAll()
    }
  }, [dictionarySignal])

  async function retryWord(word: Word) {
    const pending = requests.current
    if (pending.has(word.id) || dictionarySignal.aborted) return
    const controller = new AbortController()
    const { signal } = controller
    pending.set(word.id, controller)
    setRetrying([...pending.keys()])
    try {
      const result = await retryDefinition(word.text, state.settings.dictProviders, signal)
      if (signal.aborted) return
      const { undo } = managementTransaction(draft => replaceDefinition(draft, word, result))
      notify(`「${word.text}」的释义已更新`, undo)
    } catch (error) {
      if (!signal.aborted) {
        toast.error(`「${word.text}」的释义未更新`, {
          description: error instanceof StaleDefinition ? error.message : '备用词典未返回可用的中文释义，原释义已保留。',
        })
      }
    } finally {
      if (pending.get(word.id) === controller) {
        pending.delete(word.id)
        setRetrying([...pending.keys()])
      }
    }
  }

  return { retrying, retryWord }
}
