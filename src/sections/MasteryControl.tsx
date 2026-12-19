import { clampMasteryLevel, MAX_MASTERY_LEVEL } from '@/lib/memorySchedule'
import { useId, useState } from 'react'
import { Slider } from '@/components/ui/slider'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/components/ui/classNames'
import './management-editor.css'

export interface MasteryControlProps {
  /** Current mastery, 0–5. Out-of-range values are clamped for display. */
  value: number
  /** Read-only walkthrough animation. Never forwarded to onChange. */
  previewLevel?: number
  /**
   * When omitted the control is read-only (plain dots, no popover).
   * In the management editor pass a staging callback so the value only
   * leaves the editor when the workspace is saved.
   */
  onChange?: (value: number) => void
  /** Optional visible label, e.g. a word or "熟练度". */
  label?: string
  className?: string
}

const LEVEL_NAMES = ['未学习', '刚认识', '有点印象', '基本掌握', '熟练', '牢固掌握'] as const

function Dots({ level }: { level: number }) {
  return (
    <span className="management-mastery-dots" aria-hidden="true">
      {Array.from({ length: MAX_MASTERY_LEVEL }, (_, index) => (
        <span
          key={index}
          className="management-mastery-dot"
          data-on={index < level ? 'true' : 'false'}
          style={{ transitionDelay: `${index * 18}ms` }}
        />
      ))}
    </span>
  )
}

/**
 * Five-dot mastery readout. Without `onChange` it is purely presentational.
 * With `onChange` it becomes a popover containing an animated 0–5 slider
 * (never a numeric select), so the management editor can stage the value.
 */
export default function MasteryControl({ value, onChange, label, className, previewLevel }: MasteryControlProps) {
  const preview = previewLevel !== undefined
  const level = clampMasteryLevel(previewLevel ?? value)
  const id = useId()
  const [open, setOpen] = useState(false)
  const editable = typeof onChange === 'function'
  const readableLabel = label ? `${label}，熟练度 ${level}/${MAX_MASTERY_LEVEL}，${LEVEL_NAMES[level]}` : `熟练度 ${level}/${MAX_MASTERY_LEVEL}，${LEVEL_NAMES[level]}`

  if (!editable) {
    return (
      <span className={cn('management-mastery-readonly', className)} role="img" aria-label={readableLabel} data-hint={readableLabel}>
        <Dots level={level} />

      </span>
    )
  }

  return (
    <Popover open={open || preview} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn('management-mastery-trigger', className)}
          aria-label={label ? `调整 ${label} 的熟练度，当前 ${level}/${MAX_MASTERY_LEVEL}` : `调整熟练度，当前 ${level}/${MAX_MASTERY_LEVEL}`}
          data-hint={readableLabel}
        >
          <Dots level={level} />

        </button>
      </PopoverTrigger>
      <PopoverContent align="end" inert={preview} data-preview={preview || undefined}
        onOpenAutoFocus={event => { if (preview) event.preventDefault() }}
        className="management-mastery-popover w-64" aria-labelledby={`${id}-title`}>
        <div className="flex items-baseline justify-between gap-3">
          <p id={`${id}-title`} className="min-w-0 break-words text-sm font-medium">{label && <span className="font-word text-base">{label} · </span>}熟练度</p>
          <p className="shrink-0 text-sm tabular-nums text-muted-foreground" aria-live="polite">
            <span className="font-word text-xl text-foreground">{level}</span> / {MAX_MASTERY_LEVEL}
          </p>
        </div>
        <p className="mt-1 min-h-5 text-sm text-muted-foreground" aria-live="polite">{LEVEL_NAMES[level]}</p>
        <Slider
          className="management-mastery-slider mt-4"
          value={[level]}
          min={0}
          max={MAX_MASTERY_LEVEL}
          step={1}
          aria-label={label ? `${label} 的熟练度` : '熟练度'}
          aria-valuetext={`${level} 级，${LEVEL_NAMES[level]}`}
          onValueChange={preview ? undefined : next => onChange?.(clampMasteryLevel(next[0] ?? 0))}
        />
        <div className="mt-3 flex justify-between text-sm text-muted-foreground" aria-hidden="true">
          {LEVEL_NAMES.map((name, index) => <span key={name}>{index}</span>)}
        </div>
        <div className="mt-5 flex items-center justify-between gap-3">
          <span className="management-mastery-preview" aria-hidden="true"><Dots level={level} /></span>
          <button type="button" className="text-sm text-[hsl(var(--action-text))] underline-offset-2 hover:underline" onClick={() => setOpen(false)}>
            完成
          </button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
