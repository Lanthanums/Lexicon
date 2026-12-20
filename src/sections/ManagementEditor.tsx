import { RadioGroup } from '@/components/ui/RadioGroup'
import { useMemberOrder } from '@/hooks/useMemberOrder'
import { clampMasteryLevel } from '@/lib/memorySchedule'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronDown,
  Menu,
  Plus,
  Pencil,
  X,
  ShieldAlert,
  Trash2,
} from '@/components/ui/icons'
import { toast } from 'sonner'
import { memberFeedback, type MemberPractice } from '@/sections/tutorial'
import { useLibrary } from '@/store/libraryContext'
import {
  editableWord, inspectManagementDraft, openManagementDraft, pruneMissingWords,
  removeDraftMember, restoreDraftMember, type WordEdit,
} from '@/lib/managementEdits'
import { RELATION_LABELS, groupTitle } from '@/lib/groupNames'
import { createMemberSearch, membershipsOf, type ManagementView } from '@/lib/managementView'
import { RelationTag } from './RelationTag'
import { memberWords, type RelationTarget } from '@/lib/relations'
import { RELATION_KINDS, type GroupRef, type WordSnapshot } from '@/types'
import { Button } from '@/components/ui/button'
import WordFields from './WordFields'
import { notifyManagementChange, useDraftUndo, type ManagementUndo } from './managementFeedback'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import ConfirmManagement from '@/sections/ConfirmManagement'
import GroupMemberPicker, { SelectedMembers } from './GroupMemberPicker'
import MemberActions from './MemberActions'
import CollapsibleGloss from '@/sections/CollapsibleGloss'
import { cn } from '@/components/ui/classNames'
import './management-editor.css'

export interface EditorRequest {
  target: RelationTarget
  focusWordId?: string
}

interface ManagementEditorProps extends EditorRequest {
  relations: ManagementView['relations']
  onClose: () => void
  onCloseAutoFocus?: (event: Event) => void
  practice?: MemberPractice
}

/**
 * Single management workspace for one isolated word or one relation group.
 * Group metadata, membership, ordering and every word field are edited here;
 * there is no nested word dialog. Destructive membership actions confirm and
 * return an undo snackbar. Top-level Save commits everything in one transaction.
 */
export default function ManagementEditor({ target, relations, onClose, onCloseAutoFocus, focusWordId, practice }: ManagementEditorProps) {
  const guided = !!practice
  const { state, saveDraft, removeGroupMember, deleteManaged, librarySignal, protectDraft } = useLibrary()
  useLayoutEffect(protectDraft, [protectDraft])

  const [draft, setDraft] = useState(() => openManagementDraft(state, target))
  const draftUndo = useDraftUndo(state.words)
  const { initial } = draft
  const { sourceGroup, sourceMissing, single: singleWorkspace, dirty, incomplete, blankGloss } =
    inspectManagementDraft(state, draft)
  const anchorWord = target.kind === 'isolated' ? state.words[target.id] : undefined
  const [previousWords, setPreviousWords] = useState(state.words)
  const [picking, setPicking] = useState(() => !target.id)
  const [expandedId, setExpandedId] = useState<string | null>(focusWordId ?? (target.kind==='isolated'?target.id:null))
  const [discardOpen, setDiscardOpen] = useState(false)
  const [announce, setAnnounce] = useState('')
  const addSearch = useRef<HTMLInputElement>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)
  const glossField = useRef<HTMLTextAreaElement>(null)

  const selectedWords = useMemo(() => memberWords(state.words, draft.ids), [draft.ids, state.words])
  const sourceTitle = useMemo(() => sourceGroup && target.kind !== 'isolated'
    ? groupTitle(target.kind, sourceGroup, memberWords(state.words, sourceGroup.wordIds))
    : RELATION_LABELS[target.kind], [sourceGroup, state.words, target.kind])
  const groupLabel = target.kind === 'isolated'
    ? `「${anchorWord?.text ?? '该单词'}」`
    : sourceMissing
      ? '该关系组'
      : initial.groupId
        ? `「${sourceTitle}」`
        : `「${draft.name.trim() || RELATION_LABELS[draft.kind]}」`

  const headerTitle = singleWorkspace ? `管理「${state.words[draft.ids[0]]?.text??'单词'}」` : sourceMissing
    ? '关系已不存在'
    : initial.groupId
      ? sourceTitle
      : target.kind === 'isolated'
        ? `管理「${anchorWord?.text ?? '单词'}」`
        : `新建${RELATION_LABELS[draft.kind]}`

  const selecting = picking && !sourceMissing
  const searchMembers = useMemo(() => selecting
    ? createMemberSearch(state.words, selectedWords, draft.kind, state.settings.threshold)
    : null, [selecting, state.words, selectedWords, draft.kind, state.settings.threshold])

  // Live deletions and external edits: never leave a ghost row in the draft.
  if (state.words !== previousWords) {
    setPreviousWords(state.words)
    const next = pruneMissingWords(draft, state.words)
    if (next !== draft) setDraft(next)
  }

  useEffect(() => {
    if (!dirty || guided) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty, guided])

  function requestClose() {
    if (dirty && !guided) setDiscardOpen(true)
    else onClose()
  }

  function addMember(word: WordSnapshot) {
    if (draft.ids.includes(word.id)) return
    setDraft(current => current.ids.includes(word.id) ? current : { ...current, ids: [...current.ids, word.id] })
    setAnnounce(`已添加「${word.text}」，当前第 ${draft.ids.length + 1} 个`)
  }

  function updateWordEdit(word: WordSnapshot, apply: (current: WordEdit) => WordEdit) {
    setDraft(current => {
      const existing = current.edits[word.id] ?? editableWord(word)
      const next = apply(existing)
      if (next === existing) return current
      return { ...current, edits: { ...current.edits, [word.id]: next } }
    })
  }

  const order = useMemberOrder(draft.ids, ids => {
    setDraft(current => ({ ...current, ids }))
    const names = ids.map(id => state.words[id]?.text).filter(Boolean)
    setAnnounce(`顺序已更新：${names.join('、')}`)
  }, setAnnounce)

  function save() {
    if (sourceMissing) {
      toast.error('该关系已不存在，无法保存', { description: '请关闭工作区，回到管理页刷新后再试。' })
      return
    }
    if (incomplete) {
      toast.error('至少保留两个单词', { description: '关系组需要两个或更多成员；可以继续添加单词。' })
      setPicking(true)
      return
    }
    if (blankGloss) {
      const blankWord = state.words[blankGloss]
      inspectMember(blankGloss, 'gloss')
      const description = draft.ids.includes(blankGloss)
        ? `请补充「${blankWord.text}」的释义，或撤销这次修改。`
        : `请补充「${blankWord.text}」的释义。`
      toast.error('中文释义不能为空', { description })
      return
    }

    try {
      const { undo } = saveDraft(draft)
      notifyManagementChange(librarySignal, singleWorkspace ? '词条已保存' : '更改已保存', undo)
    } catch (error) {
      toast.error('更改未保存', { description: error instanceof Error ? error.message : '请检查数据后重试。' })
      return
    }
    onClose()
  }

  const restoreLocalMember = useCallback((wordId: string, index: number) => {
    setDraft(current => restoreDraftMember(current, wordId, index))
    requestAnimationFrame(() => {
      document.querySelector<HTMLButtonElement>(
        `[data-editor-row-id="${CSS.escape(wordId)}"] [data-slot="popover-trigger"][data-hint="移出或删除"]`,
      )?.focus({preventScroll:true})
    })
  }, [])

  const persistedIds = useMemo(() => new Set(sourceGroup?.wordIds), [sourceGroup])
  const removeMember = useCallback((word: WordSnapshot): ManagementUndo => {
    const index = draft.ids.indexOf(word.id)
    const restore = () => restoreLocalMember(word.id, index)
    if (target.kind === 'isolated' || !target.id || !persistedIds.has(word.id)) {
      setDraft(current => removeDraftMember(current, word.id, 'local'))
      setAnnounce(`已从本组暂存移除「${word.text}」，保存前尚未写入。`)
      return draftUndo(word.id, restore)
    }
    const source: GroupRef = {kind: target.kind, id: target.id}
    const { undo } = removeGroupMember(source, word.id)
    setDraft(current => removeDraftMember(current, word.id, 'detach'))
    setAnnounce(`已把「${word.text}」移出本组，可在提示中撤销。`)
    return () => { if (undo() === 'restored') restore() }
  }, [draft.ids, target, persistedIds, draftUndo, removeGroupMember, restoreLocalMember])

  const deleteWord = useCallback((word: WordSnapshot): (() => void) | void => {
    const index = draft.ids.indexOf(word.id)
    const closing = (target.kind === 'isolated' && target.id === word.id) || draft.ids.length <= 1
    const undo = deleteManaged('word', word.id)
    if (closing) {
      onClose()
      return undo
    }
    setDraft(current => removeDraftMember(current, word.id, 'delete'))
    setAnnounce(`已删除「${word.text}」，可在提示中撤销。`)
    return () => { if (undo() === 'restored') restoreLocalMember(word.id, index) }
  }, [draft.ids, target, deleteManaged, onClose, restoreLocalMember])

  const rateMember = useCallback((id: string, level: number) => {
    setDraft(current => ({ ...current, mastery: { ...current.mastery, [id]: clampMasteryLevel(level) } }))
  }, [])

  function dissolve(): (() => void) | void {
    const kind = target.kind
    if (kind === 'isolated' || !target.id) return
    const undo = deleteManaged(kind, target.id)
    onClose()
    return undo
  }

  function inspectMember(id?: string, focus: 'row' | 'gloss' = 'row') {
    setPicking(false)
    setExpandedId(id ?? null)
    requestAnimationFrame(() => {
      if (focus === 'gloss' && glossField.current) {
        glossField.current.focus()
        glossField.current.closest('label')?.scrollIntoView({ block: 'nearest' })
        return
      }
      const row = id && document.querySelector<HTMLElement>(`[data-editor-row-id="${CSS.escape(id)}"]`)
      if (row) row.querySelector<HTMLButtonElement>('.management-grip')?.focus()
      else titleRef.current?.focus({ preventScroll: true })
    })
  }

  function showPicker() {
    setPicking(true)
    requestAnimationFrame(() => addSearch.current?.focus({ preventScroll: true }))
  }

  function chip(word: WordSnapshot) {
    const anchor = target.kind === 'isolated' && target.id === word.id
    const persisted = persistedIds.has(word.id)
    const remove = () => {
      const undo = removeMember(word)
      addSearch.current?.focus({ preventScroll: true })
      return undo
    }
    const close = <button type="button" className="chip-remove" aria-label={`移出「${word.text}」`}
      onClick={persisted ? undefined : remove}><X /></button>
    return <span className="member-chip" key={word.id}>
      <button type="button" className="font-word truncate" data-hint-overflow="" data-hint={word.text} aria-label={`编辑「${word.text}」`}
        onClick={() => inspectMember(word.id)}
        onKeyDown={event => order.onKeyDown(event, word.id)}>{word.text}</button>
      {!anchor && !(persisted && draft.ids.length === 1) && (persisted
        ? <ConfirmManagement title={`从${groupLabel}移出「${word.text}」？`} description="保留单词与学习记录。"
            successMessage={`已从${groupLabel}移出「${word.text}」`} confirmText="移出本组" onConfirm={remove}>{close}</ConfirmManagement>
        : close)}
    </span>
  }

  const lesson = practice?.id
  const report = practice?.report
  const level = practice?.masteryId ? draft.mastery[practice.masteryId] : undefined
  useEffect(() => {
    if (!report || !lesson) return
    const feedback = memberFeedback(lesson, draft.ids, !!announce, level)
    if (feedback) report(...feedback)
  }, [draft.ids, lesson, level, report, announce])

  function fields(word: WordSnapshot, detached = false) {
    return <WordFields word={word} edit={draft.edits[word.id] ?? editableWord(word)}
      glossField={glossField} detached={detached} draftUndo={draftUndo} update={apply => updateWordEdit(word, apply)} />
  }

  function renderMembers() {
    const detached = expandedId && draft.edits[expandedId] && !draft.ids.includes(expandedId)
      ? state.words[expandedId] : undefined
    const ordinalWidth = { width: `${String(selectedWords.length).length}ch` }
    return (
      <ul className="space-y-3" aria-label="已选单词，可拖动或使用方向键排序">
        {selectedWords.map((word, index) => {
          const expanded = expandedId === word.id
          const edit = draft.edits[word.id]
          const memberships = membershipsOf(relations[word.id]).filter(kind => kind !== draft.kind)
          const canRemove = draft.ids.length > 1 && !(target.kind === 'isolated' && target.id === word.id)
          return (
            <li
              key={word.id}
              {...order.rowProps(word.id)}
              className="management-editor-row min-w-0"
              aria-posinset={index + 1}
              aria-setsize={selectedWords.length}
            >
              <div className="flex min-w-0 items-start gap-2 py-3 sm:gap-3">
                <button
                  type="button"
                  className="management-grip mt-1 inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                  disabled={practice?.id === 'mastery'}
                  draggable={practice?.id !== 'mastery'}
                  {...order.handleProps(word)}
                  aria-label={`拖动「${word.text}」排序，或按上下方向键调整`}
                  data-hint="拖动排序；方向键也可排序"
                >
                  <Menu className="size-4" />
                </button>

                <span className="mt-1 min-w-5 shrink-0 text-center text-sm tabular-nums text-muted-foreground"
                  style={ordinalWidth} aria-hidden="true">{index + 1}</span>

                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="min-w-0 break-words font-word text-lg leading-7">{word.text}</span>
                    {word.phonetic && <span className="min-w-0 break-words text-xs text-muted-foreground">{word.phonetic}</span>}
                    {memberships.map(kind => <RelationTag key={kind} kind={kind} also/>)}
                  </div>
                  <CollapsibleGloss text={edit?.gloss ?? word.gloss} className="mt-1" />
                  <div hidden={guided} className="member-tools mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 rounded-sm text-xs text-primary underline-offset-2 hover:underline"
                      aria-expanded={expanded}
                      aria-controls={`word-fields-${word.id}`}
                      onClick={() => setExpandedId(current => current === word.id ? null : word.id)}
                    >
                      {expanded ? '收起词条编辑' : '编辑词条'}
                      <ChevronDown className={cn('size-3.5 transition-transform duration-150', expanded && 'rotate-180')} />
                    </button>
                    <span className="text-sm text-muted-foreground">{draft.edits[word.id] && '未保存'}</span>
                  </div>
                </div>

                <MemberActions
                  word={word}
                  groupLabel={groupLabel}
                  canRemove={canRemove}
                  onRemove={removeMember}
                  onDelete={deleteWord}
                  level={draft.mastery[word.id] ?? state.stats[word.id]?.level ?? 0}
                  onRate={practice && word.id !== practice.masteryId ? undefined : rateMember}
                  previewLevel={word.id === practice?.masteryId ? practice.previewLevel : undefined}
                  guided={guided}
                />
              </div>

              {expanded && fields(word)}
            </li>
          )
        })}
        {detached && <li role="presentation">{fields(detached, true)}</li>}
      </ul>
    )
  }

  if (guided) return <section className="guide-members" aria-label="形近组成员">
    {renderMembers()}
    <p className="sr-only" role="status">{announce}</p>
  </section>

  const memberCount = selectedWords.length
  const memberTitle = <h3>成员 · {memberCount}{memberCount < 2 && !singleWorkspace ? ' / 2' : ''}</h3>

  return (
    <>
      <Dialog open onOpenChange={open => { if (!open) requestClose() }}>
        <DialogContent onCloseAutoFocus={onCloseAutoFocus} onOpenAutoFocus={event => {
          // Opening must not put a caret in the name field; new groups start at the member search.
          event.preventDefault()
          if (!target.id && addSearch.current) addSearch.current.focus()
          else titleRef.current?.focus({ preventScroll: true })
        }} data-picking={selecting || undefined}
          className="management-editor-dialog flex w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle ref={titleRef} tabIndex={-1} className="truncate outline-none">{headerTitle}</DialogTitle>
            <DialogDescription className="sr-only">编辑词条、熟练度和分组</DialogDescription>
          </DialogHeader>

          {sourceMissing && <div role="alert" className="flex items-center gap-3 text-sm">
            <ShieldAlert />关系或单词已不存在
          </div>}

          {!singleWorkspace && <section className="group-meta" aria-label="关系组信息">
            <RadioGroup
              className="group-kinds"
              label="关系类型"
              options={RELATION_KINDS}
              labels={RELATION_LABELS}
              value={draft.kind}
              disabled={sourceMissing}
              onSelect={kind => {
                setDraft(current => ({ ...current, kind }))
                setAnnounce(`类型将保存为${RELATION_LABELS[kind]}`)
              }}
            />
            <div className="group-fields">
              <input aria-label="组名" placeholder="组名" value={draft.name} disabled={sourceMissing}
                onChange={event => setDraft(current => ({ ...current, name: event.target.value }))} />
              {initial.notes.includes('\n') ? (
                <textarea rows={1} aria-label="笔记" placeholder="笔记" value={draft.notes} disabled={sourceMissing}
                  onChange={event => setDraft(current => ({ ...current, notes: event.target.value }))} />
              ) : (
                <input aria-label="笔记" placeholder="笔记" value={draft.notes} disabled={sourceMissing}
                  onChange={event => setDraft(current => ({ ...current, notes: event.target.value }))} />
              )}
            </div>
          </section>}

          <section className={selecting ? 'group-picker' : 'management-editor-section'}
            aria-label={selecting ? '搜索选词' : '成员与排序'}>
            <div className="member-heading">
              {memberTitle}
              {selecting ? (
                (target.id || memberCount > 0) && <button type="button" className="inspect-members"
                  aria-label="管理成员" data-hint="管理成员" onClick={() => inspectMember()}><Pencil /></button>
              ) : (
                <Button type="button" size="sm" variant="ghost" onClick={showPicker} disabled={sourceMissing}>
                  <Plus />{target.id ? '添加成员' : '返回选词'}
                </Button>
              )}
            </div>
            {selecting && memberCount > 0 && <SelectedMembers words={selectedWords} render={chip} onExpand={() => inspectMember()} />}
            <GroupMemberPicker input={addSearch} search={searchMembers} relations={relations} onAdd={addMember} />
            {!selecting && renderMembers()}
          </section>
          <p className="sr-only" role="status" aria-live="polite">{announce}</p>

          <DialogFooter>
            <div className="mr-auto min-w-0 empty:hidden">
              {target.kind !== 'isolated' && target.id && sourceGroup && sourceGroup.wordIds.length>1 ? (
                <ConfirmManagement
                  title={`解散${groupLabel}？`}
                  description="只解除分组；单词、词条笔记和学习记录保留，分组笔记随本组移除。可在提示中撤销。"
                  successMessage={`已解散${groupLabel}`}
                  confirmText="解散关系组"
                  disabled={sourceMissing}
                  onConfirm={dissolve}
                >
                  <Button type="button" size="sm" variant="ghost" className="text-destructive hover:text-destructive">
                    <Trash2 />解散关系组
                  </Button>
                </ConfirmManagement>
              ) : (
                null
              )}
            </div>
            <div className="group-actions">
              <Button data-guide="editor-cancel" type="button" variant="ghost" onClick={requestClose}>取消</Button>
              <Button type="button" className="group-save" onClick={save} disabled={sourceMissing || incomplete}>
                {singleWorkspace?'保存词条':target.kind==='isolated'?'保存并成组':initial.groupId?'保存修改':'创建关系组'}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={discardOpen} onOpenChange={setDiscardOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>放弃未保存的更改？</AlertDialogTitle>
            <AlertDialogDescription>
              组名、笔记、成员顺序、词条修改和熟练度都还没有保存。放弃后无法恢复。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>继续编辑</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={onClose}>
              放弃更改
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
