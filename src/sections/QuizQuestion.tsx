import { Check, X } from '@/components/ui/icons'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { masteryResults, meaningOf, questionIsStale, type AnswerRec, type Question } from '@/lib/quizRound'
import { titleWithoutKind } from '@/lib/groupNames'
import { useLibrary } from '@/store/libraryContext'
import {
  checkSpelling,
  evaluateSynonymAttempt,
  nextSpellHint,
  normalizeAnswer,
  requiredCorrect,
  spellHintView,
  SPELL_HINT_LIMIT,
  type SynonymEvaluation,
} from '@/lib/quizRules'
import { GlossCompact, GlossPrompt } from '@/sections/QuizGloss'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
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

interface Props {
  q: Question
  modeLabel: string
  index: number
  total: number
  correctSoFar: number
  onNext: (record: AnswerRec) => void
  onExit: () => void
}

/** One mounted question owns its inputs, feedback and automatic advance. */
export default function QuizQuestion({ q, modeLabel, index, total, correctSoFar, onNext, onExit }: Props) {
  const { state, recordAnswers, librarySignal } = useLibrary()
  const workspaceRef = useRef<HTMLDivElement>(null)
  const spellRef = useRef<HTMLInputElement>(null)
  const [spellInput, setSpellInput] = useState('')
  const [hint, setHint] = useState(0)
  const [confirmEarly, setConfirmEarly] = useState(false)
  const membersForQuestion = q.mode === 'synonym' ? q.members : []
  const [synonymInputs, setSynonymInputs] = useState<string[]>(() => Array(membersForQuestion.length).fill(''))
  const [pending, setPending] = useState<AnswerRec | null>(null)

  const feedback = !pending ? 'idle' : pending.correct ? 'correct' : 'wrong'
  const isStale = !pending && questionIsStale(state, q)
  const liveWord = q.mode === 'synonym' ? undefined : state.words[q.wordId]
  const choices = 'options' in q ? q.options : undefined
  const filled = synonymInputs.filter(value => normalizeAnswer(value))
  const synonymRequired = requiredCorrect(membersForQuestion.length)
  const readyToSubmit = filled.length >= synonymRequired
  const hintView = q.mode === 'spell' ? spellHintView(hint, q.answer, q.phonetic) : null

  useEffect(() => { spellRef.current?.focus() }, [])

  // An answer is credited immediately. Only the move to the next question waits.
  useEffect(() => {
    if (!pending?.correct || pending.q.mode === 'synonym') return
    const timer = setTimeout(() => onNext(pending), 750)
    return () => clearTimeout(timer)
  }, [pending, onNext])

  function score(record: AnswerRec) {
    if (pending || isStale || librarySignal.aborted) return
    setPending(record)
    recordAnswers(masteryResults(record))
  }

  function answerChoice(label: string) {
    if (!('options' in q)) return
    score({ q, correct: label === q.answer, given: label })
  }

  function answerSpell() {
    if (q.mode !== 'spell') return
    const given = spellInput.trim()
    if (given) score({ q, correct: checkSpelling(given, q.answer), given, hintUsed: hint })
  }

  function submitSynonym(force: boolean) {
    if (pending || isStale || membersForQuestion.length < 2) return
    if (!force && !readyToSubmit) {
      setConfirmEarly(true)
      return
    }
    const synonym = evaluateSynonymAttempt(synonymInputs, membersForQuestion)
    score({ q, correct: synonym.passed, given: filled.join(' / '), synonym })
  }

  function nextNow() {
    if (pending) onNext(pending)
  }

  function skipStale() {
    onNext({ q, correct: false, given: '', skipped: true })
  }

  const choiceKey = useEffectEvent((event: KeyboardEvent) => {
    if (!choices || pending || isStale || event.defaultPrevented || event.repeat ||
        event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return
    const target = event.target as HTMLElement | null
    if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
    if (!workspaceRef.current?.getClientRects().length || document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')) return
    const key = event.key.toLowerCase()
    const position = /^[1-9]$/.test(key) ? Number(key) - 1 : /^[a-z]$/.test(key) ? key.charCodeAt(0) - 97 : -1
    const option = choices[position]
    if (!option) return
    event.preventDefault()
    answerChoice(option.label)
  })
  useEffect(() => {
    window.addEventListener('keydown', choiceKey)
    return () => window.removeEventListener('keydown', choiceKey)
  }, [])

  if (isStale) {
    return (
      <div ref={workspaceRef} className="study-workspace" aria-label="抽查练习">
        <div className="flex items-center gap-3">
          <Progress value={(index / total) * 100} className="h-1.5 flex-1" />
          <span className="text-sm tabular-nums text-muted-foreground">
            {index + 1}/{total}
          </span>
        </div>
        <div className="py-12 text-center">
          <span className="text-sm text-muted-foreground">
            内容已变动
          </span>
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
        </div>
      </div>
    )
  }

  const kindLabel = q.mode === 'spell' ? '主动回忆' : q.mode === 'synonym' ? '按词计分' : '再认练习'
  const last = index + 1 >= total
  const nextLabel = last ? '查看本轮结果' : '下一题（Enter）'
  const chosenOption = choices?.find((option) => option.label === pending?.given)
  // A wrong pick says what it actually was, which is the useful part for look-alikes.
  const chosenWord = chosenOption ? state.words[chosenOption.id] : undefined
  const chosenNote =
    feedback === 'wrong' && chosenOption && chosenWord
      ? q.mode === 'zh2en'
        ? { word: chosenOption.label, gloss: meaningOf(chosenWord), meanings: chosenWord.meanings }
        : { word: chosenWord.text, gloss: chosenOption.label, meanings: chosenWord.meanings }
      : null
  const instruction =
    q.mode === 'zh2en' ? '选出对应的英文单词'
      : q.mode === 'en2zh' ? '选出正确的中文释义'
        : q.mode === 'spell' ? '拼出这个单词'
          : '写出这个近义组里的英文单词，顺序不限'

  return (
    <div ref={workspaceRef} className="study-workspace" aria-label="抽查练习">
      <div className="quiz-progress">
        <Progress
          value={((index + (feedback !== 'idle' ? 1 : 0)) / total) * 100}
          className="h-1.5 flex-1"
        />
        <span className="text-sm tabular-nums text-muted-foreground">
          {index + 1}/{total}
        </span>
        <span className="text-sm font-medium tabular-nums">
          {correctSoFar} 对
        </span>
      </div>

      <div className="quiz-question">
        <div className="quiz-prompt">
          <div className="quiz-prompt-meta sr-only">
            <span className="quiz-number">第 {index + 1} 题</span>
            <span>{modeLabel}</span>
            <span className="text-xs text-muted-foreground">{kindLabel}</span>
            {q.mode === 'synonym' ? (
              <span>{membersForQuestion.length} 个成员</span>
            ) : null}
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

        <div className="quiz-response">
          <div className="quiz-instruction">
            <span className="sr-only">{instruction}</span>
            {q.mode === 'synonym' ? (
              <span className="tabular-nums">已填 {filled.length}/{membersForQuestion.length} · 需写对 {synonymRequired}</span>
            ) : choices && feedback === 'idle' ? (
              <span className="sr-only">可按 A–{String.fromCharCode(64 + choices.length)} 或 1–{choices.length} 作答</span>
            ) : null}
          </div>

          {q.mode === 'synonym' ? (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                {Array.from({ length: membersForQuestion.length }, (_, i) => (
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
                      if (event.key !== 'Enter' || event.nativeEvent.isComposing || feedback !== 'idle') return
                      event.preventDefault()
                      submitSynonym(false)
                    }}
                    placeholder={`成员 ${i + 1}`}
                    aria-label={`近义组成员拼写 ${i + 1}`}
                    className="font-word h-11 text-lg"
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                    disabled={feedback !== 'idle'}
                  />
                ))}
              </div>

              {feedback === 'idle' ? (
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
                <SynonymFeedback evaluation={pending.synonym} onNext={nextNow} last={last} />
              ) : null}
            </div>
          ) : q.mode === 'spell' ? (
            <div className="space-y-3">
              <div className="flex gap-2">
                <Input
                  ref={spellRef}
                  value={spellInput}
                  onChange={(event) => setSpellInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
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

              {feedback === 'idle' && hintView ? (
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
                      <span className="font-word ml-1 text-xl font-medium text-primary">
                        {q.answer}
                      </span>
                    </p>
                    {pending?.given ? (
                      <p className="text-xs text-muted-foreground">
                        你的拼写：<span className="font-word text-sm line-through decoration-destructive/70">{pending?.given}</span>
                      </p>
                    ) : null}
                  </div>
                  <Button autoFocus className="pressable h-11 shrink-0" onClick={nextNow}>
                    {nextLabel}
                  </Button>
                </div>
              ) : null}
            </div>
          ) : (
            <>
              <div className="quiz-options" data-kind={q.mode}>
                {q.options.map((option, i) => {
                  const isAnswer = option.label === q.answer
                  const isChosen = chosenOption === option
                  const optionState = feedback === 'idle' ? 'idle' : isAnswer ? 'answer' : isChosen ? 'chosen' : 'muted'
                  return (
                    <button
                      key={option.id}
                      disabled={feedback !== 'idle'}
                      onClick={() => answerChoice(option.label)}
                      data-state={optionState}
                      className="quiz-option pressable option-in"
                      style={{ animationDelay: `${i * 20}ms` }}
                    >
                      <span className="quiz-option-key">{optionState === 'answer' ? <Check /> : optionState === 'chosen' ? <X /> : String.fromCharCode(65 + i)}</span>
                      {q.mode === 'en2zh' ? (
                        <GlossCompact gloss={option.label} meanings={state.words[option.id]?.meanings} className="quiz-option-gloss" />
                      ) : (
                        <span className="font-word min-w-0 text-xl">{option.label}</span>
                      )}
                    </button>
                  )
                })}
              </div>
              {feedback === 'wrong' ? (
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
                        <GlossCompact gloss={chosenNote.gloss} meanings={chosenNote.meanings} className="quiz-feedback-gloss" />
                      </p>
                    ) : null}
                  </div>
                  <Button autoFocus className="pressable h-11 shrink-0" onClick={nextNow}>
                    {nextLabel}
                  </Button>
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>

      <div className="flex justify-end">
        <button
          className="text-sm text-muted-foreground underline-offset-2 hover:underline"
          onClick={onExit}
        >
          结束本轮
        </button>
      </div>

      <AlertDialog open={confirmEarly} onOpenChange={setConfirmEarly}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>还有空没填，提前提交？</AlertDialogTitle>
            <AlertDialogDescription>
              本题共 {membersForQuestion.length} 个成员，仍有{' '}
              {Math.max(0, membersForQuestion.length - filled.length)} 个输入框为空。
              提前提交会按当前已填内容评分，空格计为漏写，不会补分。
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

/* ---------- synonym review pieces ---------- */

function SynonymFeedback({
  evaluation,
  onNext,
  last,
}: {
  evaluation: SynonymEvaluation
  onNext: () => void
  last: boolean
}) {
  return (
    <div className="quiz-feedback quiz-feedback-stack" data-tone={evaluation.passed ? 'right' : 'wrong'}>
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={`text-sm font-medium ${
            evaluation.passed ? 'text-primary' : 'text-destructive'
          }`}
        >
          {evaluation.passed ? '本题通过' : '本题未通过'}
        </span>
        <span className="text-xs text-muted-foreground">
          写对 {evaluation.correct}/{evaluation.total} · 需 ≥ {evaluation.required}
        </span>
      </div>
      <ul className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
        {evaluation.entries.map((entry) => (
          <li key={entry.wordId} className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 text-xs">
            <span
              className={`inline-block min-w-8 ${
                entry.verdict === 'correct'
                  ? 'text-primary'
                  : entry.verdict === 'wrong'
                    ? 'text-destructive'
                    : 'text-foreground'
              }`}
            >
              {entry.verdict === 'correct' ? '写对' : entry.verdict === 'wrong' ? '错写' : '漏写'}
            </span>
            <span className="font-word text-sm">{entry.expected}</span>
            {entry.verdict === 'wrong' && entry.given ? (
              <span className="text-muted-foreground">
                你的拼写：<span className="line-through">{entry.given}</span>
              </span>
            ) : entry.verdict === 'correct' &&
              entry.given &&
              normalizeAnswer(entry.given) !== normalizeAnswer(entry.expected) ? (
              <span className="text-muted-foreground">（{entry.given}）</span>
            ) : null}
          </li>
        ))}
      </ul>
      {evaluation.duplicates.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          重复填写只计一次：{evaluation.duplicates.join('、')}
        </p>
      ) : null}
      {evaluation.extraWrong.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          未能对应到成员：{evaluation.extraWrong.join('、')}
        </p>
      ) : null}
      <div className="flex justify-end">
        <Button autoFocus className="pressable h-11" onClick={onNext}>
          {last ? '查看本轮结果' : '下一题'}
        </Button>
      </div>
    </div>
  )
}
