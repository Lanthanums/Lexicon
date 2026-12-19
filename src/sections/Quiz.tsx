import { Check, X } from '@/components/ui/icons'
import {
  finishRound, masteryResults, meaningOf, questionIsStale, quizPool,
  type AnswerRec, type Question, type RoundConfig, type RoundHistory,
} from '@/lib/quizRound'
import { groupTitle, titleWithoutKind } from '@/lib/groupNames'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useLibrary } from '@/store/libraryContext'
import type { QuizMode } from '@/types'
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
import ReviewCharts from '@/sections/ReviewCharts'
import { GlossCompact, GlossPrompt } from '@/sections/QuizGloss'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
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

const MODE_LABEL: Record<QuizMode, string> = {
  zh2en: '看中文 · 选英文',
  en2zh: '看英文 · 选中文',
  spell: '听义拼写',
  mixed: '混合模式',
  progressive: '渐进掌握',
  synonym: '近义组回忆',
}

const MODE_SUB: Record<QuizMode, string> = {
  zh2en: '再认练习',
  en2zh: '再认练习',
  spell: '主动回忆',
  mixed: '三种现有题型轮换',
  progressive: '先认出 · 再写出',
  synonym: '每组一题 · 按词计分',
}

const MODES = Object.keys(MODE_LABEL) as QuizMode[]
const emptyHistory = (): RoundHistory => ({ retries: [], words: [], sets: [] })

export default function Quiz({
  autoStartKey,
}: {
  /** when this changes to a new non-zero value, start a round immediately */
  autoStartKey?: number
}) {
  const { state, recordAnswer } = useLibrary()
  const pool = useMemo(() => quizPool(state), [state])

  const [phase, setPhase] = useState<'setup' | 'running' | 'summary'>('setup')
  const [mode, setMode] = useState<QuizMode>('mixed')
  const [scope, setScope] = useState<string>('all')
  const [count, setCount] = useState<string>('10')
  const [notice, setNotice] = useState('')

  const [questions, setQuestions] = useState<Question[]>([])
  const [index, setIndex] = useState(0)
  const [answers, setAnswers] = useState<AnswerRec[]>([])
  const [history, setHistory] = useState(emptyHistory)
  const [feedback, setFeedback] = useState<'idle' | 'correct' | 'wrong'>('idle')
  const [chosen, setChosen] = useState<string | null>(null)
  const [spellInput, setSpellInput] = useState('')
  const [spellWrong, setSpellWrong] = useState('')
  const [hint, setHint] = useState(0)
  const [synonymInputs, setSynonymInputs] = useState<string[]>([])
  const [synonymEval, setSynonymEval] = useState<SynonymEvaluation | null>(null)
  const [confirmEarly, setConfirmEarly] = useState(false)
  const [roundConfig, setRoundConfig] = useState<RoundConfig>({ mode: 'mixed', scope: 'all', count: '10' })

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const spellRef = useRef<HTMLInputElement>(null)
  const workspaceRef = useRef<HTMLDivElement>(null)
  const pendingRec = useRef<AnswerRec | null>(null)
  const synonymKeyRef = useRef('')

  const { confusableGroups, synonymGroups } = pool
  const availableCount = useMemo(() => pool.available(mode, scope), [pool, mode, scope])
  const q = questions[index]
  const liveWord = q?.wordId ? state.words[q.wordId] : undefined

  const membersForQuestion = q?.members ?? []
  const isStale = useMemo(() => feedback === 'idle' && !!q && questionIsStale(state, q), [state, q, feedback])

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current)
  }, [])

  useEffect(() => {
    if (phase === 'running' && q?.mode === 'spell') spellRef.current?.focus()
  }, [phase, index, q])

  // The option letters double as keyboard shortcuts (A–D or 1–4).
  const choiceKey = useRef<(event: KeyboardEvent) => void>(() => {})
  useEffect(() => {
    choiceKey.current = (event: KeyboardEvent) => {
      if (phase !== 'running' || !q?.options || feedback !== 'idle' || event.defaultPrevented || event.repeat ||
          event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return
      const target = event.target as HTMLElement | null
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
      if (!workspaceRef.current?.getClientRects().length || document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')) return
      const key = event.key.toLowerCase()
      const position = /^[1-9]$/.test(key) ? Number(key) - 1 : /^[a-z]$/.test(key) ? key.charCodeAt(0) - 97 : -1
      const option = q.options[position]
      if (!option || q.options.length > 4) return
      event.preventDefault()
      answerChoice(option.id, option.label)
    }
  })
  useEffect(() => {
    const listener = (event: KeyboardEvent) => choiceKey.current(event)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])

  // Freeze question members. Any library edit invalidates the unanswered question.
  useEffect(() => {
    if (!q || q.mode !== 'synonym') {
      synonymKeyRef.current = ''
      setSynonymInputs([])
      return
    }
    if (synonymKeyRef.current !== q.key) {
      synonymKeyRef.current = q.key
      setSynonymInputs(Array(membersForQuestion.length).fill(''))
      setSynonymEval(null)
      return
    }
    setSynonymInputs((current) =>
      current.length === membersForQuestion.length
        ? current
        : Array.from({ length: membersForQuestion.length }, (_, i) => current[i] ?? ''),
    )
  }, [q, membersForQuestion.length])

  // Scope values must not keep pointing at an item deleted in management.
  useEffect(() => {
    if (scope.startsWith('set:') && !state.synonymSets[scope.slice(4)]) setScope('all')
    if (scope.startsWith('group:') && !state.groups[scope.slice(6)]) setScope('all')
  }, [scope, state.synonymSets, state.groups])

  // "开始复习" from the Welcome page lands here and starts a round directly.
  const lastAutoStart = useRef(0)
  useEffect(() => {
    if (autoStartKey && autoStartKey !== lastAutoStart.current) {
      lastAutoStart.current = autoStartKey
      if (phase !== 'running') start()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStartKey])

  function resetAnswer() {
    setFeedback('idle')
    setChosen(null)
    setSpellInput('')
    setSpellWrong('')
    setHint(0)
    setSynonymInputs([])
    setSynonymEval(null)
  }

  function openRound(qs: Question[]) {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    pendingRec.current = null
    setQuestions(qs)
    setIndex(0)
    setAnswers([])
    resetAnswer()
    setNotice('')
    setPhase('running')
  }

  function startRound(config: RoundConfig, fresh: boolean) {
    const qs = pool.draw(config, fresh ? undefined : history)
    if (!qs.length) {
      const prefix = fresh ? '' : '下一轮'
      const sets = config.mode === 'synonym'
      const blocked = !fresh && (sets ? history.sets : history.words).length > 0
      const detail = sets
        ? (blocked ? '之前未通过的词群已按规则排除；' : '请先在「录入与管理词汇」中创建至少两个成员的近义组；')
        : (blocked ? '之前答错的词已按规则排除；' : '请先在词库中录入单词；')
      setNotice(`${prefix}没有可抽的${sets ? '近义组' : '单词'}了。${detail}可以重练错题，或返回设置重新选择。`)
      return
    }
    if (fresh) setHistory(emptyHistory())
    setRoundConfig(config)
    openRound(qs)
  }

  function start() {
    if (availableCount === 0) {
      setNotice(
        mode === 'synonym'
          ? '当前范围没有可考察的近义组。请先在「录入与管理词汇」中创建至少两个成员的近义组。'
          : '当前范围没有可考察的单词。请先在词库中录入单词。',
      )
      return
    }
    startRound({ mode, scope, count }, true)
  }

  function nextRound() {
    startRound(roundConfig, false)
  }

  function backToSetup() {
    if (timer.current) {
      clearTimeout(timer.current)
      timer.current = null
    }
    pendingRec.current = null
    setHistory(emptyHistory())
    setQuestions([])
    setAnswers([])
    setIndex(0)
    resetAnswer()
    setNotice('')
    setPhase('setup')
  }

  /* ---------- answering ---------- */

  function score(record: AnswerRec) {
    for (const result of masteryResults(record)) recordAnswer(result.wordId, result.correct)
    setFeedback(record.correct ? 'correct' : 'wrong')
  }

  function commit(record: AnswerRec) {
    pendingRec.current = null
    const nextAnswers = [...answers, record]
    setAnswers(nextAnswers)
    if (index + 1 >= questions.length) {
      setHistory(previous => finishRound(previous, nextAnswers))
      setPhase('summary')
    } else {
      setIndex(index + 1)
      resetAnswer()
    }
  }

  function advance(record: AnswerRec, delay: number) {
    pendingRec.current = record
    timer.current = setTimeout(() => {
      timer.current = null
      commit(record)
    }, delay)
  }

  function answerChoice(optionId: string, label: string) {
    if (feedback !== 'idle' || !q || isStale) return
    const correct = label === q.answer
    setChosen(optionId)
    const record: AnswerRec = { q, correct, given: label }
    score(record)
    if (correct) {
      advance(record, 750)
    } else {
      pendingRec.current = record
    }
  }

  function answerSpell() {
    if (feedback !== 'idle' || !q || q.mode !== 'spell' || isStale) return
    const raw = spellInput.trim()
    if (!raw) return
    const correct = checkSpelling(raw, q.answer)
    const record: AnswerRec = { q, correct, given: raw, hintUsed: hint }
    score(record)
    if (correct) {
      advance(record, 750)
    } else {
      setSpellWrong(raw)
      pendingRec.current = record
    }
  }

  function submitSynonym(force: boolean) {
    if (feedback !== 'idle' || !q || q.mode !== 'synonym' || isStale) return
    const members = membersForQuestion
    if (members.length < 2) return
    const filled = synonymInputs.filter((value) => normalizeAnswer(value).length > 0).length
    if (!force && filled < requiredCorrect(members.length)) {
      setConfirmEarly(true)
      return
    }
    const evaluation = evaluateSynonymAttempt(synonymInputs, members)
    const record = {
      q,
      correct: evaluation.passed,
      given: synonymInputs.filter(value => normalizeAnswer(value)).join(' / '),
      synonym: evaluation,
    }
    score(record)
    setSynonymEval(evaluation)
    pendingRec.current = record
  }

  function nextNow() {
    if (timer.current) {
      clearTimeout(timer.current)
      timer.current = null
    }
    if (!q) return
    const record = pendingRec.current ?? {
      q,
      correct: false,
      given: spellInput.trim(),
      skipped: true,
    }
    commit(record)
  }

  function skipStale() {
    if (!q) {
      setPhase('setup')
      return
    }
    commit({ q, correct: false, given: '', skipped: true })
  }

  function retryWrong() {
    const qs = pool.retry(history.retries)
    if (qs.length === 0) {
      setNotice('错题对应的单词或近义组已从词库中删除，暂时无法重练。可以再来一轮或返回设置。')
      return
    }
    openRound(qs)
  }

  /* ---------- setup ---------- */

  if (phase === 'setup') {
    const synonymMode = mode === 'synonym'
    const none = availableCount === 0
    const countSuffix = synonymMode ? '组' : '题'
    return (
      <div className="space-y-6">
        <div className="quiz-setup">
          <div className="quiz-setup-layout">
            <h2 id="quiz-mode-label" className="quiz-mode-label">考查方式</h2>
            <div role="group" aria-labelledby="quiz-mode-label" className="quiz-modes grid auto-rows-fr grid-cols-2 gap-4 sm:grid-cols-3">
              {MODES.map((m) => (
                <button
                  key={m}
                  aria-label={MODE_LABEL[m]+" "+MODE_SUB[m]} data-guide={`mode-${m}`}
                  aria-pressed={mode === m}
                  onClick={() => {
                    setMode(m)
                    setScope('all')
                    setNotice('')
                  }}
                  className={`pressable min-w-0 rounded-xl px-2 py-3 text-sm text-center transition-colors duration-150 ${
                    mode === m
                      ? 'bg-primary/10 font-medium text-primary'
                      : 'bg-muted hover:bg-accent'
                  }`}
                >
                  {MODE_LABEL[m]}
                </button>
              ))}
            </div>
            {synonymMode && synonymGroups.length === 0 ? (
              <p className="quiz-mode-notice text-xs leading-5 text-foreground">
                暂无近义组。
              </p>
            ) : null}

            <div className="quiz-start-panel flex min-w-0 flex-col gap-4">
              <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,7rem)] gap-3 sm:gap-4">
                <div className="grid min-w-0 gap-3">
                  <Label htmlFor="quiz-scope">范围</Label>
                  <Select value={scope} onValueChange={setScope}>
                    <SelectTrigger id="quiz-scope" className="w-full min-w-0">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">
                        {synonymMode
                          ? `全部近义组（${synonymGroups.length}）`
                          : `全部单词（${pool.totalWords}）`}
                      </SelectItem>
                      {synonymMode
                        ? synonymGroups.map((set) => {
                            const size = set.wordIds.filter((id) => !!state.words[id]).length
                            return (
                              <SelectItem key={set.id} value={`set:${set.id}`}>
                                {groupTitle(state,{kind:'synonym',id:set.id})}（{size} 词）
                              </SelectItem>
                            )
                          })
                        : confusableGroups.map((group) => (
                            <SelectItem key={group.id} value={`group:${group.id}`}>
                              {group.wordIds
                                .slice(0, 3)
                                .map((id) => state.words[id]?.text)
                                .filter(Boolean)
                                .join(' / ')}
                              {group.wordIds.length > 3 ? ' …' : ''}（{group.wordIds.length}）
                            </SelectItem>
                          ))}
                      {!synonymMode && Object.values(state.customSets??{}).map(group=><SelectItem key={'custom-'+group.id} value={'custom:'+group.id}>{groupTitle(state,{kind:'custom',id:group.id})}（{group.wordIds.length}）</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid min-w-0 gap-3">
                  <Label htmlFor="quiz-count">题量</Label>
                  <Select value={count} onValueChange={setCount}>
                    <SelectTrigger id="quiz-count" className="w-full min-w-0">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="5">5 {countSuffix}</SelectItem>
                      <SelectItem value="10">10 {countSuffix}</SelectItem>
                      <SelectItem value="20">20 {countSuffix}</SelectItem>
                      <SelectItem value="all">
                        全部（{availableCount} {countSuffix}）
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {notice ? (
                <p
                  role="alert"
                  className="text-sm leading-5 text-muted-foreground"
                >
                  {notice}
                </p>
              ) : null}

              <Button
                className="pressable w-full text-base"
                onClick={start}
                disabled={none}
              >
                {none ? (synonymMode ? '暂无近义组' : '暂无单词') : '开始抽查'}
              </Button>
            </div>
          </div>
        </div>

        <ReviewCharts />
      </div>
    )
  }

  /* ---------- summary ---------- */

  if (phase === 'summary') {
    const answered = answers.filter((answer) => !answer.skipped)
    const skipped = answers.filter((answer) => answer.skipped)
    const correct = answered.filter((answer) => answer.correct).length
    const pct = answered.length ? Math.round((correct / answered.length) * 100) : 0
    const wrong = history.retries
    return (
      <div className="space-y-6">
        <div className="py-6 text-center">
          <p className="text-sm text-muted-foreground">本轮成绩</p>
          <p className="font-word mt-2 text-5xl tracking-tight">
            {correct}
            <span className="text-2xl text-muted-foreground">/{answered.length}</span>
          </p>
          <p className="mt-2 text-sm text-muted-foreground">
            正确率 {pct}%{answered.some(answer => answer.hintUsed) ? ' · 含提示后完成' : pct === 100 ? ' · 完美' : pct >= 80 ? ' · 很不错' : pct >= 60 ? ' · 继续加油' : ' · 错题值得重练'}
          </p>
          {skipped.length > 0 ? (
            <p className="mt-2 text-xs text-muted-foreground">
              另有 {skipped.length} 题因词库内容变动跳过，不计分。
            </p>
          ) : null}
          <div className="mt-5 flex flex-col justify-center gap-2 sm:flex-row">
            <Button
              className="pressable"
              onClick={retryWrong}
              disabled={wrong.length === 0}
            >
              错题重练（{wrong.length}）
            </Button>
            <Button className="pressable" onClick={nextRound}>
              再来一轮
            </Button>
            <Button variant="outline" className="pressable" onClick={backToSetup}>
              返回
            </Button>
          </div>
          {notice ? (
            <p
              role="alert"
              className="mx-auto mt-4 max-w-xl text-left text-sm leading-5 text-muted-foreground"
            >
              {notice}
            </p>
          ) : null}
          <p className="mt-3 text-xs text-muted-foreground">
            再来一轮沿用当前模式、题量与范围；错题保留在「错题重练」中。
          </p>
        </div>

        <div>
          <p className="mb-3 text-sm font-medium text-muted-foreground">逐题回顾</p>
          <div className="columns-1 gap-4 sm:columns-2 xl:columns-3">
            {answers.map((answer, i) => {
              const word = answer.q.wordId ? state.words[answer.q.wordId] : undefined
              const title =
                answer.q.mode === 'synonym'
                  ? answer.q.setName || '近义组'
                  : word?.text ?? answer.q.answer
              const status = answer.skipped
                ? '已跳过'
                : answer.correct
                  ? answer.q.mode === 'synonym'
                    ? '通过'
                    : '答对'
                  : answer.q.mode === 'synonym'
                    ? '未通过'
                    : '答错'
              return (
                <div
                  key={`${answer.q.key}-${i}`}
                  className="mb-8 break-inside-avoid"
                >
                  <div className="flex items-center gap-3">
                    <span
                      className={`inline-block size-2 shrink-0 rounded-full ${
                        answer.skipped
                          ? 'bg-muted-foreground'
                          : answer.correct
                            ? 'bg-primary'
                            : 'bg-destructive'
                      }`}
                    />
                    <span className="font-word min-w-0 flex-1 truncate text-lg">{title}</span>
                    <span
                      className={`shrink-0 text-xs ${
                        answer.skipped
                          ? 'text-foreground'
                          : answer.correct
                            ? 'text-primary'
                            : 'text-destructive'
                      }`}
                    >
                      {status}
                    </span>
                  </div>

                  {answer.q.mode === 'synonym' ? (
                    <SynonymReview answer={answer} />
                  ) : (
                    <>
                      {word ? (
                        <GlossCompact gloss={meaningOf(word)} meanings={word.meanings} className="quiz-review-gloss" />
                      ) : (
                        <p className="mt-2 text-sm text-muted-foreground">（该词已从词库删除）</p>
                      )}
                      {answer.skipped ? (
                        <p className="mt-2 pt-2 text-xs text-muted-foreground">
                          题目内容在作答前已变动，本题不计分。
                        </p>
                      ) : !answer.correct ? (
                        <div className="mt-2 space-y-1 pt-2 text-xs">
                          <p className="break-words text-muted-foreground">
                            你的答案：
                            <span className="text-destructive line-through decoration-destructive/60">
                              {answer.given || '（未作答）'}
                            </span>
                          </p>
                          <p className="break-words text-muted-foreground">
                            正确答案：
                            <span className="font-word text-sm text-foreground">{answer.q.answer}</span>
                          </p>
                          {answer.hintUsed ? (
                            <p className="text-muted-foreground">本题使用过 {answer.hintUsed}/3 级提示，提示后作答不提升掌握度</p>
                          ) : null}
                        </div>
                      ) : null}
                    </>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    )
  }

  /* ---------- running ---------- */

  if (!q) {
    return (
      <div className="py-12 text-center">
        <p className="font-word text-xl">没有可作答的题目</p>
        <Button className="mt-4" variant="outline" onClick={backToSetup}>
          返回设置
        </Button>
      </div>
    )
  }

  const correctSoFar = answers.filter((answer) => answer.correct && !answer.skipped).length
  const filledSynonym = synonymInputs.filter((value) => normalizeAnswer(value).length > 0).length
  const synonymRequired = requiredCorrect(membersForQuestion.length)
  const hintView = q.mode === 'spell' ? spellHintView(hint, q.answer, q.phonetic) : null
  const allSynonymFilled =
    membersForQuestion.length > 0 && filledSynonym >= requiredCorrect(membersForQuestion.length)

  if (isStale) {
    return (
      <div ref={workspaceRef} className="study-workspace" aria-label="抽查练习">
        <div className="flex items-center gap-3">
          <Progress value={(index / questions.length) * 100} className="h-1.5 flex-1" />
          <span className="text-sm tabular-nums text-muted-foreground">
            {index + 1}/{questions.length}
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
            <Button variant="outline" className="pressable" onClick={backToSetup}>
              结束本轮
            </Button>
          </div>
        </div>
      </div>
    )
  }

  const kindLabel = q.mode === 'spell' ? '主动回忆' : q.mode === 'synonym' ? '按词计分' : '再认练习'
  const last = index + 1 >= questions.length
  const nextLabel = last ? '查看本轮结果' : '下一题（Enter）'
  const chosenOption = q.options?.find((option) => option.id === chosen)
  // A wrong pick says what it actually was, which is the useful part for look-alikes.
  const chosenWord = chosenOption ? state.words[chosenOption.id] : undefined
  const chosenNote =
    feedback === 'wrong' && chosenOption && chosenWord && chosenOption.label !== q.answer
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
          value={((index + (feedback !== 'idle' ? 1 : 0)) / questions.length) * 100}
          className="h-1.5 flex-1"
        />
        <span className="text-sm tabular-nums text-muted-foreground">
          {index + 1}/{questions.length}
        </span>
        <span className="text-sm font-medium tabular-nums">
          {correctSoFar} 对
        </span>
      </div>

      <div
        key={index}
        className="quiz-question"
      >
        <div className="quiz-prompt">
          <div className="quiz-prompt-meta sr-only">
            <span className="quiz-number">第 {index + 1} 题</span>
            <span>{MODE_LABEL[q.mode]}</span>
            <span className="text-xs text-muted-foreground">{kindLabel}</span>
            {q.mode === 'synonym' ? (
              <span>{membersForQuestion.length} 个成员</span>
            ) : null}
          </div>
          {q.mode === 'en2zh' ? (
            <div className="quiz-prompt-text quiz-prompt-word">
              <p className="font-word">{q.prompt}</p>
              {q.sub ? <p className="quiz-prompt-phonetic font-word">{q.sub}</p> : null}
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
              <span className="tabular-nums">已填 {filledSynonym}/{membersForQuestion.length} · 需写对 {synonymRequired}</span>
            ) : q.options && q.options.length <= 4 && feedback === 'idle' ? (
              <span className="sr-only">可按 A–{String.fromCharCode(64 + q.options.length)} 或 1–{q.options.length} 作答</span>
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
                      allSynonymFilled ? '' : 'bg-secondary text-secondary-foreground hover:bg-secondary/80'
                    }`}
                    variant={allSynonymFilled ? 'default' : 'secondary'}
                    onClick={() => submitSynonym(false)}
                  >
                    {allSynonymFilled ? '提交答案' : '提交（还有空未填）'}
                  </Button>
                  <p className="sr-only">
                    {allSynonymFilled
                      ? '提交后逐词显示写对、漏写与错写。'
                      : '还有空未填时按钮不高亮，但仍可点击；会先弹窗确认是否提前提交。'}
                  </p>
                </div>
              ) : synonymEval ? (
                <SynonymFeedback evaluation={synonymEval} onNext={nextNow} last={last} />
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
                    {spellWrong ? (
                      <p className="text-xs text-muted-foreground">
                        你的拼写：<span className="font-word text-sm line-through decoration-destructive/70">{spellWrong}</span>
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
                {q.options?.map((option, i) => {
                  const isAnswer = option.label === q.answer
                  const isChosen = chosen === option.id
                  const optionState = feedback === 'idle' ? 'idle' : isAnswer ? 'answer' : isChosen ? 'chosen' : 'muted'
                  return (
                    <button
                      key={option.id}
                      disabled={feedback !== 'idle'}
                      onClick={() => answerChoice(option.id, option.label)}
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
          onClick={backToSetup}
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
              {Math.max(0, membersForQuestion.length - filledSynonym)} 个输入框为空。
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

function SynonymReview({ answer }: { answer: AnswerRec }) {
  const evaluation = answer.synonym
  if (answer.skipped || !evaluation) {
    return (
      <p className="mt-2 pt-2 text-xs text-muted-foreground">
        {answer.skipped
          ? '题目内容在作答前已变动，本题不计分。'
          : '本题没有可显示的近义组作答详情。'}
      </p>
    )
  }
  return (
    <div className="mt-2 space-y-2 pt-2 text-xs">
      <p
        className={
          evaluation.passed
            ? 'text-primary'
            : 'text-destructive'
        }
      >
        {evaluation.passed ? '通过' : '未通过'} · 写对 {evaluation.correct}/{evaluation.total}，需 ≥{' '}
        {evaluation.required}
      </p>
      <ul className="space-y-1">
        {evaluation.entries.map((entry) => (
          <li key={entry.wordId} className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span
              className={`min-w-8 ${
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
              <span className="text-muted-foreground line-through">{entry.given}</span>
            ) : null}
          </li>
        ))}
      </ul>
      {evaluation.duplicates.length > 0 ? (
        <p className="text-muted-foreground">重复只计一次：{evaluation.duplicates.join('、')}</p>
      ) : null}
      {evaluation.extraWrong.length > 0 ? (
        <p className="text-muted-foreground">未能对应：{evaluation.extraWrong.join('、')}</p>
      ) : null}
    </div>
  )
}
