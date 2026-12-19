const ticks = {
  tick: { fill: 'hsl(var(--muted-foreground))', fontSize: 14 },
  tickLine: false,
  tickMargin: 8,
}

export const dayAxis = { ...ticks, dataKey: 'label' }

/** Reserve a digit even on days without any activity. */
export function countAxis(...totals: number[]) {
  const digits = String(Math.max(1, ...totals)).length
  return { ...ticks, axisLine: false, allowDecimals: false, width: 16 + 12 * digits }
}
