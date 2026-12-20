import { useState } from 'react'
import { Input } from '@/components/ui/input'
import type { SynonymQuestion } from '@/lib/quizRound'
import {
  evaluateSynonymAttempt,
  normalizeAnswer,
  requiredCorrect,
  type SynonymEvaluation,
} from '@/lib/quizRules'
import { isComposing } from '@/components/ui/keyboard'
import { Button } from '@/components/ui/button'
import { QUIZ_MODES, type ResponseProps } from './quizModes'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import SynonymBreakdown from './SynonymBreakdown'

export default function SynonymResponse({
  q,
  paused,
  pending,
  score,
  nextNow,
  nextLabel,
}: ResponseProps<SynonymQuestion>) {
  const [confirmEarly, setConfirmEarly] = useState(false)
  const [synonymInputs, setSynonymInputs] = useState<string[]>(() => Array(q.members.length).fill(''))

  if (paused) return null
  const filled = synonymInputs.filter((value) => normalizeAnswer(value))
  const synonymRequired = requiredCorrect(q.members.length)
  const readyToSubmit = filled.length >= synonymRequired
  function submitSynonym(force: boolean) {
    if (pending || q.members.length < 2) return
    if (!force && !readyToSubmit) {
      setConfirmEarly(true)
      return
    }
    const synonym = evaluateSynonymAttempt(synonymInputs, q.members)
    score({ q, correct: synonym.passed, given: filled.join(' / '), synonym })
  }

  return (
    <div className="quiz-response">
      <div className="quiz-instruction">
        <span className="sr-only">{QUIZ_MODES[q.mode].instruction}</span>
        <span className="tabular-nums">
          已填 {filled.length}/{q.members.length} · 需写对 {synonymRequired}
        </span>
      </div>
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          {Array.from({ length: q.members.length }, (_, i) => (
            <Input
              key={i}
              value={synonymInputs[i] ?? ''}
              onChange={(event) => {
                const value = event.target.value
                setSynonymInputs((current) => {
                  const next = [...current]
                  next[i] = value
                  return next
                })
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || isComposing(event.nativeEvent) || !!pending) return
                event.preventDefault()
                submitSynonym(false)
              }}
              placeholder={`成员 ${i + 1}`}
              aria-label={`近义组成员拼写 ${i + 1}`}
              className="font-word h-11 text-lg"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              disabled={!!pending}
            />
          ))}
        </div>

        {!pending ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button
              className={`pressable h-11 ${
                readyToSubmit ? '' : 'bg-secondary text-secondary-foreground hover:bg-secondary/80'
              }`}
              variant={readyToSubmit ? 'default' : 'secondary'}
              onClick={() => submitSynonym(false)}
            >
              {readyToSubmit ? '提交答案' : '提交（还有空未填）'}
            </Button>
            <p className="sr-only">
              {readyToSubmit
                ? '提交后逐词显示写对、漏写与错写。'
                : '还有空未填时按钮不高亮，但仍可点击；会先弹窗确认是否提前提交。'}
            </p>
          </div>
        ) : pending?.synonym ? (
          <SynonymFeedback evaluation={pending.synonym} onNext={nextNow} nextLabel={nextLabel} />
        ) : null}
      </div>
      <AlertDialog open={confirmEarly} onOpenChange={setConfirmEarly}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>还有空没填，提前提交？</AlertDialogTitle>
            <AlertDialogDescription>
              本题共 {q.members.length} 个成员，仍有 {Math.max(0, q.members.length - filled.length)}{' '}
              个输入框为空。 提前提交会按当前已填内容评分，空格计为漏写，不会补分。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>继续填写</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirmEarly(false)
                submitSynonym(true)
              }}
            >
              提前提交
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

function SynonymFeedback({
  evaluation,
  onNext,
  nextLabel,
}: {
  evaluation: SynonymEvaluation
  onNext: () => void
  nextLabel: string
}) {
  return (
    <div className="quiz-feedback quiz-feedback-stack" data-tone={evaluation.passed ? 'right' : 'wrong'}>
      <div className="flex flex-wrap items-center gap-2">
        <span className={`text-sm font-medium ${evaluation.passed ? 'text-primary' : 'text-destructive'}`}>
          {evaluation.passed ? '本题通过' : '本题未通过'}
        </span>
        <span className="text-xs text-muted-foreground">
          写对 {evaluation.correct}/{evaluation.total} · 需 ≥ {evaluation.required}
        </span>
      </div>
      <SynonymBreakdown evaluation={evaluation} />
      <div className="flex justify-end">
        <Button autoFocus className="pressable h-11" onClick={onNext}>
          {nextLabel}
        </Button>
      </div>
    </div>
  )
}
