import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type PointerEvent } from 'react'
import { moveMember } from '@/lib/managementEdits'
import type { WordSnapshot } from '@/types'

type Gesture = {
  source: string
  phase: 'armed' | 'touch' | 'drag'
  over?: string
  after?: boolean
}

function belowCenter(row: HTMLElement, y: number) {
  const rect = row.getBoundingClientRect()
  return y > rect.top + rect.height / 2
}

/** The grip, keyboard and touch handlers publish the same ordered IDs to the editor. */
export function useMemberOrder(ids: string[], onChange: (next: string[]) => void, announce: (text: string) => void) {
  const [gesture, setGesture] = useState<Gesture | null>(null)
  // The final pointer move can arrive in the same frame as release.
  const gestureRef = useRef<Gesture | null>(null)
  const timer = useRef<number | undefined>(undefined)

  function track(next: Gesture | null) {
    gestureRef.current = next
    setGesture(next)
  }

  function stopHolding() {
    window.clearTimeout(timer.current)
    timer.current = undefined
  }

  useEffect(() => () => window.clearTimeout(timer.current), [])

  function reorder(source: string, target: string, after: boolean) {
    const next = moveMember(ids, source, target, after)
    if (next === ids) announce('顺序未改变')
    else onChange(next)
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, id: string) {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    event.preventDefault()
    const from = ids.indexOf(id)
    if (from < 0) return
    const down = event.key === 'ArrowDown'
    const target = ids[from + (down ? 1 : -1)]
    if (!target) announce(down ? '已经是最后一位' : '已经是第一位')
    else reorder(id, target, down)
  }

  function press(event: PointerEvent<HTMLButtonElement>, word: WordSnapshot) {
    if (event.button !== 0) return
    stopHolding()
    if (event.pointerType !== 'touch') {
      track({ source: word.id, phase: 'armed' })
      return
    }
    timer.current = window.setTimeout(() => {
      track({ source: word.id, phase: 'touch' })
      announce(`已按住「${word.text}」。拖动可排序，按上下方向键也可以调整顺序。`)
    }, 200)
  }

  function pointerMove(event: PointerEvent<HTMLButtonElement>) {
    const active = gestureRef.current
    if (active?.phase !== 'touch') return
    const row = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-editor-row-id]')
    const over = row?.dataset.editorRowId
    if (!row || !over) return
    const after = belowCenter(row, event.clientY)
    if (over !== active.over || after !== active.after) track({ ...active, over, after })
  }

  function release(cancel: boolean) {
    stopHolding()
    const active = gestureRef.current
    // Native HTML drag sends pointercancel at dragstart. Drop/dragend owns that gesture.
    if (active?.phase === 'drag') return
    if (!cancel && active?.phase === 'touch' && active.over) reorder(active.source, active.over, !!active.after)
    track(null)
  }

  function handleProps(word: WordSnapshot) {
    return {
      'data-armed': gesture?.source === word.id,
      onPointerDown: (event: PointerEvent<HTMLButtonElement>) => press(event, word),
      onPointerUp: () => release(false),
      onPointerMove: pointerMove,
      onPointerCancel: () => release(true),
      onPointerLeave: () => { if (!gestureRef.current) stopHolding() },
      onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => onKeyDown(event, word.id),
      onDragStart(event: DragEvent<HTMLButtonElement>) {
        if (gestureRef.current?.source !== word.id) {
          event.preventDefault()
          return
        }
        track({ source: word.id, phase: 'drag' })
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData('text/plain', word.id)
      },
      onDragEnd: () => track(null),
    }
  }

  function rowProps(id: string) {
    return {
      'data-editor-row-id': id,
      'data-dragging': gesture?.phase === 'drag' && gesture.source === id,
      'data-over': gesture?.over === id && (gesture.phase !== 'drag' || gesture.source !== id),
      onDragOver(event: DragEvent<HTMLLIElement>) {
        event.preventDefault()
        const active = gestureRef.current
        if (active?.phase !== 'drag') return
        event.dataTransfer.dropEffect = 'move'
        if (active.over !== id) track({ ...active, over: id })
      },
      onDragLeave(event: DragEvent<HTMLLIElement>) {
        const active = gestureRef.current
        if (active?.over === id && !event.currentTarget.contains(event.relatedTarget as Node | null)) {
          track({ ...active, over: undefined })
        }
      },
      onDrop(event: DragEvent<HTMLLIElement>) {
        event.preventDefault()
        const active = gestureRef.current
        if (active?.phase !== 'drag') return
        reorder(active.source, id, belowCenter(event.currentTarget, event.clientY))
        track(null)
      },
    }
  }

  return { rowProps, handleProps, onKeyDown }
}
