import { useEffect, useEffectEvent, useMemo, useState } from 'react'
import { useLibrary } from '@/store/libraryContext'
import { selectDailyWord, type DailyWordResult } from '@/lib/dailySelection'
import { createDailyWordSource } from '@/platform/dailyWord'

type DailyChoice = DailyWordResult | { owner: AbortSignal; id?: string }
type Selection = { day: string; intent: 'initial' | 'retry' | 'shuffle' }

export function useDailyWord(day: string, active: boolean) {
  const { state: { words }, getCurrentState, librarySignal, lookupWord } = useLibrary()
  const localChoice = () => ({ owner: librarySignal, id: selectDailyWord(words, day)?.id })
  const [selection, setSelection] = useState<Selection>({ day, intent: 'initial' })
  const [choice, setChoice] = useState<DailyChoice>(localChoice)
  if (selection.day !== day) {
    setSelection({ day, intent: 'initial' })
    setChoice(localChoice())
  }

  // Keep requests and the selected ID across tabs. Only resolve the displayed word on return.
  const article = active && 'wotd' in choice ? choice : undefined
  const libWord = useMemo(() => {
    if (!active || 'wotd' in choice) return
    const selected = choice.owner === librarySignal && choice.id && words[choice.id]
    return selected || selectDailyWord(words, selection.day)
  }, [active, choice, words, librarySignal, selection.day])
  const word = article?.wotd.word.toLowerCase() ?? libWord?.text ?? ''

  // A library switch cancels unfinished work. Only a day change or user action initiates a new request.
  const refresh = useEffectEvent(async ({ day, intent }: Selection, stop: AbortSignal) => {
    const signal = AbortSignal.any([stop, librarySignal])
    const load = createDailyWordSource(lookupWord)
    const result = await load(day, signal, intent === 'retry')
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
    // The day can outlive several replaced libraries. Retain just the controller.
    return controller.abort.bind(controller)
  }, [selection])

  return {
    word, libWord, article,
    retry: () => setSelection(current => ({ ...current, intent: 'retry' })),
    shuffle: () => setSelection(current => ({ ...current, intent: 'shuffle' })),
  }
}
