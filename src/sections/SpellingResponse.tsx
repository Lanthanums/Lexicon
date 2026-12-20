import { useEffect, useRef, useState } from 'react'
import { Input } from '@/components/ui/input'
import type { SpellingQuestion } from '@/lib/quizRound'
import { checkSpelling, nextSpellHint, spellHintView, SPELL_HINT_LIMIT } from '@/lib/quizRules'
import { isComposing } from '@/components/ui/keyboard'
import { Button } from '@/components/ui/button'
import { QUIZ_MODES, type ResponseProps } from './quizModes'

export default function SpellingResponse({
  q,
  paused,
  pending,
  score,
  nextNow,
  nextLabel,
}: ResponseProps<SpellingQuestion>) {
  const spellRef = useRef<HTMLInputElement>(null)
  const [spellInput, setSpellInput] = useState('')
  const [hint, setHint] = useState(0)
  const feedback = !pending ? 'idle' : pending.correct ? 'correct' : 'wrong'
  useEffect(() => {
    spellRef.current?.focus()
  }, [])

  if (paused) return null
  const hintView = spellHintView(hint, q.answer, q.phonetic)
  function answerSpell() {
    const given = spellInput.trim()
    if (given) score({ q, correct: checkSpelling(given, q.answer), given, hintUsed: hint })
  }

  return (
    <div className="quiz-response">
      <div className="quiz-instruction">
        <span className="sr-only">{QUIZ_MODES[q.mode].instruction}</span>
      </div>
      <div className="space-y-3">
        <div className="flex gap-2">
          <Input
            ref={spellRef}
            value={spellInput}
            onChange={(event) => setSpellInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || isComposing(event.nativeEvent)) return
              // Without this the same Enter reaches the "next" button that takes focus
              // after a wrong answer, and the correction is skipped.
              event.preventDefault()
              if (feedback === 'idle') answerSpell()
              else if (feedback === 'wrong') nextNow()
            }}
            placeholder={feedback === 'wrong' ? '本题已提交…' : '拼出这个单词…'}
            aria-label="拼写答案"
            className={`font-word h-12 text-xl tracking-wide ${
              feedback === 'correct'
                ? 'border-primary bg-primary/10'
                : feedback === 'wrong'
                  ? 'border-destructive bg-destructive/10'
                  : ''
            }`}
            disabled={feedback !== 'idle'}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />
          {feedback === 'idle' ? (
            <Button className="pressable h-12 px-6" onClick={answerSpell} disabled={!spellInput.trim()}>
              确定
            </Button>
          ) : null}
        </div>

        {feedback === 'idle' ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <Button
                variant="outline"
                size="sm"
                className="pressable"
                onClick={() => setHint((current) => nextSpellHint(current))}
                disabled={hint >= SPELL_HINT_LIMIT}
              >
                {hint === 0
                  ? '提示：首字母'
                  : hint === 1
                    ? '提示：音标'
                    : hint === 2
                      ? '提示：完整单词'
                      : '已显示完整单词'}
              </Button>
              <span
                className="text-xs tabular-nums text-muted-foreground"
                data-hint="使用提示后，本题不提升掌握度；查看完整单词后会安排巩固。"
              >
                提示 {hint}/{SPELL_HINT_LIMIT} · 使用提示后本题不提升掌握度
              </span>
            </div>
            {hintView.text ? (
              <p
                className={`text-sm ${
                  hintView.revealed ? 'font-word text-base text-foreground' : 'text-muted-foreground'
                }`}
              >
                {hintView.text}
              </p>
            ) : null}
          </div>
        ) : null}

        {feedback === 'wrong' ? (
          <div className="quiz-feedback" data-tone="wrong">
            <div className="min-w-0 space-y-1">
              <p className="text-sm">
                <span className="text-muted-foreground">正确拼写：</span>
                <span className="font-word ml-1 text-xl font-medium text-primary">{q.answer}</span>
              </p>
              {pending?.given ? (
                <p className="text-xs text-muted-foreground">
                  你的拼写：
                  <span className="font-word text-sm line-through decoration-destructive/70">
                    {pending?.given}
                  </span>
                </p>
              ) : null}
            </div>
            <Button autoFocus className="pressable h-11 shrink-0" onClick={nextNow}>
              {nextLabel}
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  )
}
