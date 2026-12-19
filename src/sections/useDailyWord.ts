import { useEffect, useEffectEvent, useMemo, useState } from 'react'
import { useLibrary } from '@/store/libraryContext'
import { selectDailyWord } from '@/lib/dailySelection'
import { dayKey } from '@/lib/localCalendar'
import { createDailyWordSource, type DailyWordResult } from '@/platform/dailyWord'

type DailyChoice = DailyWordResult | { owner: AbortSignal; id?: string }
type Selection = { day: string; intent: 'initial' | 'retry' | 'shuffle' }

export function useDailyWord() {
  const { state: { words, settings }, getCurrentState, librarySignal, lookupWord } = useLibrary()
  const [selection, setSelection] = useState<Selection>(() => ({ day: dayKey(), intent: 'initial' }))
  const [choice, setChoice] = useState<DailyChoice>(() => ({
    owner: librarySignal, id: selectDailyWord(words, selection.day)?.id,
  }))

  const article = 'wotd' in choice ? choice : undefined
  const libWord = useMemo(() => {
    if ('wotd' in choice) return
    const selected = choice.owner === librarySignal && choice.id && words[choice.id]
    return selected || selectDailyWord(words, selection.day)
  }, [choice, words, librarySignal, selection.day])
  const word = article?.wotd.word.toLowerCase() ?? libWord?.text ?? ''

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
      setChoice(result)
    } else {
      const next = selectDailyWord(getCurrentState().words, day, intent === 'shuffle' ? word : undefined)
      setChoice({ owner: librarySignal, id: next?.id })
    }
  })

  useEffect(() => {
    const controller = new AbortController()
    void refresh(selection, controller.signal)
    return () => controller.abort()
  }, [selection])

  return {
    word, libWord, data: article?.data, wotd: article?.wotd,
    retry: () => setSelection(current => ({ ...current, intent: 'retry' })),
    shuffle: () => setSelection(current => ({ ...current, intent: 'shuffle' })),
  }
}
