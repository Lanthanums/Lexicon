import { memo, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { lazySection } from '@/components/ui/lazySection'
import { ArrowRight, BookmarkCheck, Refresh } from '@/components/ui/icons'
import type { WordSnapshot } from '@/types'
import type { WordJump } from './navigation'
import UnifiedEntry from './UnifiedEntry'
import { useLibrary } from '@/store/libraryContext'
import { useLearningTime } from '@/hooks/useLearningTime'
import { findEntryWord } from '@/lib/entryText'
import { dayKey } from '@/lib/localCalendar'
import { reviewCounts, reviewedDates } from '@/lib/studyHistory'
import { useDailyWord } from './useDailyWord'
import { Button } from '@/components/ui/button'

import { startup } from '@/platform/startup'

function HistoryPlaceholder({ failed = false }: { failed?: boolean }) {
  return (
    <section className="activity" aria-busy={!failed}>
      <h2>学习足迹</h2>
      {failed && (
        <p role="alert" className="text-sm text-muted-foreground">
          图表暂时无法加载。你可以继续学习。
        </p>
      )}
    </section>
  )
}

const ActivityChart = lazySection(
  () => import('./ActivityChart'),
  () => <HistoryPlaceholder failed />,
)

function useHistoryReady() {
  const [historyReady, setHistoryReady] = useState(false)
  useEffect(() => {
    startup('today')
    let idle: number | undefined
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        startup('second-frame')
        const show = () => setHistoryReady(true)
        if (window.requestIdleCallback) idle = window.requestIdleCallback(show, { timeout: 250 })
        else show()
      })
    })
    return () => {
      cancelAnimationFrame(frame)
      if (idle !== undefined) cancelIdleCallback(idle)
    }
  }, [])
  return historyReady
}

type Daily = ReturnType<typeof useDailyWord>

// Quiz answers publish new statistics while Today's article stays mounted.
// Only the displayed definition can change these lines.
const DailySenses = memo(function DailySenses({
  libWord: local,
  wotd,
  data,
}: Pick<Daily, 'libWord' | 'wotd' | 'data'>) {
  const lead = local?.gloss || wotd?.definition || ''
  const comparisonKey = (text: string) => text.replace(/[\s，,；;。]/g, '')
  const primary = comparisonKey(lead)
  let pos = wotd?.partOfSpeech || undefined
  const other: { text: string; pos: string }[] = []
  for (const sense of local?.meanings ?? data?.meanings ?? []) {
    const text = local ? sense.zh || sense.en : sense.en
    if (!text.trim()) continue
    if (comparisonKey(text) === primary) pos ??= sense.pos
    else other.push({ pos: sense.pos, text })
  }
  return (
    <>
      {lead && (
        <p>
          {pos && <em>{pos}</em>}
          {lead}
        </p>
      )}
      {wotd?.example && <p className="italic text-muted-foreground">{wotd.example}</p>}
      {other.map(({ text, pos }, i) => (
        <p key={i}>
          <em>{pos}</em>
          {text}
        </p>
      ))}
    </>
  )
})

function DailyCard({
  daily,
  words,
  active,
  locate,
}: {
  daily: Daily
  words: readonly WordSnapshot[]
  active: boolean
  locate: (id: string) => void
}) {
  const { librarySignal } = useLibrary()
  const local = daily.libWord
  // Keep the local ID or exact legacy spelling. Only an Add candidate needs
  // the same normalized duplicate check as manual entry.
  const saved = useMemo(() => {
    if (local) return local
    const exact = words.find((word) => word.text === daily.word)
    return exact ?? (daily.data && findEntryWord(words, daily.data.text))
  }, [local, words, daily.word, daily.data])
  const phonetic = daily.data?.phonetic ?? local?.phonetic
  const [expandedWord, expand] = useState('')
  const expanded = !!daily.word && expandedWord === daily.word
  const definitions = useRef<HTMLDivElement>(null)
  const [clipped, setClipped] = useState(false)
  // A cached article can span libraries. Release the previous measurement on replacement.
  useEffect(() => {
    const node = definitions.current
    if (!node || expanded) return
    const measure = () => setClipped(node.scrollHeight > node.clientHeight + 1)
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    measure()
    return () => observer.disconnect()
  }, [daily.word, daily.wotd, daily.data, local, expanded, librarySignal])

  if (!daily.word) return null
  return (
    <section className="daily" data-guide="daily">
      <div className="flex items-center gap-3">
        <h2 data-hint={daily.wotd?.source}>每日一词</h2>
        {saved && (
          <button
            type="button"
            data-hint="在词库中查看"
            aria-label="在词库中查看"
            className="text-primary"
            onClick={() => locate(saved.id)}
          >
            <BookmarkCheck />
          </button>
        )}
        {local && words.length > 1 && (
          <button
            className="context-tool"
            type="button"
            data-hint="换一个"
            aria-label="换一个推荐词"
            onClick={daily.shuffle}
          >
            <Refresh />
          </button>
        )}
      </div>
      <div key={`headword-${daily.word}`} className="headword font-word">
        {daily.word}
      </div>
      {phonetic && <p className="font-word text-muted-foreground">{phonetic}</p>}
      <div
        key={`senses-${daily.word}`}
        ref={definitions}
        className="definitions font-word"
        data-expanded={expanded}
      >
        <DailySenses libWord={local} data={daily.data} wotd={daily.wotd} />
      </div>
      {(clipped || expanded) && (
        <button
          aria-expanded={expanded}
          className="mt-4 text-sm text-primary"
          onClick={() => expand(expanded ? '' : daily.word)}
        >
          {expanded ? '收起' : '展开全部'}
        </button>
      )}
      {!saved &&
        (daily.data ? (
          <UnifiedEntry
            onLocateWord={locate}
            visible={active}
            knownInput={{ ...daily.data, source: 'api' }}
            renderTrigger={(add, busy) => (
              <Button variant="outline" className="mt-6" onClick={add} disabled={busy}>
                {busy ? '正在归组…' : '加入词库'}
              </Button>
            )}
          />
        ) : (
          <button className="mt-6 text-sm text-primary" onClick={daily.retry}>
            重新查义
          </button>
        ))}
    </section>
  )
}

export default function Welcome({
  onStartQuiz,
  onLocateWord,
  active = true,
}: {
  onStartQuiz: () => void
  onLocateWord: (request: WordJump) => void
  active?: boolean
}) {
  const historyReady = useHistoryReady()
  const { state, librarySignal } = useLibrary()
  const locate = (id: string) => onLocateWord({ id, owner: librarySignal })
  const time = useLearningTime()
  const now = new Date(time)
  const today = dayKey(now)
  const daily = useDailyWord(today)
  const words = useMemo(() => Object.values(state.words), [state.words])
  // Home stays mounted for drafts. Avoid scanning the library while the user is working on another tab.
  const reviewedDays = useMemo(
    () => (active && historyReady ? reviewedDates(state.activity, state.stats) : undefined),
    [active, historyReady, state.activity, state.stats],
  )
  const counts = useMemo(
    () => (active ? reviewCounts(words, state.stats, time) : undefined),
    [active, words, state.stats, time],
  )
  const historyLoading = <HistoryPlaceholder />
  return (
    <div className="today-grid" data-empty={!daily.word || undefined}>
      <DailyCard daily={daily} words={words} active={active} locate={locate} />

      <section aria-label="学习日历" className="calendar">
        <h2>
          {now.getFullYear()} 年 {now.getMonth() + 1} 月
        </h2>
        <div className="month">
          {Array.from('一二三四五六日', (d) => (
            <span className="text-muted-foreground" key={d}>
              {d}
            </span>
          ))}
          {Array.from({ length: new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() }, (_, i) => {
            const date = new Date(now.getFullYear(), now.getMonth(), i + 1)
            const key = dayKey(date)
            const added = !!state.activity[key]?.added
            const reviewed = reviewedDays?.has(key)
            const label = [added && '当天有录入', reviewed && '当天已复习'].filter(Boolean).join(' · ')
            return (
              <span
                key={key}
                style={!i ? { gridColumnStart: ((date.getDay() + 6) % 7) + 1 } : undefined}
                aria-current={i + 1 === now.getDate() ? 'date' : undefined}
                data-hint={label}
              >
                {i + 1}
                <span className="marks">
                  {added && <i aria-label="当天有录入" />}
                  {reviewed && <i aria-label="当天已复习" />}
                </span>
              </span>
            )
          })}
        </div>
      </section>
      <Suspense fallback={historyLoading}>
        {historyReady ? <ActivityChart activity={state.activity} today={today} /> : historyLoading}
      </Suspense>
      <div className="today-actions">
        <UnifiedEntry compact visible={active} onLocateWord={locate} />
        <section>
          <h2>复习</h2>
          {counts && (
            <dl className="metrics">
              <div>
                <dt>尚未学习</dt>
                <dd>{counts.unstudied}</dd>
              </div>
              <div>
                <dt>到期复习</dt>
                <dd>{counts.due}</dd>
              </div>
              <div>
                <dt>今日复习</dt>
                <dd>{state.activity[today]?.reviewed ?? 0}</dd>
              </div>
            </dl>
          )}
          <Button className="h-12 w-full" disabled={!words.length} onClick={onStartQuiz}>
            开始复习
            <ArrowRight />
          </Button>
        </section>
      </div>
    </div>
  )
}
