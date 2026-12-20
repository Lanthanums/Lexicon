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
  const { state, librarySignal, applyTrace, ackTrace } = useLibrary()
  const trace = state.learning.traces.find((t) => !t.applied && !t.ack && isShapeThreshold(t.suggested))
  const [leavingTrace, setLeavingTrace] = useState<{ id: string; owner: AbortSignal }>()
  const id = trace?.id
  const closingId = leavingTrace?.owner === librarySignal ? leavingTrace.id : undefined

  useEffect(() => {
    if (id === undefined) return
    const timer = setTimeout(() => setLeavingTrace({ id, owner: librarySignal }), AUTO_DISMISS_MS)
    return () => clearTimeout(timer)
  }, [id, librarySignal])

  useEffect(() => {
    if (closingId === undefined) return
    // Keep the notice mounted during the exit transition.
    const timer = setTimeout(() => ackTrace(closingId, librarySignal), 240)
    return () => clearTimeout(timer)
  }, [ackTrace, closingId, librarySignal])

  if (!trace) return null

  return (
    <div className="shell suggestion-slot">
      <div role="status" className="learning-notice" data-leaving={closingId === trace.id || undefined}>
        <p className="flex items-center gap-2">
          <Lightbulb />
          建议形近词阈值
          <span className="tabular-nums font-medium">
            {trace.previous.toFixed(2)} → {trace.suggested.toFixed(2)}
          </span>
        </p>
        <div className="flex items-center gap-2">
          <button className="notice-primary" onClick={() => applyTrace(trace.id)}>采用</button>
          <button
            className="rounded-lg px-2 py-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
            onClick={() => {
              ackTrace(trace.id, librarySignal)
              onOpenSettings()
            }}
          >
            查看设置
          </button>
          <button
            aria-label="关闭通知"
            className="rounded-lg p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
            onClick={() => setLeavingTrace({ id: trace.id, owner: librarySignal })}
          >
            <X />
          </button>
        </div>
      </div>
    </div>
  )
}
