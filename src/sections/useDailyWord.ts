import { useEffect, useEffectEvent, useState } from 'react'
import { useLibrary } from '@/store/libraryContext'
import type { Word } from '@/types'
import { selectDailyWord } from '@/lib/dailySelection'
import { dayKey } from '@/lib/localCalendar'
import { createDailyWordSource, type DailyWordResult } from '@/platform/dailyWord'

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

export function useDailyWord() {
  const { state: { words, settings }, getCurrentState, librarySignal, lookupWord } = useLibrary()
  const [selection, setSelection] = useState<Selection>(() => ({ day: dayKey(), intent: 'initial' }))
  const [state, setState] = useState(() => localSelection(selectDailyWord(words, selection.day)))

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

  // A library switch cancels unfinished work. Only a day change or user action initiates a new request.
  const refresh = useEffectEvent(async ({ day, intent }: Selection, stop: AbortSignal) => {
    const signal = AbortSignal.any([stop, librarySignal])
    const load = createDailyWordSource(lookupWord)
    const result = await load(day, settings.dictProviders, signal, intent === 'retry')
    if (signal.aborted) return
    if (result) {
      setState({ ...result, source: 'freeapi', status: 'ready', word: result.wotd.word.toLowerCase() })
    } else {
      const avoid = intent === 'shuffle' ? state.word : undefined
      setState(localSelection(selectDailyWord(getCurrentState().words, day, avoid)))
    }
  })

  useEffect(() => {
    const controller = new AbortController()
    void refresh(selection, controller.signal)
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
