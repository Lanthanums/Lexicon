import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

// Delegate to the document so portalled controls and long word lists share one timer.
export function HintLayer() {
  const [target, setTarget] = useState<HTMLElement | null>(null)
  const bubble = useRef<HTMLDivElement>(null)
  const id = useId()

  useEffect(() => {
    let timer: number | undefined
    let anchor: HTMLElement | null = null
    const hide = () => {
      if (!anchor) return
      clearTimeout(timer)
      visibility.disconnect()
      anchor = null
      setTarget(null)
    }
    const visibility = new IntersectionObserver(([entry]) => {
      if (entry.target === anchor && !entry.isIntersecting) hide()
    })
    const enter = (event: PointerEvent | FocusEvent) => {
      if (event instanceof PointerEvent && (event.pointerType === 'touch' || event.buttons)) return
      const node = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-hint]') : null
      // Toast dismissal can restore the entry field after the pointer moved.
      // A real keyboard action already clears the hover on keydown.
      if (node === anchor || (event.type === 'focusin' && anchor?.matches(':hover'))) return
      hide()
      if (!node?.dataset.hint || node.querySelector<HTMLElement>('nav .nav-label')?.offsetWidth) return
      const keyboard = event.type === 'focusin'
      if (keyboard && (!node.matches(':focus-visible') || node.matches('input, textarea'))) return
      anchor = node
      timer = window.setTimeout(() => {
        if (!node.isConnected || !node.getClientRects().length ||
            node.closest('[aria-expanded="true"], .is-dragging') ||
            document.querySelector('.guided-tour, .is-dragging')) return
        if (node.hasAttribute('data-hint-overflow') &&
            node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight) return
        visibility.observe(node)
        setTarget(node)
      }, keyboard ? 240 : 440)
    }
    const leave = (event: PointerEvent | FocusEvent) => {
      if (!(event.target instanceof Node) || !anchor?.contains(event.target)) return
      if (event.relatedTarget instanceof Node && anchor?.contains(event.relatedTarget)) return
      hide()
    }
    const controller = new AbortController()
    const options = { capture: true, signal: controller.signal }
    document.addEventListener('pointerover', enter, options)
    document.addEventListener('pointerout', leave, options)
    document.addEventListener('focusin', enter, options)
    document.addEventListener('focusout', leave, options)
    for (const type of ['keydown','pointerdown','dragstart','scroll']) {
      document.addEventListener(type, hide, options)
    }
    window.addEventListener('blur', hide, { signal: controller.signal })
    window.addEventListener('resize', hide, options)
    return () => { controller.abort(); visibility.disconnect(); clearTimeout(timer) }
  }, [])

  useLayoutEffect(() => {
    const tip = bubble.current
    if (!target || !tip) return
    const rect = target.getBoundingClientRect()
    const x = rect.left + (rect.width - tip.offsetWidth) / 2
    const above = rect.top - tip.offsetHeight - 8
    const y = above >= 12 ? above : rect.bottom + 8
    tip.style.left = Math.max(12, Math.min(x, document.documentElement.clientWidth - tip.offsetWidth - 12)) + 'px'
    tip.style.top = Math.max(12, Math.min(y, innerHeight - tip.offsetHeight - 12)) + 'px'
    const previous = target.getAttribute('aria-describedby')
    if (target.getAttribute('aria-label') === target.dataset.hint) return
    target.setAttribute('aria-describedby', previous ? previous + ' ' + id : id)
    return () => {
      if (previous) target.setAttribute('aria-describedby', previous)
      else target.removeAttribute('aria-describedby')
    }
  }, [target, id])

  return target && createPortal(
    <div ref={bubble} id={id} role="tooltip" className="ui-hint">{target.dataset.hint}</div>,
    document.body,
  )
}
