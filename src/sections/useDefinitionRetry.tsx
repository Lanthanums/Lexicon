import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Refresh } from '@/components/ui/icons'
import { Button } from '@/components/ui/button'
import { needsDefinitionRetry } from '@/lib/definitionQuality'
import { StaleDefinition } from '@/lib/libraryEdits'
import { useLibrary } from '@/store/libraryContext'
import type { WordSnapshot } from '@/types'

// Keep the dictionary's abort listener independent of the current view and its undo callback.
function usePendingRetries(dictionarySignal: AbortSignal) {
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

  function begin(id: string) {
    const pending = requests.current
    if (pending.has(id) || dictionarySignal.aborted) return
    const controller = new AbortController()
    pending.set(id, controller)
    setRetrying([...pending.keys()])
    return {
      signal: controller.signal,
      finish() {
        if (pending.get(id) !== controller) return
        pending.delete(id)
        setRetrying([...pending.keys()])
      },
    }
  }

  return { begin, retrying }
}

/** A word can appear in several cards or the list. They share one request and busy indicator. */
export function useDefinitionRetry(
  notify: (title: string, undo: () => void) => void,
  restoreFocus: (event: Event) => void,
) {
  const { retryDefinition, dictionarySignal, replaceDefinition } = useLibrary()
  const { begin, retrying } = usePendingRetries(dictionarySignal)

  async function retryWord(word: WordSnapshot) {
    const job = begin(word.id)
    if (!job) return
    const { signal } = job
    try {
      const result = await retryDefinition(word.text, signal)
      if (signal.aborted) return
      const { undo } = replaceDefinition(word, result, dictionarySignal)
      notify(`「${word.text}」的释义已更新`, undo)
    } catch (error) {
      if (!signal.aborted) {
        toast.error(`「${word.text}」的释义未更新`, {
          description: error instanceof StaleDefinition ? error.message : '备用词典未返回可用的中文释义，原释义已保留。',
        })
      }
    } finally {
      job.finish()
    }
  }

  return function retryButton(words: readonly WordSnapshot[]) {
    const suspect = words.filter(needsDefinitionRetry)
    if (!suspect.length) return null
    const word = suspect[0]
    if (suspect.length === 1) {
      const busy = retrying.includes(word.id)
      const label = busy ? `正在重试 ${word.text} 的释义` : `重试 ${word.text} 的释义`
      return (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          data-hint={label}
          disabled={busy}
          onClick={() => void retryWord(word)}
        >
          <Refresh className={busy ? 'animate-spin' : ''} />
        </Button>
      )
    }
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="重试组内单词的释义"
            data-hint="重试组内单词的释义"
          >
            <Refresh />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" onCloseAutoFocus={restoreFocus}>
          {suspect.map((word) => (
            <DropdownMenuItem
              key={word.id}
              disabled={retrying.includes(word.id)}
              onSelect={() => void retryWord(word)}
            >
              {retrying.includes(word.id) ? '正在重试' : '重试'}{' '}
              <span className="font-word text-base">{word.text}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }
}
