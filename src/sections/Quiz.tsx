import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import {
  finishRound, quizPool, scoreRound, type AnswerRec, type Question, type QuizMode, type RoundConfig, type RoundHistory,
} from '@/lib/quizRound'
import { useRelationView } from '@/hooks/useRelationView'
import { useLibrary } from '@/store/libraryContext'
import ReviewCharts from '@/sections/ReviewCharts'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import QuizQuestion from './QuizQuestion'
import QuizSummary from './QuizSummary'
import { QUIZ_MODES } from './quizModes'

const MODES = Object.keys(QUIZ_MODES) as QuizMode[]

interface Round {
  owner: AbortSignal
  config: RoundConfig
  questions: Question[]
  answers: AnswerRec[]
  history: RoundHistory
}

function useScopeMenu(
  pool: ReturnType<typeof quizPool> | undefined, mode: QuizMode, scope: string, active: boolean,
) {
  // Radix mounts closed items for typeahead. Prepare the rest on keyboard focus or pointer open.
  const [ready, setReady] = useState(false)
  if (ready && (!active || !pool)) setReady(false)
  // The trigger keeps its typeahead prefix while hidden. An explicit group still
  // needs validation in case it disappears and is restored before the user returns.
  const source = active || scope !== 'all' ? pool : undefined
  const value = active && ready ? undefined : scope
  const items = useMemo(() => source?.scopeChoices(mode, value) ?? [], [source, mode, value])
  const invalid = !!source && !items.some(item => item.value === scope)
  const available = useMemo(() => active && pool ? pool.available(mode, scope) : 0, [active, pool, mode, scope])
  return { items, available, invalid, prepare: () => setReady(true) }
}

export default function Quiz({ active, autoStart }: { active: boolean; autoStart: boolean }) {
  const { state, librarySignal } = useLibrary()
  const pool = useRelationView(state, quizPool)

  const [mode, setMode] = useState<QuizMode>('mixed')
  const [{ scope, owner }, selectScope] = useState({ scope: 'all', owner: librarySignal })
  const [count, setCount] = useState<string>('10')
  const [notice, setNotice] = useState('')

  const [round, setRound] = useState<Round | null>(null)
  const results = useMemo(() => scoreRound(round?.answers ?? []), [round?.answers])
  const running = !!round && round.answers.length < round.questions.length
  const menu = useScopeMenu(running ? undefined : pool, mode, scope, active)

  function setScope(value: string) {
    selectScope({ scope: value, owner: librarySignal })
  }

  if (owner !== librarySignal) {
    setScope('all')
    setRound(null)
    setNotice(round ? '词库已更换，请重新开始抽查。' : '')
  } else if (menu.invalid) {
    setScope('all')
  }

  function advance(record: AnswerRec) {
    setRound(current => {
      if (!current || current.owner !== librarySignal || librarySignal.aborted) return current
      if (current.questions[current.answers.length] !== record.q) return current
      const answers = [...current.answers, record]
      const history = answers.length === current.questions.length ? finishRound(current.history, answers) : current.history
      return { ...current, answers, history }
    })
  }

  function openRound(config: RoundConfig, questions: Question[], history: RoundHistory = { retries: [], words: [], sets: [] }) {
    setRound({ owner: librarySignal, config, questions, history, answers: [] })
    setNotice('')
  }

  function startRound(config: RoundConfig, history?: RoundHistory) {
    // A continuation promises the original scope. Never broaden it after a group disappears.
    if (history && !pool.scopeChoices(config.mode, config.scope).length) {
      setNotice('本轮的抽查范围已失效。可以重练错题，或返回设置重新选择。')
      return
    }
    const qs = pool.draw(config, state.stats, history)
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
    if (menu.available === 0) {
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
  const consumed = useRef(false)
  useEffect(() => {
    if (autoStart && !consumed.current) startIfIdle()
    consumed.current = autoStart
  }, [autoStart])

  function backToSetup() {
    setRound(null)
    setNotice('')
  }

  if (!round) {
    const synonymMode = mode === 'synonym'
    const none = menu.available === 0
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
                  aria-label={`${QUIZ_MODES[m].label} ${QUIZ_MODES[m].description}`}
                  data-guide={`mode-${m}`}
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
                  {QUIZ_MODES[m].label}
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
                  <Select value={scope} onValueChange={setScope} onOpenChange={menu.prepare}>
                    <SelectTrigger id="quiz-scope" className="w-full min-w-0" onFocus={menu.prepare}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {menu.items.map(item => (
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
                        全部（{menu.available} {countSuffix}）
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

        {active && <ReviewCharts />}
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
        index={index}
        total={questions.length}
        correctSoFar={results.correct}
        onNext={advance}
        onExit={backToSetup}
      />
    )
  }

  // Review cards are read-only. Rebuild them with current definitions on return.
  if (!active) return null

  function retryWrong() {
    const qs = pool.retry(history.retries)
    if (qs.length === 0) {
      setNotice('错题对应的单词或近义组已从词库中删除，暂时无法重练。可以再来一轮或返回设置。')
      return
    }
    openRound(config, qs, history)
  }

  return (
    <QuizSummary
      results={results}
      retryCount={history.retries.length}
      notice={notice}
      onRetry={retryWrong}
      onContinue={() => startRound(config, history)}
      onExit={backToSetup}
    />
  )
}
