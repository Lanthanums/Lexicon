import { useLearningTime } from '@/hooks/useLearningTime'
import { useReducedMotion } from '@/hooks/useReducedMotion'
import { useMemo } from 'react'
import {
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { CalendarClock, ChartPie as PieChartIcon } from '@/components/ui/icons'
import { useLibrary } from '@/store/libraryContext'
import {
  createReviewPlan,
  FORECAST_DAYS,
  MASTERY_RANGES,
  REVIEW_RANGE,
  type ForecastDay,
  type MasteryBand,
} from '@/lib/reviewForecast'

function levelHint([min, max]: readonly [number, number]) {
  return min === max ? `等级 ${min}` : `等级 ${min}–${max}`
}

const BANDS = {
  unfamiliar: { name: '陌生', color: 'hsl(var(--border))' },
  vague: { name: '有印象', color: 'hsl(var(--muted-foreground) / .64)' },
  mastered: { name: '已掌握', color: 'hsl(var(--muted-foreground))' },
  familiar: { name: '已熟识', color: 'hsl(var(--primary))' },
} satisfies Record<MasteryBand, { name: string; color: string }>

const SERIES = [
  { key: 'familiar', ...BANDS.familiar, hint: levelHint(MASTERY_RANGES.familiar) },
  {
    key: 'needsReview',
    name: '需巩固',
    color: BANDS.mastered.color,
    hint: `${levelHint(REVIEW_RANGE)}，含${BANDS.mastered.name}`,
  },
] as const

const AXIS_TICK = { fill: 'hsl(var(--muted-foreground))', fontSize: 14 }

function ForecastTooltip({
  active,
  payload,
}: {
  active?: boolean
  payload?: ReadonlyArray<{ payload?: ForecastDay }>
}) {
  const day = payload?.[0]?.payload
  if (!active || !day) return null
  return (
    <div className="chart-hint">
      <p className="font-medium">
        {day.label}
        <span className="ml-2 font-normal text-muted-foreground">{day.key}</span>
      </p>
      <div className="mt-2 space-y-2">
        {SERIES.map(({ key, name, color }) => (
          <div key={key} className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-2">
              <span className="size-2 rounded-full" style={{ backgroundColor: color }} />
              {name}
            </span>
            <span className="tabular-nums">{day[key]}</span>
          </div>
        ))}
        <div className="flex items-center justify-between gap-4 text-muted-foreground">
          <span>陌生 / 未学</span>
          <span className="tabular-nums">{day.unfamiliar}</span>
        </div>
        <div className="flex items-center justify-between gap-4 border-t pt-2 font-medium">
          <span>当日合计</span>
          <span className="tabular-nums">{day.total} 词</span>
        </div>
        <p className="text-muted-foreground">当日计划复习 {day.reviewed} 词</p>
      </div>
    </div>
  )
}

interface PieDatum {
  key: MasteryBand
  name: string
  value: number
  percent: number
  hint: string
  color: string
}

function PieTooltip({
  active,
  payload,
}: {
  active?: boolean
  payload?: ReadonlyArray<{ payload?: PieDatum }>
}) {
  const item = payload?.[0]?.payload
  if (!active || !item) return null
  return (
    <div className="chart-hint">
      <p className="flex items-center gap-2 font-medium">
        <span className="size-2 rounded-full" style={{ backgroundColor: item.color }} />
        {item.name}
      </p>
      <p className="mt-2 tabular-nums text-muted-foreground">
        {item.value} 词 · {item.percent}%
      </p>
    </div>
  )
}

function ChartEmpty({
  icon: Icon,
  title,
  text,
}: {
  icon: typeof CalendarClock
  title: string
  text: string
}) {
  return (
    <div className="flex min-h-56 flex-1 flex-col items-center justify-center  px-6 text-center">
      <Icon className="size-7 text-primary/50" />
      <p className="mt-3 text-sm text-muted-foreground" data-hint={text}>
        {title}
      </p>
    </div>
  )
}

export default function ReviewCharts() {
  const { state } = useLibrary()
  const reduced = useReducedMotion()
  const now = useLearningTime()

  const plan = useMemo(() => createReviewPlan(state.words, state.stats), [state.words, state.stats])
  const { distribution } = plan
  const forecast = useMemo(() => plan.forecast({ now }), [plan, now])

  const pieData = useMemo<PieDatum[]>(
    () =>
      (Object.keys(BANDS) as MasteryBand[]).map((key) => {
        const value = distribution[key]
        return {
          key,
          ...BANDS[key],
          value,
          percent: distribution.total ? Math.round((value / distribution.total) * 100) : 0,
          hint: levelHint(MASTERY_RANGES[key]) + (key === 'unfamiliar' ? ' · 含尚未学习的词' : ''),
        }
      }),
    [distribution],
  )

  const hasPie = distribution.total > 0
  const hasForecast = forecast.hasWords && forecast.hasPlan

  return (
    <section aria-label="学习统计" className="review-charts grid gap-16">
      {/* forecast */}
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3>未来 {FORECAST_DAYS} 天</h3>
          </div>
          <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
            {SERIES.map(({ key, name, color, hint }) => (
              <span key={key} className="inline-flex items-center gap-2" data-hint={hint}>
                <span className="size-2 rounded-full" style={{ backgroundColor: color }} />
                <span>{name}</span>
              </span>
            ))}
          </div>
        </div>

        {!forecast.hasWords ? (
          <ChartEmpty
            icon={CalendarClock}
            title="还没有可推演的单词"
            text={`录入单词并完成第一次复习后，这里会显示未来 ${FORECAST_DAYS} 天的掌握构成。`}
          />
        ) : !hasForecast ? (
          <ChartEmpty
            icon={CalendarClock}
            title="还没有复习计划"
            text="完成一次复习后，可按到期计划查看预计变化。"
          />
        ) : (
          <>
            {forecast.dueWithinHorizon === 0 ? (
              <p className="rounded-lg bg-background px-3 py-2 text-xs leading-5 text-muted-foreground">
                未来 {FORECAST_DAYS} 天暂无到期复习，预计构成保持不变。
              </p>
            ) : null}
            <div className="h-56 w-full" role="img" aria-label="未来七天已熟识与需巩固词数折线图">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={forecast.days} margin={{ top: 12, right: 24, bottom: 4, left: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                  <XAxis
                    dataKey="label"
                    tick={AXIS_TICK}
                    tickLine={false}
                    axisLine={{ stroke: 'hsl(var(--border))' }}
                    tickMargin={8}
                  />
                  <YAxis
                    tick={AXIS_TICK}
                    tickLine={false}
                    axisLine={false}
                    tickMargin={8}
                    width={16 + 12 * String(forecast.totalWords).length}
                    allowDecimals={false}
                    domain={[0, Math.max(1, forecast.totalWords)]}
                  />
                  <Tooltip
                    cursor={{ stroke: 'hsl(var(--muted-foreground))', strokeDasharray: '3 3' }}
                    content={<ForecastTooltip />}
                  />
                  {SERIES.map(({ key, name, color }) => (
                    <Line
                      key={key}
                      type="linear"
                      dataKey={key}
                      name={name}
                      stroke={color}
                      strokeWidth={2.2}
                      dot={{ r: 3, fill: color, strokeWidth: 0 }}
                      activeDot={{ r: 4.5 }}
                      animationDuration={450}
                      isAnimationActive={!reduced}
                    />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </div>
            <p className="pt-3 text-xs text-muted-foreground">
              未来一周有 {forecast.dueWithinHorizon} 个词待复习。
            </p>
          </>
        )}
      </div>

      {/* pie */}
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3>掌握构成</h3>
          </div>
        </div>

        {!hasPie ? (
          <ChartEmpty
            icon={PieChartIcon}
            title="还没有可统计的单词"
            text="当前词库为空。录入单词后，这里会显示陌生、有印象、已掌握、已熟识的比例。"
          />
        ) : (
          <>
            <div className="relative h-52 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={pieData}
                    dataKey="value"
                    nameKey="name"
                    innerRadius="58%"
                    outerRadius="84%"
                    paddingAngle={pieData.filter((entry) => entry.value > 0).length > 1 ? 2 : 0}
                    startAngle={90}
                    endAngle={-270}
                    stroke="none"
                    animationDuration={500}
                    isAnimationActive={!reduced}
                  >
                    {pieData.map((entry) => (
                      <Cell key={entry.key} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip content={<PieTooltip />} />
                </PieChart>
              </ResponsiveContainer>
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-2xl font-medium leading-none tabular-nums">{distribution.total}</span>
                <span className="mt-1 text-sm text-muted-foreground">个单词</span>
              </div>
            </div>
            <ul className="grid grid-cols-2 gap-x-3 gap-y-2 pt-3 text-xs">
              {pieData.map((item) => (
                <li
                  key={item.key}
                  className="flex min-w-0 items-center justify-between gap-2"
                  data-hint={item.hint}
                >
                  <span className="flex min-w-0 items-center gap-2 text-muted-foreground">
                    <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: item.color }} />
                    <span className="truncate">{item.name}</span>
                  </span>
                  <span className="shrink-0 tabular-nums">
                    {item.value}
                    <span className="ml-1 text-muted-foreground">{item.percent}%</span>
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  )
}
