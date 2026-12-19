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
  buildReviewForecast,
  summarizeMastery,
  type ForecastDay,
  type MasteryBand,
} from '@/lib/reviewForecast'

const COLOR: Record<MasteryBand, string> = {
  unfamiliar: 'hsl(var(--border))',
  vague: 'hsl(var(--muted-foreground) / .64)',
  mastered: 'hsl(var(--muted-foreground))',
  familiar: 'hsl(var(--primary))',
}

const BAND_META: Array<{ key: MasteryBand; name: string; hint: string }> = [
  { key: 'unfamiliar', name: '陌生', hint: '等级 0 · 含尚未学习的词' },
  { key: 'vague', name: '有印象', hint: '等级 1–2' },
  { key: 'mastered', name: '已掌握', hint: '等级 3–4' },
  { key: 'familiar', name: '已熟识', hint: '等级 5' },
]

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
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-2">
            <span
              className="size-2 rounded-full"
              style={{ backgroundColor: COLOR.familiar }}
            />
            已熟识
          </span>
          <span className="tabular-nums">{day.familiar}</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-2">
            <span
              className="size-2 rounded-full"
              style={{ backgroundColor: COLOR.mastered }}
            />
            需巩固
          </span>
          <span className="tabular-nums">{day.needsReview}</span>
        </div>
        <div className="flex items-center justify-between gap-4 text-muted-foreground">
          <span>陌生 / 未学</span>
          <span className="tabular-nums">{day.unfamiliar}</span>
        </div>
        <div className="flex items-center justify-between gap-4 border-t pt-2 font-medium">
          <span>当日合计</span>
          <span className="tabular-nums">{day.total} 词</span>
        </div>
        <p className="text-muted-foreground">
          当日计划复习 {day.reviewed} 词
        </p>
      </div>
    </div>
  )
}

interface PieDatum {
  key: MasteryBand
  name: string
  value: number
  color: string
}

function PieTooltip({
  active,
  payload,
  total,
}: {
  active?: boolean
  payload?: ReadonlyArray<{ payload?: PieDatum }>
  total: number
}) {
  const item = payload?.[0]?.payload
  if (!active || !item) return null
  const percent = total > 0 ? Math.round((item.value / total) * 100) : 0
  return (
    <div className="chart-hint">
      <p className="flex items-center gap-2 font-medium">
        <span
          className="size-2 rounded-full"
          style={{ backgroundColor: item.color }}
        />
        {item.name}
      </p>
      <p className="mt-2 tabular-nums text-muted-foreground">
        {item.value} 词 · {percent}%
      </p>
    </div>
  )
}

function LegendDot({ color, label, hint }: { color: string; label: string; hint: string }) {
  return (
    <span className="inline-flex items-center gap-2" data-hint={hint}>
      <span className="size-2 rounded-full" style={{ backgroundColor: color }} />
      <span>{label}</span>
    </span>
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
      <p className="mt-3 text-sm text-muted-foreground" data-hint={text}>{title}</p>

    </div>
  )
}

export default function ReviewCharts() {
  const { state } = useLibrary()
  const reduced = useReducedMotion()
  const now = useLearningTime()

  const distribution = useMemo(
    () => summarizeMastery(state.words, state.stats),
    [state.words, state.stats],
  )
  const forecast = useMemo(
    () => buildReviewForecast(state.words, state.stats, { now }),
    [state.words, state.stats, now],
  )

  const pieData = useMemo<PieDatum[]>(
    () =>
      BAND_META.map((band) => ({
        key: band.key,
        name: band.name,
        value: distribution[band.key],
        color: COLOR[band.key],
      })),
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
              <h3>未来 7 天</h3>
            </div>
            <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
              <LegendDot
                color={COLOR.familiar}
                label="已熟识"
                hint="等级 5"
              />
              <LegendDot
                color={COLOR.mastered}
                label="需巩固"
                hint="等级 1–4，含已掌握"
              />
            </div>
          </div>

          {!forecast.hasWords ? (
            <ChartEmpty
              icon={CalendarClock}
              title="还没有可推演的单词"
              text="录入单词并完成第一次复习后，这里会显示未来 7 天的掌握构成。"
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
                  未来 7 天暂无到期复习，预计构成保持不变。
                </p>
              ) : null}
              <div className="h-56 w-full" role="img" aria-label="未来七天已熟识与需巩固词数折线图">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={forecast.days}
                    margin={{ top: 12, right: 24, bottom: 4, left: 8 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      vertical={false}
                      stroke="hsl(var(--border))"
                    />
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
                    <Line
                      type="linear"
                      dataKey="familiar"
                      name="已熟识"
                      stroke={COLOR.familiar}
                      strokeWidth={2.2}
                      dot={{ r: 3, fill: COLOR.familiar, strokeWidth: 0 }}
                      activeDot={{ r: 4.5 }}
                      animationDuration={450} isAnimationActive={!reduced}
                    />
                    <Line
                      type="linear"
                      dataKey="needsReview"
                      name="需巩固"
                      stroke={COLOR.mastered}
                      strokeWidth={2.2}
                      dot={{ r: 3, fill: COLOR.mastered, strokeWidth: 0 }}
                      activeDot={{ r: 4.5 }}
                      animationDuration={450} isAnimationActive={!reduced}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
              <p className="pt-3 text-xs text-muted-foreground">未来一周有 {forecast.dueWithinHorizon} 个词待复习。</p>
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
                      paddingAngle={pieData.filter(entry => entry.value > 0).length > 1 ? 2 : 0}
                      startAngle={90}
                      endAngle={-270}
                      stroke="none"
                      animationDuration={500} isAnimationActive={!reduced}
                    >
                      {pieData.map((entry) => (
                        <Cell key={entry.key} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip content={<PieTooltip total={distribution.total} />} />
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-2xl font-medium leading-none tabular-nums">
                    {distribution.total}
                  </span>
                  <span className="mt-1 text-sm text-muted-foreground">个单词</span>
                </div>
              </div>
              <ul className="grid grid-cols-2 gap-x-3 gap-y-2 pt-3 text-xs">
                {pieData.map((item) => {
                  const percent =
                    distribution.total > 0
                      ? Math.round((item.value / distribution.total) * 100)
                      : 0
                  return (
                    <li
                      key={item.key}
                      className="flex min-w-0 items-center justify-between gap-2"
                      data-hint={BAND_META.find((band) => band.key === item.key)?.hint}
                    >
                      <span className="flex min-w-0 items-center gap-2 text-muted-foreground">
                        <span
                          className="size-2 shrink-0 rounded-full"
                          style={{ backgroundColor: item.color }}
                        />
                        <span className="truncate">{item.name}</span>
                      </span>
                      <span className="shrink-0 tabular-nums">
                        {item.value}
                        <span className="ml-1 text-muted-foreground">{percent}%</span>
                      </span>
                    </li>
                  )
                })}
              </ul>
            </>
          )}
        </div>
    </section>
  )
}
