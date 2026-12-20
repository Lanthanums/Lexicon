import { useMemo, useState } from 'react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { countAxis, dayAxis } from '@/components/ui/chartAxes'
import type { LibrarySnapshot } from '@/types'
import { ACTIVITY_RANGES, activityHistory } from '@/lib/studyHistory'

export default function ActivityChart({
  active,
  activity,
  today,
}: {
  active: boolean
  activity: LibrarySnapshot['activity']
  today: string
}) {
  const [range, setRange] = useState<(typeof ACTIVITY_RANGES)[number]>(ACTIVITY_RANGES[0])
  // Retain the selected range while the user is away. Rebuild from current data on return.
  const chart = useMemo(() => {
    if (!active) return
    const history = activityHistory(activity, today, range)
    // Count back from today so automatic tick removal cannot create uneven gaps.
    const step = range <= 14 ? 2 : 5
    const ticks = history.days.filter((_, index) => (range - 1 - index) % step === 0).map(day => day.label)
    return { ...history, ticks }
  }, [active, activity, today, range])
  if (!chart) return null
  const { days, totalAdded, totalReviewed, activeDays, ticks } = chart
  // A series with nothing in range is left out, so each day's bar sits on its own date.
  const series = [
    { key: 'added', name: '录入', label: '录入单词', total: totalAdded, color: 'hsl(var(--primary))' },
    {
      key: 'reviewed',
      name: '复习',
      label: '完成复习',
      total: totalReviewed,
      color: 'hsl(var(--muted-foreground))',
    },
  ] as const
  const visible = series.filter(({ key, total }) => total > 0 || (key === 'added' && totalReviewed <= 0))
  return (
    <section className="activity" data-testid="home-activity">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2>学习足迹</h2>
        <div className="segment" role="group" aria-label="统计时间范围">
          {ACTIVITY_RANGES.map((n) => (
            <button key={n} aria-pressed={range === n} onClick={() => setRange(n)}>
              近 {n} 天
            </button>
          ))}
        </div>
      </div>
      <dl className="metrics">
        {series.map(({ key, label, color, total }) => (
          <div key={key}>
            <dt>
              <i style={{ backgroundColor: color }} />
              {label}
            </dt>
            <dd>{total}</dd>
          </div>
        ))}
        <div>
          <dt>学习天数</dt>
          <dd>{activeDays}</dd>
        </div>
      </dl>
      <div
        className="h-44 min-w-0 w-full"
        role="img"
        aria-label={`近${range}天录入${totalAdded}词，复习${totalReviewed}次，学习${activeDays}天`}
      >
        <ResponsiveContainer width="100%" height="100%" debounce={80}>
          <BarChart data={days} margin={{ top: 12, right: 16, left: 8, bottom: 4 }} barGap={4}>
            <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeDasharray="3 5" />
            <XAxis {...dayAxis} axisLine={false} ticks={ticks} minTickGap={8} interval="preserveEnd" />
            <YAxis {...countAxis(totalAdded, totalReviewed)} interval={0} tickCount={4} />
            <Tooltip
              cursor={{ fill: 'hsl(var(--muted))', opacity: 0.5 }}
              content={({ active, payload, label }) =>
                active && payload?.length ? (
                  <div className="chart-hint">
                    <p className="mb-2 font-medium">{label}</p>
                    {payload.map((p) => (
                      <p key={p.dataKey} className="my-1 flex gap-5">
                        <span className="flex items-center gap-2">
                          <i className="size-2 rounded-full" style={{ background: p.color }} />
                          {p.name}
                        </span>
                        <span className="ml-auto tabular-nums">
                          {p.value} {p.dataKey === 'added' ? '词' : '次'}
                        </span>
                      </p>
                    ))}
                  </div>
                ) : null
              }
            />
            {visible.map(({ key, name, color }) => (
              <Bar
                key={`${key}-${range}`}
                dataKey={key}
                name={name}
                fill={color}
                radius={[3, 3, 0, 0]}
                maxBarSize={16}
                isAnimationActive={false}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </section>
  )
}
