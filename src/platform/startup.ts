const enabled = new URLSearchParams(location.search).get('profile') === '1'

export function startup(stage: string) {
  if (!enabled) return
  const mark = performance.mark('startup:' + stage)
  console.info('[startup]', stage, Math.round(performance.timeOrigin + mark.startTime), Math.round(mark.startTime))
}
