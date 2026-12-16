import { useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown } from '@/components/ui/icons'
import { cn } from '@/components/ui/classNames'

// All visible glosses share one observer and one font event. Avoid queuing
// a separate frame and fonts.ready callback per word on every view switch.
const measurements = new Map<Element, () => void>()
let observer: ResizeObserver | undefined
function measureAll() {
  measurements.forEach(measure => measure())
}

export interface CollapsibleGlossProps {
  /** Gloss text. An empty value shows a quiet placeholder. */
  text: string
  className?: string
}

/**
 * Clamped gloss that only offers expand/collapse when the rendered text
 * really overflows its container. Overflow is measured with ResizeObserver
 * (plus a font-load/reflow pass), never inferred from character count.
 */
export default function CollapsibleGloss({ text, className }: CollapsibleGlossProps) {
  const ref = useRef<HTMLSpanElement>(null)
  const [expandedText, setExpandedText] = useState<string|null>(null)
  const expanded=expandedText===text
  const [overflows, setOverflows] = useState(false)
  const display = text.trim() || '（暂无释义）'

  useLayoutEffect(() => {
    const element = ref.current
    // Retain the collapse button until the collapsed layout is restored.
    if (!element || expanded) return
    const measure = () => {
      const height = element.clientHeight
      if (height) setOverflows(element.scrollHeight > height + 1)
    }
    if (!measurements.size) document.fonts.addEventListener('loadingdone', measureAll)
    observer ??= new ResizeObserver(entries => {
      for (const entry of entries) measurements.get(entry.target)?.()
    })
    measurements.set(element, measure)
    // The first observer notification runs before paint. Avoid forcing a
    // synchronous layout of every offscreen definition on view changes.
    observer.observe(element)
    return () => {
      observer?.unobserve(element)
      measurements.delete(element)
      if (!measurements.size) document.fonts.removeEventListener('loadingdone', measureAll)
    }
  }, [display, expanded])

  return (
    <span className={cn('gloss relative block min-w-0 max-w-full', className)}>
      <span
        ref={ref}
        data-expanded={expanded ? 'true' : 'false'}
        className={cn(
          'gloss-text font-word block min-w-0 max-w-full text-sm leading-6 text-muted-foreground',
          expanded ? 'whitespace-pre-wrap break-words' : 'line-clamp-2 break-words',
        )}
      >
        {display}
      </span>
      {overflows && (
        <button
          type="button"
          className="management-gloss-toggle"
          aria-label={expanded ? '收起释义' : '展开释义'}
          aria-expanded={expanded}
          onClick={event => {
            event.stopPropagation()
            setExpandedText(current => current===text?null:text)
          }}
        >
          <ChevronDown aria-hidden="true"/>
        </button>
      )}
    </span>
  )
}
