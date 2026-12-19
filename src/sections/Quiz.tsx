import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import {
  finishRound, meaningOf, quizPool, type AnswerRec, type Question, type QuizMode, type RoundConfig, type RoundHistory,
} from '@/lib/quizRound'
import { useLibrary } from '@/store/libraryContext'
import { SPELL_HINT_LIMIT } from '@/lib/quizRules'
import ReviewCharts from '@/sections/ReviewCharts'
import { GlossCompact } from '@/sections/QuizGloss'
import { Button } from '@/components/ui/button'
import QuizQuestion from './QuizQuestion'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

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

interface Round {
  owner: AbortSignal
  config: RoundConfig
  questions: Question[]
  answers: AnswerRec[]
  history: RoundHistory
}

export default function Quiz({
  autoStartKey,
}: {
  /** when this changes to a new non-zero value, start a round immediately */
  autoStartKey?: number
}) {
  const { state, librarySignal } = useLibrary()
  const pool = useMemo(() => quizPool(state), [state])

  const [mode, setMode] = useState<QuizMode>('mixed')
  const [scope, setScope] = useState<string>('all')
  const [count, setCount] = useState<string>('10')
  const [notice, setNotice] = useState('')

  const [round, setRound] = useState<Round | null>(null)
  const running = !!round && round.answers.length < round.questions.length
  const scopes = useMemo(() => running ? [] : pool.scopeChoices(mode), [pool, mode, running])
  const availableCount = useMemo(() => pool.available(mode, scope), [pool, mode, scope])

  if (round && round.owner !== librarySignal) {
    setRound(null)
    setNotice('词库已更换，请重新开始抽查。')
  }
  if (!running && scope !== 'all' && !scopes.some(item => item.value === scope)) setScope('all')

  const advance = useCallback((record: AnswerRec) => {
    setRound(current => {
      if (!current || current.owner.aborted || current.questions[current.answers.length] !== record.q) return current
      const answers = [...current.answers, record]
      const history = answers.length === current.questions.length ? finishRound(current.history, answers) : current.history
      return { ...current, answers, history }
    })
  }, [])

  function openRound(config: RoundConfig, questions: Question[], history: RoundHistory = { retries: [], words: [], sets: [] }) {
    setRound({ owner: librarySignal, config, questions, history, answers: [] })
    setNotice('')
  }

  function startRound(config: RoundConfig, history?: RoundHistory) {
    const qs = pool.draw(config, history)
    if (!qs.length) {
      const prefix = history ? '下一轮' : ''
      const sets = config.mode === 'synonym'
      const blocked = history && (sets ? history.sets : history.words).length > 0
      const detail = sets
        ? (blocked ? '之前未通过的词群已按规则排除；' : '请先在「录入与管理词汇」中创建至少两个成员的近义组；')
        : (blocked ? '之前答错的词已按规则排除；' : '请先在词库中录入单词；')
      setNotice(`${prefix}没有可抽的${sets ? '近义组' : '单词'}了。${detail}可以重练错题，或返回设置重新选择。`)
      return
    }
    openRound(config, qs, history)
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
    startRound({ mode, scope, count })
  }

  // Consume a Welcome-page request once, even when it lands during a round.
  const startIfIdle = useEffectEvent(() => {
    if (!running) start()
  })
  const lastAutoStart = useRef(0)
  useEffect(() => {
    if (autoStartKey && autoStartKey !== lastAutoStart.current) {
      lastAutoStart.current = autoStartKey
      startIfIdle()
    }
  }, [autoStartKey])

  function backToSetup() {
    setRound(null)
    setNotice('')
  }

  /* ---------- setup ---------- */

  if (!round) {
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
            {synonymMode && none ? (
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
                      {scopes.map(item => (
                        <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>
                      ))}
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

  const { questions, answers, config, history } = round
  const index = answers.length
  if (running) {
    const q = questions[index]
    return (
      <QuizQuestion
        key={index}
        q={q}
        modeLabel={MODE_LABEL[q.mode]}
        index={index}
        total={questions.length}
        correctSoFar={answers.filter(answer => answer.correct && !answer.skipped).length}
        onNext={advance}
        onExit={backToSetup}
      />
    )
  }

  function retryWrong() {
    const qs = pool.retry(history.retries)
    if (qs.length === 0) {
      setNotice('错题对应的单词或近义组已从词库中删除，暂时无法重练。可以再来一轮或返回设置。')
      return
    }
    openRound(config, qs, history)
  }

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
          <Button className="pressable" onClick={() => startRound(config, history)}>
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
            const word = answer.q.mode === 'synonym' ? undefined : state.words[answer.q.wordId]
            const title =
              answer.q.mode === 'synonym'
                ? answer.q.prompt || '近义组'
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
                          <p className="text-muted-foreground">本题使用过 {answer.hintUsed}/{SPELL_HINT_LIMIT} 级提示，提示后作答不提升掌握度</p>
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
