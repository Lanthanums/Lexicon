import { Lightbulb, X } from '@/components/ui/icons'
import { useEffect, useState } from 'react'
import { isShapeThreshold } from '@/lib/similarity'
import { useLibrary } from '@/store/libraryContext'

const AUTO_DISMISS_MS = 15_000

// Keep suggestions outside the undo stack and in flow above the workspace,
// so even a wrapped suggestion leaves the word entry controls usable.
export default function LearningNotice({
  onOpenSettings,
}: {
  onOpenSettings: () => void
}) {
  const { state, applyTrace, ackTrace } = useLibrary()
  const trace = state.learning.traces.find((t) => !t.applied && !t.ack && isShapeThreshold(t.suggested))
  const [leavingTrace, setLeavingTrace] = useState<typeof trace>()

  useEffect(() => {
    if (!trace) return
    const timer = setTimeout(() => setLeavingTrace(trace), AUTO_DISMISS_MS)
    return () => clearTimeout(timer)
  }, [trace])

  useEffect(() => {
    if (!leavingTrace) return
    // Keep the notice mounted during the exit transition.
    const timer = setTimeout(() => {
      ackTrace(leavingTrace)
      setLeavingTrace(undefined)
    }, 240)
    return () => clearTimeout(timer)
  }, [ackTrace, leavingTrace])

  if (!trace) return null

  return (
    <div className="shell suggestion-slot">
      <div role="status" className="learning-notice" data-leaving={leavingTrace === trace || undefined}>
        <p className="flex items-center gap-2">
          <Lightbulb />
          建议形近词阈值
          <span className="tabular-nums font-medium">
            {trace.previous.toFixed(2)} → {trace.suggested.toFixed(2)}
          </span>
        </p>
        <div className="flex items-center gap-2">
          <button className="notice-primary" onClick={() => applyTrace(trace)}>采用</button>
          <button
            className="rounded-lg px-2 py-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
            onClick={() => {
              ackTrace(trace)
              onOpenSettings()
            }}
          >
            查看设置
          </button>
          <button
            aria-label="关闭通知"
            className="rounded-lg p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
            onClick={() => setLeavingTrace(trace)}
          >
            <X />
          </button>
        </div>
      </div>
    </div>
  )
}
