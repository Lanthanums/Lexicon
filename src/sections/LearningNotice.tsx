import { Lightbulb, X } from '@/components/ui/icons'
import { useEffect, useState } from 'react'
import { useLibrary } from '@/store/libraryContext'

const AUTO_DISMISS_MS = 15_000

/**
 * Top-center floating notification for threshold-learning suggestions.
 * Lives apart from the bottom toast stack so it never collides with the
 * add-word confirmations, and stays until acted on (or 15s pass).
 * Keep both actions inside the viewport even when the text wraps.
 */
export default function LearningNotice({
  onOpenSettings,
}: {
  onOpenSettings: () => void
}) {
  const { state, applyTrace, ackTrace } = useLibrary()
  const trace = state.learning.traces.find((t) => !t.applied && !t.ack)
  const [leavingTrace, setLeavingTrace] = useState<string | null>(null)
  const id = trace?.id

  useEffect(() => {
    if (!id) return
    const timer = setTimeout(() => setLeavingTrace(id), AUTO_DISMISS_MS)
    return () => clearTimeout(timer)
  }, [id])

  useEffect(() => {
    if (!leavingTrace) return
    // Keep the notice mounted during the exit transition.
    const timer = setTimeout(() => ackTrace(leavingTrace), 240)
    return () => clearTimeout(timer)
  }, [ackTrace, leavingTrace])

  if (!trace) return null

  return (
    <div className="pointer-events-none fixed inset-x-3 top-16 z-50 flex justify-center">
      <div
        role="status"
        className={`notice-in pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-3 rounded-2xl border bg-card/95 py-2 pl-4 pr-2 shadow-lg backdrop-blur ${
          leavingTrace === trace.id ? '-translate-y-3 opacity-0' : ''
        }`}
      >
        <Lightbulb />
        <p className="min-w-0 break-words text-sm">
          形近词分组建议：阈值{' '}
          <span className="font-word tabular-nums">
            {trace.previous.toFixed(2)} → {trace.suggested.toFixed(2)}
          </span>
        </p>
        <div className="flex shrink-0 items-center gap-1">
          <button
            className="pressable rounded-full bg-primary px-3 py-1 text-xs font-medium text-primary-foreground"
            onClick={() => applyTrace(trace.id)}
          >
            采用
          </button>
          <button
            className="pressable rounded-full px-3 py-1 text-xs text-muted-foreground transition-colors duration-150 hover:bg-secondary hover:text-foreground"
            onClick={() => {
              ackTrace(trace.id)
              onOpenSettings()
            }}
          >
            去设置查看
          </button>
          <button
            aria-label="关闭通知"
            className="pressable rounded-full p-1 text-muted-foreground transition-colors duration-150 hover:bg-secondary hover:text-foreground"
            onClick={() => setLeavingTrace(trace.id)}
          >
            <X />
          </button>
        </div>
      </div>
    </div>
  )
}
