import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { LayoutGrid, List, Pencil, Plus, Search, LibraryBig, Unlink } from '@/components/ui/icons'
import { toast } from 'sonner'
import { notifyManagementChange } from './managementFeedback'
import { useManagementPage } from './useManagementPage'
import type { WordJump } from './navigation'
import { useRelationView } from '@/hooks/useRelationView'
import { useLibrary } from '@/store/libraryContext'
import ManagementItem from './ManagementItem'
import type { GroupRef } from '@/types'
import {
  RELATION_FILTERS,
  groupKey,
  deriveManagementView,
  type ManagementCard,
  type ManagementSort,
} from '@/lib/managementView'
import { useDefinitionRetry } from './useDefinitionRetry'
import { RELATION_LABELS } from '@/lib/groupNames'
import { useManagementDrag } from './useManagementDrag'
import UnifiedEntry from '@/sections/UnifiedEntry'
import ManagementEditor, { type EditorRequest } from '@/sections/ManagementEditor'
import MasonryCards from '@/sections/MasonryCards'
import { Button } from '@/components/ui/button'
import PageControls from './PageControls'
import LibrarySearch from './LibrarySearch'
import { sameGroup } from '@/lib/relations'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

const sortLabels: Record<ManagementSort, string> = {
  newest: '晚 → 早',
  oldest: '早 → 晚',
  az: 'A → Z',
  za: 'Z → A',
}

// Toolbar measurement and focus live as long as the page. Keep the callbacks
// independent of the current library, card index and drag session.
function useManagementToolbar(active: boolean) {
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
  return { surfaceRef, toolbarRef, stickyFrame, entryInput, resumeInput, restoreFocus }
}

// Drag feedback and dictionary progress update only the results. The toolbar and the
// location action stay with the page, even as the pointer crosses several drop zones.
function ManagementResults({
  active, model, page, toolbar, locateWord, onEdit,
}: {
  active: boolean
  model: ReturnType<typeof deriveManagementView>
  page: Pick<ReturnType<typeof useManagementPage>, 'listing' | 'locationProps' | 'editHint' | 'revealDrop'>
  toolbar: Pick<ReturnType<typeof useManagementToolbar>, 'surfaceRef' | 'toolbarRef' | 'resumeInput' | 'restoreFocus'>
  locateWord: (id: string, group: GroupRef) => void
  onEdit: (request: EditorRequest) => void
}) {
  const { getCurrentState, mergeGroups, removeGroupMember, librarySignal } = useLibrary()
  const { surfaceRef, toolbarRef, resumeInput, restoreFocus } = toolbar
  const { listing, locationProps, editHint, revealDrop } = page

  function notifyUndo(title: string, undo: () => void) {
    notifyManagementChange(librarySignal, title, () => {
      undo()
      resumeInput()
    })
  }
  const retryButton = useDefinitionRetry(notifyUndo, restoreFocus)
  const gestures = useManagementDrag({
    previewDrop: model.previewDrop,
    scrollSurface: surfaceRef,
    active,
    onDetach(ref, wordId) {
      try {
        const word = getCurrentState().words[wordId]
        const { undo } = removeGroupMember(ref, wordId)
        revealDrop(null)
        notifyUndo(`已将「${word.text}」移出本组`, undo)
      } catch (error) {
        toast.error(error instanceof Error ? error.message : '未能移出本组')
      }
      resumeInput()
    },
    onDrop(source, current) {
      resumeInput()
      if (!current) return
      const { kind, target, choices, snapshot } = current
      const choice = choices[kind]
      if (!choice.allowed) {
        toast.info(choice.reason)
        return
      }
      try {
        if (getCurrentState() !== snapshot) throw new Error('词库已变化，请重新拖放')
        const { value: result, undo } = mergeGroups(source, target, kind)
        revealDrop(result)
        notifyUndo(
          choice.action === 'join'
            ? `已加入${RELATION_LABELS[kind]}`
            : choice.action === 'merge'
              ? `已合并为${RELATION_LABELS[kind]}`
              : `已创建${RELATION_LABELS[kind]}`,
          undo,
        )
      } catch (error) {
        toast.error(error instanceof Error ? error.message : '分组未完成')
      }
    },
  })

  const { detachHint } = gestures

  function editButton(name: string, request: EditorRequest, hint = false) {
    const word = request.target.kind === 'isolated' || request.focusWordId !== undefined
    return (
      <Button
        variant="ghost"
        size="icon-sm"
        data-edit-hint={hint || undefined}
        className={hint ? 'text-primary' : undefined}
        data-hint={word ? '编辑单词' : '编辑词组'}
        aria-label={'编辑 ' + name}
        onClick={() => onEdit(request)}
      >
        <Pencil />
      </Button>
    )
  }

  function renderCard(card: ManagementCard) {
    const hint = !!editHint && sameGroup(editHint, card)
    return (
      <ManagementItem
        key={groupKey(card)}
        card={card}
        gestures={gestures}
        locationProps={locationProps}
        toolbar={toolbarRef}
      >
        {retryButton(card.words)}
        {editButton(card.name, { target: { kind: card.kind, id: card.id } }, hint)}
      </ManagementItem>
    )
  }

  return (
    <>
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
              <ManagementItem
                key={word.id}
                word={word}
                links={model.relations[word.id]}
                locateWord={locateWord}
                gestures={gestures}
                locationProps={locationProps}
                toolbar={toolbarRef}
              >
                {retryButton([word])}
                {editButton(word.text, { target: model.relations[word.id][0] ?? ref, focusWordId: word.id })}
              </ManagementItem>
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
    </>
  )
}

export default function Management({
  active = true,
  locateRequest,
}: {
  active?: boolean
  locateRequest?: WordJump
}) {
  const { state, librarySignal } = useLibrary()
  const toolbar = useManagementToolbar(active)
  const { surfaceRef, toolbarRef, stickyFrame, entryInput, resumeInput, restoreFocus } = toolbar
  const [editor, setEditor] = useState<EditorRequest | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const model = useRelationView(state, deriveManagementView)
  const page = useManagementPage(model, active, librarySignal)
  const { listing, order: { view, sort, options }, filters, orderBy, filterBy, locate, changePage } = page

  function locateWord(id: string, group?: GroupRef) {
    if (!locate(id, group)) return
    setSearchOpen(false)
    resumeInput()
  }

  const handledLocate = useRef<WordJump | null>(null)
  const followJump = useEffectEvent((jump: WordJump) => {
    if (jump.owner.aborted) return
    handledLocate.current = jump
    locateWord(jump.id)
  })
  useEffect(() => {
    if (!active || locateRequest?.owner !== librarySignal || handledLocate.current === locateRequest) return
    const frame = requestAnimationFrame(() => followJump(locateRequest))
    return window.cancelAnimationFrame.bind(window, frame)
  }, [active, librarySignal, locateRequest])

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
      <ManagementResults
        active={active}
        model={model}
        page={page}
        toolbar={toolbar}
        locateWord={locateWord}
        onEdit={setEditor}
      />
      <PageControls page={listing.page} pages={listing.pages} onChange={changePage} />
      <LibrarySearch
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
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
