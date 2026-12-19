import { useLayoutEffect, useRef, useState } from 'react'
import { useReducedMotion } from '@/hooks/useReducedMotion'
import type { GuideTask } from './tutorial'

// Measure the same controls the user operates. A demonstration never sends input.
export default function GuideGesture({ id }: { id: GuideTask }) {
  const svg = useRef<SVGSVGElement>(null)
  const [path, setPath] = useState('')
  const reduced = useReducedMotion()
  useLayoutEffect(() => {
    const node = svg.current
    const stage = node?.parentElement
    if (!stage || !node) return
    const rows = stage.querySelectorAll('[data-editor-row-id]')
    const from = id === 'sort' ? rows[0]?.querySelector('.management-grip') :
      id === 'mastery' ? stage.querySelector('.management-mastery-trigger') :
      stage.querySelector(id === 'word' ? '[data-guide-source] .word-headword' : '[data-guide-source]')
    const to = id === 'sort' ? rows[1] : id === 'mastery' ? from : stage.querySelector('[data-guide-destination]')
    if (!from || !to) return
    const draw = () => {
      const base = node.getBoundingClientRect(), a = from.getBoundingClientRect(), b = to.getBoundingClientRect()
      const sx = a.left + (id === 'word' ? a.width + 8 : a.width / 2) - base.left - (id === 'mastery' ? 80 : 0)
      const sy = a.top + (id === 'card' ? 24 : a.height / 2) - base.top + (id === 'mastery' ? 48 : 0)
      const ex = id === 'sort' ? sx : b.left + b.width * (id === 'word' ? 1/6 : id === 'card' ? 5/6 : .5) - base.left
      const ey = b.top + b.height * (id === 'sort' ? .76 : .5) - base.top + (id === 'card' || id === 'word' ? 24 : 0)
      const bend = Math.abs(sy-ey) > Math.abs(sx-ex)
      setPath(`M${sx},${sy} Q${(sx+ex)/2 + (bend ? 32 : 0)},${(sy+ey)/2 - (bend ? 0 : 48)} ${ex},${ey}`)
    }
    draw()
    const observer = new ResizeObserver(draw)
    observer.observe(stage)
    observer.observe(from)
    observer.observe(to)
    return () => observer.disconnect()
  }, [id])

  return <svg ref={svg} className="guide-gesture" aria-hidden="true">
    {path && <>
      <path d={path} fill="none" stroke="currentColor" strokeOpacity=".52" strokeWidth="1.5" strokeDasharray="4 4"/>
      <g key={path}>
        <animateMotion path={path} dur={reduced ? '1ms' : '1.6s'} fill="freeze" calcMode="spline"
          keyTimes="0;0.2;0.85;1" keyPoints="0;0;1;1" keySplines="0 0 1 1;.4 0 .2 1;0 0 1 1"/>
        <circle r="16" fill="hsl(var(--primary))" fillOpacity=".48"/>
        <path d="M0 0l4 20 4-7 6 9 4-3-6-8 8-1Z" fill="currentColor" stroke="var(--guide-paper)" strokeWidth="1.5" strokeLinejoin="round"/>
      </g>
    </>}
  </svg>
}
