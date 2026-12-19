import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, BookmarkCheck, Refresh } from '@/components/ui/icons'
import UnifiedEntry from './UnifiedEntry'
import { useLibrary } from '@/store/libraryContext'
import { useLearningTime } from '@/hooks/useLearningTime'
import { dayKey } from '@/lib/localCalendar'
import { reviewTier } from '@/lib/memorySchedule'
import { useDailyWord } from './useDailyWord'
import { Button } from '@/components/ui/button'

import { startup } from '@/platform/startup'

const ActivityChart = lazy(() => import('./ActivityChart'))

export default function Welcome({ onStartQuiz, onLocateGroup, active = true }: {
  onStartQuiz: () => void
  onLocateGroup: (wordId: string) => void
  active?: boolean
}) {
  const [historyReady, setHistoryReady] = useState(false)
  useEffect(() => {
    startup('today')
    let idle: number | undefined
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        startup('second-frame')
        const show = () => setHistoryReady(true)
        if (window.requestIdleCallback) idle = window.requestIdleCallback(show, {timeout: 250})
        else show()
      })
    })
    return () => {
      cancelAnimationFrame(frame)
      if (idle !== undefined) cancelIdleCallback(idle)
    }
  }, [])
  const { state } = useLibrary()
  const now = new Date(useLearningTime())
  const today = dayKey(now)
  const daily = useDailyWord(today)
  const words = Object.values(state.words)
  const saved = words.find(w => w.text === daily.word)
  const local = daily.libWord
  const phonetic = daily.data?.phonetic ?? local?.phonetic
  const sameText = (a: string, b: string) => a.replace(/[\s，,；;。]/g, '') === b.replace(/[\s，,；;。]/g, '')
  const senses = (local?.meanings ?? daily.data?.meanings ?? [])
    .map(m => ({pos:m.pos, text:local ? m.zh || m.en : m.en})).filter(m => m.text?.trim())
  const lead = local?.gloss || daily.wotd?.definition || ''
  const pos = daily.wotd?.partOfSpeech || senses.find(m => sameText(m.text || '',lead))?.pos
  const other = senses.filter(m => !sameText(m.text || '',lead))
  const [expandedWord, expand] = useState('')
  const expanded = !!daily.word && expandedWord === daily.word
  const definitions = useRef<HTMLDivElement>(null)
  const [clipped, setClipped] = useState(false)
  useEffect(() => {
    const node = definitions.current
    if (!node || expanded) return
    const measure = () => setClipped(node.scrollHeight > node.clientHeight + 1)
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    measure()
    return () => observer.disconnect()
  }, [daily.word, daily.data, local, expanded])
  const reviewedDays = useMemo(() => {
    if (!historyReady) return new Set<string>()
    const set = new Set(Object.entries(state.activity).filter(([,v]) => v.reviewed).map(([key]) => key))
    for (const s of Object.values(state.stats)) if (s.lastSeen) set.add(dayKey(new Date(s.lastSeen)))
    return set
  }, [historyReady, state.activity, state.stats])
  const summary = [
    ['尚未学习',words.filter(w => !state.stats[w.id]?.lastSeen).length],
    ['到期复习',words.filter(w => reviewTier(state.stats[w.id],now.getTime())===0).length],
    ['今日复习',state.activity[today]?.reviewed ?? 0],
  ] as const
  return <div className="today-grid" data-empty={!daily.word || undefined}>
    {daily.word && <section className="daily" data-guide="daily">
        <div className="flex items-center gap-3">
          <h2 data-hint={daily.wotd?.source}>每日一词</h2>
          {saved && <button type="button" data-hint="在词库中查看" aria-label="在词库中查看"
            className="text-primary" onClick={() => onLocateGroup(saved.id)}><BookmarkCheck /></button>}
          {local && words.length > 1 && <button className="context-tool" type="button" data-hint="换一个"
            aria-label="换一个推荐词" onClick={daily.shuffle}><Refresh /></button>}
        </div>
        <div key={`headword-${daily.word}`} className="headword font-word">{daily.word}</div>
        {phonetic && <p className="font-word text-muted-foreground">{phonetic}</p>}
        <div key={`senses-${daily.word}`} ref={definitions} className="definitions font-word" data-expanded={expanded}>
          {lead && <p>{pos && <em>{pos}</em>}{lead}</p>}
          {daily.wotd?.example && <p className="italic text-muted-foreground">{daily.wotd.example}</p>}
          {other.map(({text,pos},i) =>
            <p key={i}><em>{pos}</em>{text}</p>)}
        </div>
        {(clipped || expanded) && <button aria-expanded={expanded} className="mt-4 text-sm text-primary"
          onClick={() => expand(expanded ? '' : daily.word)}>{expanded ? '收起' : '展开全部'}</button>}
        {!saved && !local && (daily.data ?
          <UnifiedEntry onLocateWord={onLocateGroup} visible={active} knownInput={{...daily.data,source:'api'}}
            renderTrigger={(add,busy) => <Button variant="outline" className="mt-6" onClick={add} disabled={busy}>
              {busy ? '正在归组…' : '加入词库'}</Button>} /> :
          <button className="mt-6 text-sm text-primary" onClick={daily.retry}>重新查义</button>)}
    </section>}

    <section aria-label="学习日历" className="calendar">
      <h2>{now.getFullYear()} 年 {now.getMonth()+1} 月</h2>
      <div className="month">
        {Array.from('一二三四五六日', d => <span className="text-muted-foreground" key={d}>{d}</span>)}
        {Array.from({length:new Date(now.getFullYear(),now.getMonth()+1,0).getDate()},(_,i) => {
          const date = new Date(now.getFullYear(),now.getMonth(),i+1)
          const key = dayKey(date)
          const added = !!state.activity[key]?.added
          const reviewed = reviewedDays.has(key)
          const label = [added && '当天有录入',reviewed && '当天已复习'].filter(Boolean).join(' · ')
          return <span key={key} style={!i ? {gridColumnStart:(date.getDay()+6)%7+1} : undefined}
            aria-current={i+1 === now.getDate() ? 'date' : undefined} data-hint={label}>
            {i+1}<span className="marks">
              {added && <i aria-label="当天有录入" />}{reviewed && <i aria-label="当天已复习" />}
            </span>
          </span>
        })}
      </div>
    </section>
    <Suspense fallback={<section className="activity" aria-busy="true"><h2>学习足迹</h2></section>}>
      {historyReady ? <ActivityChart activity={state.activity} today={today} /> : <section className="activity" aria-busy="true"><h2>学习足迹</h2></section>}
    </Suspense>
    <div className="today-actions">
      <UnifiedEntry compact visible={active} onLocateWord={onLocateGroup} />
      <section>
        <h2>复习</h2>
        <dl className="metrics">{summary.map(([name,n]) => <div key={name}><dt>{name}</dt><dd>{n}</dd></div>)}</dl>
        <Button className="h-12 w-full" disabled={!words.length} onClick={onStartQuiz}>开始复习<ArrowRight /></Button>
      </section>
    </div>
  </div>
}
