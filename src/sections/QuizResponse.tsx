import type { ReactNode, Ref } from 'react'
import type { AnswerRec, Question } from '@/lib/quizRound'
import { Button } from '@/components/ui/button'
import { QUIZ_MODES } from './quizModes'

interface ManualAdvance {
  answer: AnswerRec
  last: boolean
  now: () => void
}

/** A paused question may resume after undo. Keep drafts until this question unmounts. */
export interface ResponseProps<Q extends Question> {
  q: Q
  paused: boolean
  pending: AnswerRec | null
  score: (record: AnswerRec) => void
  manual: ManualAdvance | null
}

export function QuizResponse({ mode, details, children, ref }: {
  mode: Question['mode']
  details?: ReactNode
  children: ReactNode
  ref?: Ref<HTMLDivElement>
}) {
  return (
    <div className="quiz-response" ref={ref}>
      <div className="quiz-instruction">
        <span className="sr-only">{QUIZ_MODES[mode].instruction}</span>
        {details}
      </div>
      {children}
    </div>
  )
}

/** Corrections and group breakdowns both wait for an explicit advance. */
export function QuizFeedback({ manual, children }: { manual: ManualAdvance; children: ReactNode }) {
  const { answer, last, now } = manual
  const group = answer.q.mode === 'synonym'
  const button = (
    <Button autoFocus className={group ? 'pressable h-11' : 'pressable h-11 shrink-0'} onClick={now}>
      {last ? '查看本轮结果' : group ? '下一题' : '下一题（Enter）'}
    </Button>
  )
  return (
    <div
      className={group ? 'quiz-feedback quiz-feedback-stack' : 'quiz-feedback'}
      data-tone={answer.correct ? 'right' : 'wrong'}
    >
      {children}
      {group ? <div className="flex justify-end">{button}</div> : button}
    </div>
  )
}
