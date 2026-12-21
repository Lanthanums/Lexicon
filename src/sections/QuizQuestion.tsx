import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { masteryResults, questionIsStale, type AnswerRec, type Question } from '@/lib/quizRound'
import { titleWithoutKind } from '@/lib/groupNames'
import { useLibrary } from '@/store/libraryContext'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { GlossPrompt } from './QuizGloss'
import { QUIZ_MODES } from './quizModes'
import ChoiceResponse from './ChoiceResponse'
import SpellingResponse from './SpellingResponse'
import SynonymResponse from './SynonymResponse'

interface Props {
  q: Question
  index: number
  total: number
  correctSoFar: number
  onNext: (record: AnswerRec) => void
  onExit: () => void
}

// An answer is credited immediately. Only the move to the next question waits.
function useQuestionAdvance(pending: AnswerRec | null, last: boolean, onNext: Props['onNext']) {
  const automatic = pending?.correct && pending.q.mode !== 'synonym' ? pending : null
  // Renders can change the callback while an answer is waiting. Its deadline belongs to the answer.
  const advance = useEffectEvent(onNext)
  useEffect(() => {
    if (!automatic) return
    const timer = setTimeout(() => advance(automatic), 750)
    return () => clearTimeout(timer)
  }, [automatic])

  return pending && !automatic ? { answer: pending, last, now: () => onNext(pending) } : null
}

/** One mounted question owns its submission, feedback and advance. */
export default function QuizQuestion({ q, index, total, correctSoFar, onNext, onExit }: Props) {
  const { state, getCurrentState, recordAnswers, librarySignal } = useLibrary()
  const [pending, setPending] = useState<AnswerRec | null>(null)
  // Input events can share a render. Claim this question before publishing any credit.
  const submitted = useRef(false)
  const isStale = !pending && questionIsStale(state, q)
  const liveWord = q.mode === 'synonym' ? undefined : state.words[q.wordId]

  const manual = useQuestionAdvance(pending, index + 1 >= total, onNext)

  function score(record: AnswerRec) {
    if (submitted.current || librarySignal.aborted || questionIsStale(getCurrentState(), record.q)) return
    submitted.current = true
    setPending(record)
    recordAnswers(masteryResults(record))
  }

  function skipStale() {
    onNext({ q, correct: false, given: '', skipped: true })
  }
  const { label, description } = QUIZ_MODES[q.mode]
  const kindLabel = q.mode === 'synonym' ? '按词计分' : description
  const response = { paused: isStale, pending, score, manual }
  return (
    <div className="study-workspace" aria-label="抽查练习">
      <div className={isStale ? 'flex items-center gap-3' : 'quiz-progress'}>
        <Progress value={((index + (pending ? 1 : 0)) / total) * 100} className="h-1.5 flex-1" />
        <span className="text-sm tabular-nums text-muted-foreground">
          {index + 1}/{total}
        </span>
        {!isStale && <span className="text-sm font-medium tabular-nums">{correctSoFar} 对</span>}
      </div>
      <div className={isStale ? 'py-12 text-center' : 'quiz-question'}>
        {isStale ? (
          <>
            <span className="text-sm text-muted-foreground">内容已变动</span>
            <p className="mt-4 text-lg font-medium">这道题引用的内容已被删除或调整</p>
            <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted-foreground">
              {q.mode === 'synonym'
                ? '这个近义组的名称或成员已在管理页改变。本题已暂停，跳过不会写入学习记录。'
                : '这个单词已被删除或释义已修改。本题已暂停，跳过不会写入学习记录。'}
            </p>
            <div className="mt-5 flex flex-col justify-center gap-2 sm:flex-row">
              <Button className="pressable" onClick={skipStale}>
                跳过此题（不计分）
              </Button>
              <Button variant="outline" className="pressable" onClick={onExit}>
                结束本轮
              </Button>
            </div>
          </>
        ) : (
          <div className="quiz-prompt">
            <div className="quiz-prompt-meta sr-only">
              <span className="quiz-number">第 {index + 1} 题</span>
              <span>{label}</span>
              <span className="text-xs text-muted-foreground">{kindLabel}</span>
              {q.mode === 'synonym' ? <span>{q.members.length} 个成员</span> : null}
            </div>
            {q.mode === 'en2zh' ? (
              <div className="quiz-prompt-text quiz-prompt-word">
                <p className="font-word">{q.prompt}</p>
                {q.phonetic ? <p className="quiz-prompt-phonetic font-word">{q.phonetic}</p> : null}
              </div>
            ) : q.mode === 'synonym' ? (
              <div className="quiz-prompt-text">
                <p className="quiz-headline-lg">{titleWithoutKind(q.prompt)}</p>
              </div>
            ) : (
              <GlossPrompt gloss={q.prompt} meanings={liveWord?.meanings} />
            )}
          </div>
        )}
        {q.mode === 'synonym' ? (
          <SynonymResponse q={q} {...response} />
        ) : q.mode === 'spell' ? (
          <SpellingResponse q={q} {...response} />
        ) : (
          <ChoiceResponse q={q} {...response} />
        )}
      </div>
      {!isStale && (
        <div className="flex justify-end">
          <button
            className="text-sm text-muted-foreground underline-offset-2 hover:underline"
            onClick={onExit}
          >
            结束本轮
          </button>
        </div>
      )}
    </div>
  )
}
