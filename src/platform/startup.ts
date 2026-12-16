const enabled = new URLSearchParams(location.search).get('profile') === '1'

if (enabled) {
  const observer = new PerformanceObserver(list => {
    for (const entry of list.getEntries()) {
      console.info('[startup]', entry.name, Math.round(performance.timeOrigin + entry.startTime), Math.round(entry.startTime))
      if (entry.name === 'first-contentful-paint') observer.disconnect()
    }
  })
  observer.observe({type:'paint', buffered:true})
}

export function startup(stage: string) {
  if (!enabled) return
  const mark = performance.mark('startup:' + stage)
  console.info('[startup]', stage, Math.round(performance.timeOrigin + mark.startTime), Math.round(mark.startTime))
}
