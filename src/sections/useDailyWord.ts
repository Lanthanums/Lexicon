import { useEffect, useRef, useState } from 'react'
import type { DictProviderConfig, Word } from '@/types'
import { selectDailyWord } from '@/lib/dailySelection'
import { dayKey } from '@/lib/localCalendar'
import { loadDailyWord, type DailyWordResult } from '@/platform/dailyWord'

type DailyState = {
  word: string
  source: 'freeapi' | 'library' | null
  status: 'empty' | 'ready'
  data: DailyWordResult['data']
  wotd?: DailyWordResult['wotd']
  libWord?: Word
}
type Selection = { day: string; intent: 'initial' | 'retry' | 'shuffle' }

function localSelection(word?: Word): DailyState {
  return word
    ? { word: word.text, source: 'library', status: 'ready', data: null, libWord: word }
    : { word: '', source: null, status: 'empty', data: null }
}

export function useDailyWord(providers: DictProviderConfig[], words: Record<string, Word>) {
  const [selection, setSelection] = useState<Selection>(() => ({ day: dayKey(), intent: 'initial' }))
  const [state, setState] = useState(() => localSelection(selectDailyWord(words, selection.day)))
  const latest = useRef({ providers, words, shown: state.word })

  useEffect(() => {
    latest.current = { providers, words, shown: state.word }
  }, [providers, state.word, words])

  useEffect(() => {
    function checkDay() {
      const today = dayKey()
      setSelection(previous => previous.day === today ? previous : { day: today, intent: 'initial' })
    }
    const timer = setInterval(checkDay, 30_000)
    document.addEventListener('visibilitychange', checkDay)
    window.addEventListener('focus', checkDay)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', checkDay)
      window.removeEventListener('focus', checkDay)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const { day, intent } = selection
    void (async () => {
      const result = await loadDailyWord(day, latest.current.providers, controller.signal, intent === 'retry')
      if (controller.signal.aborted) return
      if (result) {
        setState({ ...result, source: 'freeapi', status: 'ready', word: result.wotd.word.toLowerCase() })
      } else {
        const { words, shown } = latest.current
        setState(localSelection(selectDailyWord(words, day, intent === 'shuffle' ? shown : undefined)))
      }
    })()
    return () => controller.abort()
  }, [selection])

  return {
    ...(state.source === 'freeapi' ? state : localSelection(
      (state.libWord && words[state.libWord.id]) || selectDailyWord(words, selection.day)
    )),
    retry: () => setSelection(current => ({ ...current, intent: 'retry' })),
    shuffle: () => setSelection(current => ({ ...current, intent: 'shuffle' })),
  }
}
