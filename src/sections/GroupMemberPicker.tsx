import { isComposing } from '@/components/ui/keyboard'
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { Plus, Search } from '@/components/ui/icons'
import { RELATION_LABELS } from '@/lib/groupNames'
import type { GroupKind, WordSnapshot } from '@/types'

interface PickerProps {
  input: RefObject<HTMLInputElement | null>
  query: string
  onQuery: (value: string) => void
  candidates: WordSnapshot[]
  memberships: (id: string) => GroupKind[]
  onAdd: (word: WordSnapshot) => void
}

/** Limit the chip preview without introducing another scrolling surface.
 * The full ordered selection remains reachable in the member editor. */
export function SelectedMembers({ words, render, onExpand }: {
  words: WordSnapshot[]
  render: (word: WordSnapshot) => ReactNode
  onExpand: () => void
}) {
  const tray = useRef<HTMLDivElement>(null)
  const [hidden, setHidden] = useState(0)
  useLayoutEffect(() => {
    const node = tray.current
    if (!node) return
    function measure() {
      if (!node) return
      const chips = Array.from(node.querySelectorAll<HTMLElement>('.member-chip'))
      const limit = node.clientHeight
      const firstHidden = chips.findIndex(chip => chip.offsetTop + chip.offsetHeight > limit)
      const count = firstHidden < 0 ? 0 : chips.length - firstHidden
      chips.forEach((chip, index) => { chip.inert = index >= chips.length - count })
      setHidden(count)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    measure()
    return () => observer.disconnect()
  }, [words])
  return (
    <div className="member-selection">
      <div ref={tray} className="member-chips">{words.map(render)}</div>
      {hidden > 0 && <button type="button" className="member-more" aria-label="查看全部成员" onClick={onExpand}>+{hidden}</button>}
    </div>
  )
}

export default function GroupMemberPicker({ input, query, onQuery, candidates, memberships, onAdd }: PickerProps) {
  const viewport = useRef<HTMLDivElement>(null)
  const [keyboard, setKeyboard] = useState(false)

  useLayoutEffect(() => {
    const list = viewport.current
    if (!list) return
    let timer: number | undefined
    const updateEdge = () => {
      list.toggleAttribute('data-more', list.scrollHeight - list.scrollTop - list.clientHeight > 1)
    }
    const scroll = () => {
      updateEdge()
      list.setAttribute('data-scrolling', '')
      clearTimeout(timer)
      timer = window.setTimeout(() => list.removeAttribute('data-scrolling'), 600)
    }
    // Fit only complete rows at rest, including after the chip tray wraps.
    // Distribute spare space in 4px steps and leave the remainder below the list.
    const space = list.parentElement!
    const resize = () => {
      const height = space.clientHeight
      const rows = Math.max(1, Math.floor(height / 72))
      const rowHeight = Math.max(72, Math.min(96, 4 * Math.floor(height / rows / 4)))
      list.style.height = rows * rowHeight + 'px'
      list.style.setProperty('--candidate-height', rowHeight + 'px')
      updateEdge()
    }
    const observer = new ResizeObserver(resize)
    observer.observe(space)
    list.addEventListener('scroll', scroll, { passive: true })
    resize()
    return () => {
      observer.disconnect()
      list.removeEventListener('scroll', scroll)
      clearTimeout(timer)
    }
  }, [])

  useLayoutEffect(() => {
    const list = viewport.current
    if (!list) return
    list.scrollTop = 0
    list.toggleAttribute('data-more', list.scrollHeight > list.clientHeight + 1)
  }, [candidates])

  function add(word: WordSnapshot) {
    onAdd(word)
    input.current?.focus({ preventScroll: true })
    input.current?.select()
  }

  function navigate(event: KeyboardEvent, index: number) {
    if (isComposing(event.nativeEvent)) return
    if (event.key === 'Enter' && index < 0 && query.trim() && candidates[0]) {
      event.preventDefault()
      add(candidates[0])
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    if (!candidates.length) return
    const down = event.key === 'ArrowDown'
    const next = index < 0 ? (down ? 0 : candidates.length - 1) : index + (down ? 1 : -1)
    setKeyboard(true)
    if (next < 0) {
      input.current?.focus({ preventScroll: true })
      return
    }
    const row = viewport.current?.querySelectorAll('button')[Math.min(next, candidates.length - 1)]
    row?.focus({ preventScroll: true })
    row?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  }

  return <>
    <div className="member-search">
      <Search />
      <input ref={input} type="text" value={query}
        onChange={event => onQuery(event.target.value)}
        onKeyDown={event => navigate(event, -1)}
        placeholder="搜索单词、音标或释义" aria-label="搜索可添加的单词" autoComplete="off" />
    </div>
    <div className="candidate-space">
      <div ref={viewport} className="member-candidates" role="group" aria-label="候选词"
        data-keyboard={keyboard || undefined} onPointerMove={() => { if (keyboard) setKeyboard(false) }}>
        {!candidates.length && <p className="py-6 text-center text-sm text-muted-foreground">
          {query.trim() ? '没有匹配的单词' : '没有可添加的单词'}
        </p>}
        {candidates.map((word, index) =>
          <button type="button" key={word.id} className="candidate-row" aria-label={'添加 ' + word.text}
            tabIndex={-1} onKeyDown={event => navigate(event, index)} onClick={() => add(word)}>
            <span className="min-w-0 flex-1">
              <span className="candidate-heading">
                <span className="font-word truncate text-base">{word.text}</span>
                {word.phonetic && <span className="font-word truncate">{word.phonetic}</span>}
                <span className="truncate empty:hidden">{memberships(word.id).map(kind => RELATION_LABELS[kind]).join(' · ')}</span>
              </span>
              <span className="font-word mt-1 block truncate" data-hint-overflow="" data-hint={word.gloss}>{word.gloss || '（暂无释义）'}</span>
            </span>
            <Plus />
          </button>
        )}
      </div>
    </div>
  </>
}
