import { useCallback, useEffectEvent, useLayoutEffect, useRef, useState, type DragEvent, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { sameGroup } from '@/lib/relations'
import { dropKindAt, type DropPreview } from '@/lib/grouping'
import type { ManagementView } from '@/lib/managementView'
import { hasCachedSynonymEvidence } from '@/platform/synonyms'
import { useLibrary } from '@/store/libraryContext'
import type { DragItem, GroupKind, GroupRef, LibrarySnapshot } from '@/types'

const MIME = 'application/x-lexicon-group'
const DROP_SURFACE = '[data-card-id], [data-list-drop-target]'
const EDGE_SCROLL_BAND = 96
const MAX_EDGE_SCROLL_SPEED = 300

interface DropHover extends DropPreview {
  target: GroupRef
  kind: GroupKind
  snapshot: LibrarySnapshot
}

interface DragOptions {
  previewDrop: ManagementView['previewDrop']
  active: boolean
  scrollSurface?: RefObject<HTMLDivElement | null>
  draggable?: (item: DragItem) => boolean
  canStart?: (item: DragItem) => boolean
  onDrop: (item: DragItem, hover: DropHover | null) => void
  onDetach?: (ref: GroupRef, wordId: string) => void
}

function targetOf(element: HTMLElement): GroupRef {
  return element.dataset.cardId
    ? { kind: element.dataset.cardKind as GroupRef['kind'], id: element.dataset.cardId }
    : { kind: 'isolated', id: element.dataset.listDropTarget! }
}

function edgeSpeed(y: number, height: number) {
  const band = Math.min(EDGE_SCROLL_BAND, height * .18)
  const top = Math.max(0, Math.min(1, 1 - y / band))
  const bottom = Math.max(0, Math.min(1, 1 - (height - y) / band))
  return MAX_EDGE_SCROLL_SPEED * (bottom ** 2 - top ** 2)
}

// The end listener lives across edits. Keep it independent of the card index and library snapshot.
function useDragSession(active: boolean, librarySignal: AbortSignal) {
  const [source, setSource] = useState<{ item: DragItem; owner: AbortSignal } | null>(null)
  const [hover, setHover] = useState<DropHover | null>(null)
  const end = useCallback(() => {
    if (librarySignal.aborted) return
    setSource(null)
    setHover(null)
  }, [librarySignal])

  if (source && (!active || source.owner !== librarySignal)) end()

  function start(item: DragItem) {
    // A dragenter can be delivered in the same task as dragstart.
    flushSync(() => {
      setSource({ item, owner: librarySignal })
      setHover(null)
    })
  }
  return { source, hover, setHover, start, end }
}

/** Native card and list gestures share hit testing, feedback and one document listener lifetime. */
export function useManagementDrag({
  previewDrop, active, scrollSurface, draggable, canStart, onDrop, onDetach,
}: DragOptions) {
  const { librarySignal, state } = useLibrary()
  const { source, hover, setHover, start, end } = useDragSession(active, librarySignal)
  const hint = useRef<HTMLDivElement>(null)
  const drag = source?.item
  const canDetach = !!onDetach && !!drag?.wordId && drag.ref.kind !== 'isolated'

  function dragProps(item: DragItem) {
    const enabled = draggable?.(item) ?? true
    return {
      draggable: enabled,
      onDragStart(event: DragEvent) {
        event.stopPropagation()
        if (!enabled || !active || librarySignal.aborted || (event.target as Element).closest('button,input,textarea,select') ||
            (canStart && !canStart(item))) {
          event.preventDefault()
          return
        }
        start(item)
        event.dataTransfer.effectAllowed = item.wordId ? 'copyMove' : 'move'
        event.dataTransfer.setData(MIME, '1')
      },
      onDragEnd: end,
    }
  }

  function selectZone(target: GroupRef, element: HTMLElement, x: number) {
    if (!source || source.owner.aborted) return 'none'
    const { item } = source
    if (sameGroup(item.ref, target)) {
      if (hover) flushSync(() => setHover(null))
      return 'move'
    }
    const bounds = element.getBoundingClientRect()
    if (!bounds.width) return 'none'
    const current = hover && sameGroup(hover.target, target) ? hover : null
    const kind = dropKindAt((x - bounds.left) / bounds.width, current?.kind ?? null)
    let next: DropHover
    if (current) {
      next = current.kind === kind ? current : { ...current, kind }
    } else {
      const preview = previewDrop(item, target, state.settings.threshold, hasCachedSynonymEvidence)
      next = { ...preview, target, kind, snapshot: state }
    }
    // The next event must see the settled hit area of the currently selected zone.
    if (next !== current) flushSync(() => setHover(next))
    const choice = next.choices[kind]
    return choice.allowed ? choice.effect : 'none'
  }

  function dropProps(target: GroupRef) {
    function over(event: DragEvent<HTMLElement>) {
      if (!source || !event.dataTransfer.types.includes(MIME)) return
      event.preventDefault()
      event.dataTransfer.dropEffect = selectZone(target, event.currentTarget, event.clientX)
    }
    return {
      onDragEnter: over,
      onDragOver: over,
      onDrop(event: DragEvent) {
        if (!source || source.owner.aborted || !event.dataTransfer.types.includes(MIME)) return
        event.preventDefault()
        event.stopPropagation()
        flushSync(end)
        if (sameGroup(source.item.ref, target)) return
        onDrop(source.item, hover && sameGroup(hover.target, target) ? hover : null)
      },
    }
  }

  const retarget = useEffectEvent((element: HTMLElement, x: number) => selectZone(targetOf(element), element, x))
  const detach = useEffectEvent((ref: GroupRef, id: string) => onDetach?.(ref, id))

  useLayoutEffect(() => {
    if (!source) return
    const { ref, wordId } = source.item
    const { owner } = source
    let frame = 0
    let previousTime = 0
    let fractionalPixels = 0
    let pointer: { x: number; y: number } | null = null

    function hideHint() {
      if (hint.current) hint.current.hidden = true
    }

    function showOutside(x: number, y: number) {
      setHover(null)
      const node = hint.current
      if (!node) return
      node.hidden = false
      node.style.left = Math.max(8, Math.min(x + 16, window.innerWidth - node.offsetWidth - 8)) + 'px'
      node.style.top = Math.max(8, Math.min(y + 20, window.innerHeight - node.offsetHeight - 8)) + 'px'
    }

    function stopScrolling() {
      cancelAnimationFrame(frame)
      frame = 0
      previousTime = 0
      fractionalPixels = 0
      pointer = null
    }

    function speed() {
      if (!scrollSurface || !pointer) return 0
      const value = edgeSpeed(pointer.y, window.innerHeight)
      if (!value) return 0
      const bounds = scrollSurface.current?.getBoundingClientRect()
      return bounds && pointer.x >= bounds.left && pointer.x < bounds.right ? value : 0
    }

    function scrollAtEdge(now: number) {
      frame = 0
      const velocity = speed()
      const scrolling = document.scrollingElement
      if (!pointer || owner.aborted || !scrolling || !velocity ||
          (velocity < 0 && scrolling.scrollTop <= 0) ||
          (velocity > 0 && scrolling.scrollTop >= scrolling.scrollHeight - scrolling.clientHeight)) {
        stopScrolling()
        return
      }
      const elapsed = previousTime ? Math.min(now - previousTime, 32) : 16
      previousTime = now
      fractionalPixels += velocity * elapsed / 1000
      const step = Math.trunc(fractionalPixels)
      if (step) {
        fractionalPixels -= step
        window.scrollBy({ top: step, behavior: 'instant' })
        const { x, y } = pointer
        const element = document.elementFromPoint(x, y)?.closest<HTMLElement>(DROP_SURFACE)
        if (element && scrollSurface?.current?.contains(element)) {
          hideHint()
          retarget(element, x)
        } else showOutside(x, y)
      }
      frame = requestAnimationFrame(scrollAtEdge)
    }

    function outside(event: globalThis.DragEvent) {
      return event.dataTransfer?.types.includes(MIME) && event.target instanceof Element && !event.target.closest(DROP_SURFACE)
    }

    function track(event: globalThis.DragEvent) {
      if (owner.aborted) return
      if (event.dataTransfer?.types.includes(MIME)) {
        pointer = { x: event.clientX, y: event.clientY }
        if (!speed()) stopScrolling()
        else if (!frame) frame = requestAnimationFrame(scrollAtEdge)
      }
      if (!outside(event)) {
        hideHint()
        return
      }
      showOutside(event.clientX, event.clientY)
      if (!canDetach) return
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
    }

    function leave(event: globalThis.DragEvent) {
      if (event.relatedTarget instanceof Node && document.contains(event.relatedTarget)) return
      // Child dragleave events may have a null relatedTarget and zeroed coordinates.
      if (event.target !== document && event.target !== document.documentElement) return
      stopScrolling()
      hideHint()
      setHover(null)
    }

    function finish(event: globalThis.DragEvent) {
      stopScrolling()
      if (!wordId || !canDetach || owner.aborted || !outside(event)) return
      event.preventDefault()
      event.stopPropagation()
      hideHint()
      flushSync(end)
      detach(ref, wordId)
    }

    const listeners = new AbortController()
    const options = { capture: true, signal: listeners.signal }
    document.addEventListener('dragover', track, options)
    document.addEventListener('dragenter', track, options)
    document.addEventListener('dragleave', leave, options)
    document.addEventListener('drop', finish, options)
    document.addEventListener('dragend', end, options)
    return () => {
      stopScrolling()
      listeners.abort()
    }
  }, [source, canDetach, end, scrollSurface, setHover])

  return { drag, hover, dragProps, dropProps, detachHint: canDetach ? hint : null }
}
