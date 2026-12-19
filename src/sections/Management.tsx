import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { LayoutGrid, List, Pencil, Plus, Refresh, Search, LibraryBig, Unlink } from '@/components/ui/icons'
import { toast } from 'sonner'
import { notifyManagementChange } from './managementFeedback'
import { preferredScrollBehavior } from '@/hooks/useReducedMotion'
import { useRelationView } from '@/hooks/useRelationView'
import { useLibrary } from '@/store/libraryContext'
import { guideBoard, wrongDrop, type GuidePractice } from '@/sections/tutorial'
import { RELATION_KINDS, type DragItem, type GroupKind, type GroupRef, type WordSnapshot } from '@/types'
import {
  changeFilters,
  RELATION_FILTERS,
  managementOrder,
  managementListing,
  membershipsOf,
  deriveManagementView,
  managementWords,
  sortManagementCards,
  type ManagementCard,
  type ManagementFilters,
  type ManagementSort,
  type RelationFilter,
  type ManagementPageRequest,
  type WordLocation,
} from '@/lib/managementView'
import { mergeGroups, removeGroupMember } from '@/lib/grouping'
import { needsDefinitionRetry } from '@/platform/dictionary'
import { useDefinitionRetry } from './useDefinitionRetry'
import { RELATION_LABELS } from '@/lib/groupNames'
import { RelationTag } from './RelationTag'
import { useManagementDrag } from './useManagementDrag'
import UnifiedEntry from '@/sections/UnifiedEntry'
import ManagementEditor, { type EditorRequest } from '@/sections/ManagementEditor'
import MasteryControl from '@/sections/MasteryControl'
import CollapsibleGloss from '@/sections/CollapsibleGloss'
import MasonryCards from '@/sections/MasonryCards'
import DropZoneOverlay from '@/sections/DropZoneOverlay'
import { Button } from '@/components/ui/button'
import PageControls from './PageControls'
import LibrarySearch from './LibrarySearch'
import { sameGroup } from '@/lib/relations'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

const sortLabels: Record<ManagementSort, string> = {
  newest: '晚 → 早',
  oldest: '早 → 晚',
  az: 'A → Z',
  za: 'Z → A',
}
const key = (ref: GroupRef) => ref.kind + ':' + ref.id

export default function Management({
  practice,
  active = true,
  locateRequest,
}: {
  practice?: GuidePractice
  active?: boolean
  locateRequest?: { id: string } | null
}) {
  const { state, getCurrentState, managementTransaction, librarySignal } = useLibrary()
  const guideTask = practice?.id
  const board = practice?.screen === 'board' ? practice : undefined
  const editHintShown = useRef(false)
  const [choosing, setChoosing] = useState(false)
  const surfaceRef = useRef<HTMLDivElement>(null)
  const toolbarRef = useRef<HTMLDivElement>(null)
  const stickyFrame = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const frame = stickyFrame.current,
      controls = toolbarRef.current
    if (!frame || !controls) return
    // Reserve the expanded height to prevent scroll anchoring feedback.
    let settle: number | undefined
    const size = new ResizeObserver(([entry]) => {
      clearTimeout(settle)
      const height = entry.borderBoxSize[0].blockSize
      if (!height || document.documentElement.hasAttribute('data-compact')) return
      const reserve = () => {
        frame.style.minHeight = height + 'px'
      }
      // During expansion ResizeObserver reports every intermediate frame.
      // Only reduce the reservation after a real reflow (resize, progress text).
      if (height >= parseFloat(frame.style.minHeight || '0')) reserve()
      else settle = window.setTimeout(reserve, 220)
    })
    size.observe(controls, { box: 'border-box' })
    return () => {
      size.disconnect()
      clearTimeout(settle)
    }
  }, [])
  const entryInput = useRef<HTMLInputElement>(null)
  const resumeInput = useCallback(() => {
    requestAnimationFrame(() => {
      const input = entryInput.current
      if (!input?.getClientRects().length || document.activeElement === input) return
      if (
        document.querySelector(
          '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [data-slot="select-content"][data-state="open"], [role="menu"][data-state="open"]',
        )
      )
        return
      input.focus({ preventScroll: true })
    })
  }, [])
  const restoreFocus = (event: Event) => {
    event.preventDefault()
    resumeInput()
  }
  useEffect(() => {
    if (active) resumeInput()
  }, [active, resumeInput])

  const [filters, setFilters] = useState<ManagementFilters>([])
  const [{ view, sort, options }, setOrder] = useState(() => managementOrder())
  const [request, requestPage] = useState<ManagementPageRequest>(0)
  const [editor, setEditor] = useState<EditorRequest | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const closeSearch = useCallback(() => setSearchOpen(false), [])
  const [locate, setLocate] = useState<WordLocation | null>(null)
  useEffect(() => {
    if (!active || !locate) return
    // Measure after the page change and the masonry layout. Highlight exactly
    // the same occurrence we scroll to, even if a word has several relations.
    const scroll = window.setTimeout(() => {
      const { id, group } = locate
      const selector = `[data-management-word="${CSS.escape(id)}"]`
      const preferred =
        group &&
        surfaceRef.current?.querySelector(
          `[data-card-kind="${group.kind}"][data-card-id="${CSS.escape(group.id)}"] ${selector}`,
        )
      const row = preferred || surfaceRef.current?.querySelector(selector)
      if (row?.getClientRects().length) {
        row.scrollIntoView({ behavior: preferredScrollBehavior(), block: 'center' })
      }
    }, 80)
    const clear = window.setTimeout(() => setLocate(null), 2280)
    return () => {
      window.clearTimeout(scroll)
      window.clearTimeout(clear)
    }
  }, [active, locate])
  const [editHint, setEditHint] = useState<string | null>(null)
  useEffect(() => {
    if (!editHint) return
    const timer = window.setTimeout(() => setEditHint(null), 5000)
    return () => window.clearTimeout(timer)
  }, [editHint])
  const model = useRelationView(state, deriveManagementView)
  const cards = useMemo(() => sortManagementCards(model.cards, sort, filters), [model.cards, sort, filters])
  const rows = useMemo(
    () =>
      view === 'cards'
        ? ({ view, items: cards } as const)
        : ({ view, items: managementWords(cards, sort) } as const),
    [view, cards, sort],
  )
  const listing = useMemo(() => managementListing(rows, request), [rows, request])
  // Resolve a location once. Later edits should only clamp the page, never replay a jump.
  if (listing.page !== request) {
    requestPage(listing.page)
    if (listing.locate) setLocate(listing.locate)
  }
  function orderBy(nextView: typeof view, requested: string = sort) {
    setOrder(managementOrder(nextView, requested))
    requestPage(0)
  }
  function filterBy(kind?: RelationFilter) {
    requestPage(0)
    setFilters((current) => changeFilters(current, kind))
    window.scrollTo({ top: 0, behavior: 'instant' })
  }
  const handledLocate = useRef<typeof locateRequest>(null)
  const locateWord = useCallback(
    (id: string, group?: GroupRef) => {
      if (group && group.kind !== 'isolated') setOrder((current) => managementOrder('cards', current.sort))
      setFilters((current) => (current.length ? [] : current))
      requestPage({ id, group })
      closeSearch()
      resumeInput()
    },
    [resumeInput, closeSearch],
  )
  useEffect(() => {
    if (!active || !locateRequest || handledLocate.current === locateRequest) return
    const frame = requestAnimationFrame(() => {
      handledLocate.current = locateRequest
      locateWord(locateRequest.id)
    })
    return () => cancelAnimationFrame(frame)
  }, [active, locateRequest, locateWord])
  const notifyUndo = useCallback(
    (title: string, undo: () => void) => {
      if (guideTask) return
      notifyManagementChange(librarySignal, title, () => {
        undo()
        resumeInput()
      })
    },
    [guideTask, resumeInput, librarySignal],
  )
  const { retryWord, retrying } = useDefinitionRetry(notifyUndo)
  function retryButton(suspect: WordSnapshot[]) {
    if (!suspect.length) return null
    const word = suspect[0]
    if (suspect.length === 1) {
      const busy = retrying.includes(word.id)
      const label = busy ? `正在重试 ${word.text} 的释义` : `重试 ${word.text} 的释义`
      return (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          data-hint={label}
          disabled={busy}
          onClick={() => void retryWord(word)}
        >
          <Refresh className={busy ? 'animate-spin' : ''} />
        </Button>
      )
    }
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="重试组内单词的释义"
            data-hint="重试组内单词的释义"
          >
            <Refresh />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" onCloseAutoFocus={restoreFocus}>
          {suspect.map((word) => (
            <DropdownMenuItem
              key={word.id}
              disabled={retrying.includes(word.id)}
              onSelect={() => void retryWord(word)}
            >
              {retrying.includes(word.id) ? '正在重试' : '重试'}{' '}
              <span className="font-word text-base">{word.text}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }
  const { drag, hover, dragProps, dropProps, detachHint } = useManagementDrag({
    surface: surfaceRef,
    active,
    startPractice: practice
      ? (item) => {
          setChoosing(false)
          if (board?.id === 'card' && item.wordId) {
            practice.report(false, board.wordDragHint)
            return false
          }
          return true
        }
      : undefined,
    onDetach(ref, wordId) {
      try {
        const word = getCurrentState().words[wordId]
        const { undo } = managementTransaction((draft) => removeGroupMember(draft, ref, wordId))
        setFilters((current) => changeFilters(current, 'isolated', 'reveal'))
        notifyUndo(`已将「${word.text}」移出本组`, undo)
      } catch (error) {
        toast.error(error instanceof Error ? error.message : '未能移出本组')
      }
      resumeInput()
    },
    onDrop(source, current) {
      resumeInput()
      if (!current) return
      if (practice) {
        practiceDrop(source, current.target, current.kind)
        return
      }
      const { kind, target, plans, snapshot } = current
      const plan = plans[kind]
      if (!plan.allowed) {
        toast.info(plan.preview)
        return
      }
      try {
        if (getCurrentState() !== snapshot) throw new Error('词库已变化，请重新拖放')
        const { value: result, undo } = managementTransaction((draft) =>
          mergeGroups(draft, source, target, kind),
        )
        const resultKey = key(result)
        const nextFilters = changeFilters(filters, kind, 'reveal')
        if (nextFilters !== filters) setFilters(nextFilters)
        if (view === 'cards') {
          requestPage({ group: result, fallback: listing.page })
          if (!editHintShown.current) {
            editHintShown.current = true
            setEditHint(resultKey)
          }
        }
        notifyUndo(
          plan.action === 'join' || plan.action === 'extend'
            ? `已加入${RELATION_LABELS[kind]}`
            : plan.action === 'merge'
              ? `已合并为${RELATION_LABELS[kind]}`
              : `已创建${RELATION_LABELS[kind]}`,
          undo,
        )
      } catch (error) {
        toast.error(error instanceof Error ? error.message : '分组未完成')
      }
    },
  })
  // Both input methods use the production transaction, scoped to the temporary provider.
  function practiceDrop(source: DragItem, target: GroupRef, kind: GroupKind) {
    if (!board) return
    if (kind !== board.kind) {
      board.report(false, wrongDrop(board, kind))
      return
    }
    managementTransaction((draft) => mergeGroups(draft, source, target, kind))
    setChoosing(false)
    board.report(true, board.success)
  }
  function dropOverlay(target: GroupRef) {
    return hover && sameGroup(hover.target, target) ? (
      <DropZoneOverlay
        active={hover.kind}
        plans={hover.plans}
        recommended={hover.recommended}
        toolbar={toolbarRef}
      />
    ) : null
  }
  function wordBody(word: WordSnapshot, card?: ManagementCard) {
    const ref: GroupRef = card ? { kind: card.kind, id: card.id } : { kind: 'isolated', id: word.id }
    const item: DragItem = { ref, wordId: word.id }
    const relation = model.relations[word.id]
    const located = locate?.id === word.id && (!card || (locate.group && sameGroup(locate.group, card)))
    return (
      <div
        data-located={located || undefined}
        data-management-word={word.id}
        data-drag-word={word.id}
        draggable={!board || word.id === board.dragWord || (!board.dragWord && card?.id === board.from)}
        {...dragProps(item)}
        className={'management-word min-w-0 px-2 py-3 ' + (drag?.wordId === word.id ? 'is-dragging' : '')}
      >
        <div className="flex min-w-0 items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
            <span className="font-word min-w-0 [overflow-wrap:anywhere] text-xl">
              <span className="word-headword">{word.text}</span>
            </span>
            {word.phonetic && (
              <span className="font-word min-w-0 [overflow-wrap:anywhere] text-sm text-muted-foreground">
                {word.phonetic}
              </span>
            )}
            {!card && (
              <span className="flex flex-wrap gap-1">
                {membershipsOf(relation).map((kind) => (
                  <RelationTag key={kind} kind={kind} />
                ))}
              </span>
            )}
          </div>
          <MasteryControl value={state.stats[word.id]?.level ?? 0} />
        </div>
        <CollapsibleGloss text={word.gloss} className="mt-2" />
        {!card && relation.length > 0 && (
          <div className="mt-1 flex min-w-0 flex-wrap gap-x-3 gap-y-1">
            {relation.map((group) => (
              <button
                key={key(group)}
                type="button"
                onClick={() => locateWord(word.id, group)}
                className="min-w-0 break-words text-left text-xs text-muted-foreground hover:text-primary hover:underline"
              >
                {group.name}
              </button>
            ))}
          </div>
        )}
      </div>
    )
  }
  function renderCard(card: ManagementCard) {
    const ref: GroupRef = { kind: card.kind, id: card.id }
    const hint = editHint === key(ref),
      isSource = drag && !drag.wordId && sameGroup(drag.ref, ref)
    const title = card.heading
    return (
      <article
        key={key(ref)}
        data-card-id={card.id}
        data-card-kind={card.kind}
        draggable={!board || (!board.dragWord && card.id === board.from)}
        {...dragProps({ ref })}
        {...dropProps(ref)}
        className={
          'management-card drop-zone-surface min-w-0 rounded-2xl bg-muted ' + (isSource ? 'is-dragging' : '')
        }
      >
        <div className="card-heading">
          {card.kind !== 'isolated' && <RelationTag kind={card.kind} />}
          {title && (
            <h3 className="line-clamp-2 break-words" data-hint-overflow="" data-hint={title}>
              {title}
            </h3>
          )}
          <div className="row-tools flex shrink-0 gap-1">
            {retryButton(card.words.filter(needsDefinitionRetry))}
            <Button
              variant="ghost"
              size="icon-sm"
              data-edit-hint={hint || undefined}
              className={hint ? 'text-primary' : undefined}
              data-hint={card.kind === 'isolated' ? '编辑单词' : '编辑词组'}
              aria-label={'编辑 ' + card.name}
              onClick={() => setEditor({ target: ref })}
            >
              <Pencil />
            </Button>
          </div>
        </div>
        <div className="card-words space-y-6">
          {card.words.map((word) => (
            <div key={word.id}>{wordBody(word, card)}</div>
          ))}
        </div>
        {dropOverlay(ref)}
      </article>
    )
  }
  if (practice?.screen === 'members') {
    return (
      <ManagementEditor
        target={practice.target}
        practice={practice}
        relations={model.relations}
        onClose={() => {}}
      />
    )
  }
  if (board) {
    const { from, to, result } = guideBoard(board, cards)
    if (result)
      return (
        <div className="guide-result" inert>
          {renderCard(result)}
        </div>
      )
    if (!from || !to) return null
    const pick = (kind: GroupKind) => practiceDrop({ ref: from, wordId: board.dragWord }, to, kind)
    const choose = () => {
      setChoosing((value) => !value)
      board.report(false, '')
    }
    return (
      <div className="guide-board" ref={surfaceRef}>
        <div
          data-guide-source
          role="button"
          tabIndex={0}
          aria-pressed={choosing}
          aria-label={board.selection}
          onClick={choose}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              choose()
            }
          }}
        >
          {renderCard(from)}
        </div>
        <div data-guide-destination>
          {renderCard(to)}
          {!drag && (choosing || board.preview) && (
            <div className="guide-choices" aria-label="选择关系类型" role="group">
              {RELATION_KINDS.map((kind) => (
                <button
                  type="button"
                  key={kind}
                  data-demo={(board.preview && kind === board.kind) || undefined}
                  onClick={() => pick(kind)}
                >
                  {RELATION_LABELS[kind]}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    )
  }
  return (
    <div
      ref={surfaceRef}
      className="library-surface space-y-8"
      onClick={(event) => {
        // Delegate row clicks to the real keyboard-accessible control. Keep
        // editor actions, relation links, drag handles and portal events separate.
        const target = event.target
        if (
          target instanceof Element &&
          event.currentTarget.contains(target) &&
          !target.closest('input, textarea, [contenteditable]') &&
          window.getSelection()?.isCollapsed !== false
        ) {
          if (!target.closest('button')) {
            const row = target.closest('[data-management-word], [data-card-kind="isolated"]')
            const toggle = row?.querySelector<HTMLButtonElement>('.management-gloss-toggle')
            if (toggle) {
              toggle.click()
              return
            }
          }
          resumeInput()
        }
      }}
    >
      <div ref={stickyFrame} className="management-sticky">
        <div ref={toolbarRef} className="management-sticky-inner">
          <UnifiedEntry
            visible={active}
            onLocateWord={locateWord}
            inputRef={entryInput}
            onResumeInput={resumeInput}
          />
          <section className="management-toolbar" aria-label="词汇管理工具" data-tutor="management">
            <div className="management-heading-copy">
              <h2>词库</h2>
              <span className="text-sm text-muted-foreground">{model.words.length} 词</span>
            </div>
            <div className="management-filters" role="group" aria-label="筛选词库">
              <button type="button" aria-pressed={!filters.length} onClick={() => filterBy()}>
                全部
              </button>
              {RELATION_FILTERS.map((kind) => (
                <button
                  key={kind}
                  type="button"
                  aria-pressed={filters.includes(kind)}
                  onClick={() => filterBy(kind)}
                >
                  {RELATION_LABELS[kind]}
                </button>
              ))}
            </div>
            <div className="management-actions">
              <Button
                variant="ghost"
                size="sm"
                className="new-group"
                onClick={() => setEditor({ target: { kind: 'shape' } })}
              >
                <Plus />
                新建词组
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="搜索词库"
                data-hint="搜索词库"
                onClick={() => setSearchOpen(true)}
              >
                <Search />
              </Button>
              <Select value={sort} onValueChange={(value) => orderBy(view, value)}>
                <SelectTrigger size="sm" aria-label="排序方式" className="management-sort">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent onCloseAutoFocus={restoreFocus}>
                  {options.map((value) => (
                    <SelectItem key={value} value={value}>
                      {value === 'newest' || value === 'oldest' ? (
                        <span>
                          <span className="sort-context">添加时间：</span>
                          {sortLabels[value]}
                        </span>
                      ) : (
                        sortLabels[value]
                      )}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <div className="view-toggle flex shrink-0 rounded-lg bg-muted p-1">
                <Button
                  size="icon-sm"
                  variant={view === 'cards' ? 'outline' : 'ghost'}
                  data-hint="瀑布流视图"
                  aria-label="瀑布流视图"
                  aria-pressed={view === 'cards'}
                  onClick={() => orderBy('cards')}
                >
                  <LayoutGrid />
                </Button>
                <Button
                  size="icon-sm"
                  variant={view === 'list' ? 'outline' : 'ghost'}
                  data-hint="列表视图"
                  aria-label="列表视图"
                  aria-pressed={view === 'list'}
                  onClick={() => orderBy('list')}
                >
                  <List />
                </Button>
              </div>
            </div>
          </section>
        </div>
      </div>
      {!listing.items.length ? (
        <div className="py-16 text-center">
          <LibraryBig className="mx-auto text-muted-foreground" />
          <p className="mt-3 text-sm text-muted-foreground">
            {model.words.length ? '无匹配单词' : '词库为空'}
          </p>
        </div>
      ) : listing.view === 'cards' ? (
        <MasonryCards cards={listing.items} renderCard={renderCard} />
      ) : (
        <div className="space-y-4">
          {listing.items.map((word) => {
            const ref: GroupRef = { kind: 'isolated', id: word.id }
            return (
              <div
                key={word.id}
                data-list-drop-target={word.id}
                className="drop-zone-surface flex min-w-0 items-center gap-2"
                {...dropProps(ref)}
              >
                <div className="min-w-0 flex-1">{wordBody(word)}</div>
                {needsDefinitionRetry(word) && retryButton([word])}
                <Button
                  variant="ghost"
                  size="icon-sm"
                  data-hint="编辑单词"
                  aria-label={'编辑 ' + word.text}
                  onClick={() =>
                    setEditor({ target: model.relations[word.id][0] ?? ref, focusWordId: word.id })
                  }
                >
                  <Pencil />
                </Button>
                {dropOverlay(ref)}
              </div>
            )
          })}
        </div>
      )}
      {detachHint &&
        createPortal(
          <div ref={detachHint} hidden aria-hidden="true" className="ui-hint detach-hint">
            <Unlink />
            松开移出本组
          </div>,
          document.body,
        )}
      <PageControls
        page={listing.page}
        pages={listing.pages}
        onChange={(next) => {
          requestPage(next)
          window.scrollTo({ top: 0, behavior: preferredScrollBehavior() })
        }}
      />
      <LibrarySearch
        open={searchOpen}
        onClose={closeSearch}
        onCloseAutoFocus={restoreFocus}
        model={model}
        locateWord={locateWord}
      />
      {editor && (
        <ManagementEditor
          key={editor.target.kind + ':' + (editor.target.id ?? 'new')}
          {...editor}
          relations={model.relations}
          onCloseAutoFocus={restoreFocus}
          onClose={() => setEditor(null)}
        />
      )}
    </div>
  )
}
