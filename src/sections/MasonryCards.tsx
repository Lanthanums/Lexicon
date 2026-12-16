import { useLayoutEffect, useRef, type ReactNode } from 'react'
import type { ManagementCard } from '@/lib/managementView'

export default function MasonryCards({ cards, renderCard }: {
  cards: ManagementCard[]
  renderCard: (card: ManagementCard) => ReactNode
}) {
  const containerRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const container = containerRef.current
    if (!container) return
    const items = Array.from(container.children) as HTMLElement[]

    const heights = items.map(item => item.getBoundingClientRect().height)
    let cardWidth = items[0]?.getBoundingClientRect().width
    const indices = new Map(items.map((item, index) => [item, index]))
    function pack() {
      if (!container || !container.clientWidth) return
      const style = getComputedStyle(container)
      const columns = Number(style.getPropertyValue('--masonry-columns'))
      const gap = parseFloat(style.rowGap)
      // The CSS applies the final column width before measuring, including at
      // breakpoints and on the initial mount.
      const bottoms = Array<number>(columns).fill(0)

      items.forEach((item, index) => {
        const shortest = Math.min(...bottoms)
        // Treat subpixel differences between columns as ties and fill from the left.
        const column = bottoms.findIndex(bottom => bottom <= shortest + 0.5)
        const top = `${bottoms[column]}px`
        if (item.style.getPropertyValue('--masonry-column') !== String(column))
          item.style.setProperty('--masonry-column', String(column))
        if (item.style.getPropertyValue('--masonry-top') !== top)
          item.style.setProperty('--masonry-top', top)
        bottoms[column] += heights[index] + gap
      })

      container.style.height = `${Math.max(0, Math.max(...bottoms) - gap)}px`
      container.dataset.packed = 'true'
    }

    pack()
    let width = container.clientWidth
    const observer = new ResizeObserver(entries => {
      const nextWidth = container.clientWidth
      let changed = nextWidth !== width
      width = nextWidth
      // The observer already has the new border boxes. A single expanded
      // definition should not synchronously read every other card's layout.
      for (const entry of entries) {
        const index = indices.get(entry.target as HTMLElement)
        if (index === undefined) continue
        // The viewport can cross a column breakpoint after the canvas has
        // reached its max width, even when every card keeps the same height.
        if (index === 0 && cardWidth !== entry.borderBoxSize[0].inlineSize) {
          cardWidth = entry.borderBoxSize[0].inlineSize
          changed = true
        }
        const height = entry.borderBoxSize[0].blockSize
        if (height && heights[index] !== height) {
          heights[index] = height
          changed = true
        }
      }
      if (changed) pack()
    })
    observer.observe(container)
    items.forEach(item => observer.observe(item, { box: 'border-box' }))
    return () => observer.disconnect()
  }, [cards])

  return <div ref={containerRef} className="management-masonry">{cards.map(renderCard)}</div>
}
