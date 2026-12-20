import { useEffect, useEffectEvent, useRef } from 'react'
import { Check, X } from '@/components/ui/icons'
import { useLibrary } from '@/store/libraryContext'
import { meaningOf, type ChoiceQuestion } from '@/lib/quizRound'
import { GlossCompact } from './QuizGloss'
import { isComposing } from '@/components/ui/keyboard'
import { Button } from '@/components/ui/button'
import { QUIZ_MODES, type ResponseProps } from './quizModes'

export default function ChoiceResponse({
  q,
  paused,
  pending,
  score,
  nextNow,
  nextLabel,
}: ResponseProps<ChoiceQuestion>) {
  const { state } = useLibrary()
  const optionsRef = useRef<HTMLDivElement>(null)
  const choices = q.options
  function answerChoice(label: string) {
    score({ q, correct: label === q.answer, given: label })
  }
  const choiceKey = useEffectEvent((event: KeyboardEvent) => {
    if (
      pending ||
      paused ||
      event.defaultPrevented ||
      event.repeat ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      isComposing(event)
    )
      return
    const target = event.target as HTMLElement | null
    if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
    if (
      !optionsRef.current?.getClientRects().length ||
      document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')
    )
      return
    const key = event.key.toLowerCase()
    const position = /^[1-9]$/.test(key) ? Number(key) - 1 : /^[a-z]$/.test(key) ? key.charCodeAt(0) - 97 : -1
    const option = choices[position]
    if (!option) return
    event.preventDefault()
    answerChoice(option.label)
  })
  useEffect(() => {
    if (pending || paused) return
    window.addEventListener('keydown', choiceKey)
    return () => window.removeEventListener('keydown', choiceKey)
  }, [pending, paused])

  if (paused) return null
  const chosenOption = choices.find((option) => option.label === pending?.given)
  // A wrong pick says what it actually was, which is the useful part for look-alikes.
  const chosenWord = chosenOption ? state.words[chosenOption.id] : undefined
  const chosenNote =
    pending?.correct === false && chosenOption && chosenWord
      ? q.mode === 'zh2en'
        ? { word: chosenOption.label, gloss: meaningOf(chosenWord), meanings: chosenWord.meanings }
        : { word: chosenWord.text, gloss: chosenOption.label, meanings: chosenWord.meanings }
      : null
  return (
    <div className="quiz-response" ref={optionsRef}>
      <div className="quiz-instruction">
        <span className="sr-only">{QUIZ_MODES[q.mode].instruction}</span>
        {!pending && (
          <span className="sr-only">
            可按 A–{String.fromCharCode(64 + choices.length)} 或 1–{choices.length} 作答
          </span>
        )}
      </div>
      <div className="quiz-options" data-kind={q.mode}>
        {choices.map((option, i) => {
          const isAnswer = option.label === q.answer
          const isChosen = chosenOption === option
          const optionState = !pending ? 'idle' : isAnswer ? 'answer' : isChosen ? 'chosen' : 'muted'
          return (
            <button
              key={option.id}
              disabled={!!pending}
              onClick={() => answerChoice(option.label)}
              data-state={optionState}
              className="quiz-option pressable option-in"
              style={{ animationDelay: `${i * 20}ms` }}
            >
              <span className="quiz-option-key">
                {optionState === 'answer' ? (
                  <Check />
                ) : optionState === 'chosen' ? (
                  <X />
                ) : (
                  String.fromCharCode(65 + i)
                )}
              </span>
              {q.mode === 'en2zh' ? (
                <GlossCompact
                  gloss={option.label}
                  meanings={state.words[option.id]?.meanings}
                  className="quiz-option-gloss"
                />
              ) : (
                <span className="font-word min-w-0 text-xl">{option.label}</span>
              )}
            </button>
          )
        })}
      </div>
      {pending?.correct === false ? (
        <div className="quiz-feedback" data-tone="wrong">
          <div className="min-w-0 space-y-2">
            {q.mode === 'zh2en' ? (
              <p className="text-sm">
                <span className="text-muted-foreground">正确答案：</span>
                <span className="font-word ml-1 text-xl font-medium text-primary">{q.answer}</span>
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">已标出正确释义。</p>
            )}
            {chosenNote ? (
              <p className="quiz-feedback-note text-xs leading-5 text-muted-foreground">
                你选的 <span className="font-word text-sm text-foreground">{chosenNote.word}</span>
                {q.mode === 'zh2en' ? ' 意思是：' : ' 的释义：'}
                <GlossCompact
                  gloss={chosenNote.gloss}
                  meanings={chosenNote.meanings}
                  className="quiz-feedback-gloss"
                />
              </p>
            ) : null}
          </div>
          <Button autoFocus className="pressable h-11 shrink-0" onClick={nextNow}>
            {nextLabel}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
