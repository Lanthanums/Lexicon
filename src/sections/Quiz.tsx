import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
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

function ScopeSelect({ active, choices, value, onChange }: {
  active: boolean
  choices: { value: string; label: string }[]
  value: string
  onChange: (value: string) => void
}) {
  // Radix mounts closed items for typeahead. Prepare the rest on keyboard focus or pointer open.
  const [ready, setReady] = useState(false)
  if (!active && ready) setReady(false)
  const prepare = () => setReady(true)
  const items = ready ? choices : choices.filter(item => item.value === value)
  return (
    <Select value={value} onValueChange={onChange} onOpenChange={prepare}>
      <SelectTrigger id="quiz-scope" className="w-full min-w-0" onFocus={prepare}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map(item => (
          <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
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
  const scopes = useMemo(() => running ? [] : pool.scopeChoices(mode), [pool, mode, running])
  const availableCount = useMemo(() => pool.available(mode, scope), [pool, mode, scope])

  function setScope(value: string) {
    selectScope({ scope: value, owner: librarySignal })
  }

  function hasScope(value: string) {
    return value === 'all' || scopes.some(item => item.value === value)
  }

  if (owner !== librarySignal) {
    setScope('all')
    setRound(null)
    setNotice(round ? '词库已更换，请重新开始抽查。' : '')
  } else if (!running && !hasScope(scope)) {
    setScope('all')
  }

  const advance = useCallback((record: AnswerRec) => {
    setRound(current => {
      if (!current || current.owner !== librarySignal || librarySignal.aborted) return current
      if (current.questions[current.answers.length] !== record.q) return current
      const answers = [...current.answers, record]
      const history = answers.length === current.questions.length ? finishRound(current.history, answers) : current.history
      return { ...current, answers, history }
    })
  }, [librarySignal])

  function openRound(config: RoundConfig, questions: Question[], history: RoundHistory = { retries: [], words: [], sets: [] }) {
    setRound({ owner: librarySignal, config, questions, history, answers: [] })
    setNotice('')
  }

  function startRound(config: RoundConfig, history?: RoundHistory) {
    // A continuation promises the original scope. Never broaden it after a group disappears.
    if (history && !hasScope(config.scope)) {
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
                  <ScopeSelect active={active} value={scope} onChange={setScope} choices={scopes} />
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
