const enabled = new URLSearchParams(location.search).get('profile') === '1'
type StartupStage = 'modules' | 'shell' | 'read' | 'loaded' | 'decoded' | 'app' | 'today' | 'second-frame' | 'failed'

function report(name: StartupStage | 'first-contentful-paint' | 'first-paint', elapsed: number) {
  console.info('[startup]', name, Math.round(performance.timeOrigin + elapsed), Math.round(elapsed))
}

if (enabled) {
  const observer = new PerformanceObserver(list => {
    for (const { name, startTime } of list.getEntries()) {
      if (name === 'first-paint' || name === 'first-contentful-paint') report(name, startTime)
      if (name === 'first-contentful-paint') observer.disconnect()
    }
  })
  observer.observe({ type: 'paint', buffered: true })
}

export function startup(stage: StartupStage) {
  if (!enabled) return
  report(stage, performance.mark('startup:' + stage).startTime)
}
