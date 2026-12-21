import { RadioGroup } from '@/components/ui/RadioGroup'
import { useMemberDraft } from '@/hooks/useMemberDraft'
import MemberList from './MemberList'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Plus,
  Pencil,
  X,
  ShieldAlert,
  Trash2,
} from '@/components/ui/icons'
import { toast } from 'sonner'
import { useLibrary } from '@/store/libraryContext'
import {
  DraftConflict, resolveDraftConflict, editableWord, editDraftWord, inspectManagementDraft,
  removeDraftMember, restoreDraftMember, type EditorDraft,
} from '@/lib/managementEdits'
import { RELATION_LABELS, groupTitle } from '@/lib/groupNames'
import { createMemberSearch, type ManagementView } from '@/lib/managementView'
import { memberWords, type RelationTarget } from '@/lib/relations'
import { RELATION_KINDS, type GroupRef, type LibrarySnapshot, type WordSnapshot } from '@/types'
import { Button } from '@/components/ui/button'
import EditorText from './EditorText'
import WordFields from './WordFields'
import { memberRemoval, useManagementConfirmation, useDraftUndo, type ManagementUndo } from './managementFeedback'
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
import './management-editor.css'

export interface EditorRequest {
  target: RelationTarget
  focusWordId?: string
}

interface ManagementEditorProps extends EditorRequest {
  relations: ManagementView['relations']
  onClose: () => void
  onCloseAutoFocus?: (event: Event) => void
}

function useEditorLabels(
  words: LibrarySnapshot['words'],
  { target, initial, ids, name, kind }: EditorDraft,
  { sourceGroup, sourceMissing, single }: ReturnType<typeof inspectManagementDraft>,
) {
  const sourceTitle = useMemo(() => sourceGroup && target.kind !== 'isolated'
    ? groupTitle(target.kind, sourceGroup, memberWords(words, sourceGroup.wordIds))
    : RELATION_LABELS[target.kind], [sourceGroup, words, target.kind])

  // Confirmation refers to the saved group even if its name or kind is being edited.
  let groupLabel: string
  if (target.kind === 'isolated') groupLabel = `「${words[target.id]?.text ?? '该单词'}」`
  else if (sourceMissing) groupLabel = '该关系组'
  else if (initial.groupId) groupLabel = `「${sourceTitle}」`
  else groupLabel = `「${name.trim() || RELATION_LABELS[kind]}」`

  const wordTitle = (id: string) => `管理「${words[id]?.text ?? '单词'}」`
  if (single) {
    return { groupLabel, headerTitle: wordTitle(ids[0]), saveLabel: '保存词条', saveNotice: '词条已保存' }
  }

  let headerTitle = sourceTitle
  let saveLabel = '保存修改'
  if (target.kind === 'isolated') {
    headerTitle = wordTitle(target.id)
    saveLabel = '保存并成组'
  } else if (!initial.groupId) {
    headerTitle = `新建${RELATION_LABELS[kind]}`
    saveLabel = '创建关系组'
  }
  if (sourceMissing) headerTitle = '关系已不存在'
  return { groupLabel, headerTitle, saveLabel, saveNotice: '更改已保存' }
}

function memberRow(section: HTMLElement | null, id: string) {
  return section?.querySelector<HTMLElement>(`[data-editor-row-id="${CSS.escape(id)}"]`)
}

/**
 * Single management workspace for one isolated word or one relation group.
 * Group metadata, membership, ordering and every word field are edited here;
 * there is no nested word dialog. Destructive membership actions confirm and
 * return an undo snackbar. Top-level Save commits everything in one transaction.
 */
export default function ManagementEditor({ target, relations, onClose, onCloseAutoFocus, focusWordId }: ManagementEditorProps) {
  const { state, saveDraft, removeGroupMember, deleteManaged, protectDraft } = useLibrary()
  useLayoutEffect(protectDraft, [protectDraft])

  const members = useMemberDraft(state, target)
  const { draft, setDraft, selectedWords, order, rateMember, announce, setAnnounce } = members
  const draftUndo = useDraftUndo(state.words)
  const [conflict, setConflict] = useState<DraftConflict | null>(null)
  const confirmSave = useManagementConfirmation(!conflict, onClose, error => {
    if (error instanceof DraftConflict) {
      setConflict(error)
      return
    }
    toast.error('更改未保存', { description: error instanceof Error ? error.message : '请检查数据后重试。' })
  })
  const status = inspectManagementDraft(state, draft)
  const {
    sourceGroup, sourceMissing, anchorId, requiredId, single: singleWorkspace, dirty, incomplete, blankGloss,
  } = status
  const { headerTitle, groupLabel, saveLabel, saveNotice } = useEditorLabels(state.words, draft, status)
  const [picking, setPicking] = useState(() => !target.id)
  const [expandedId, setExpandedId] = useState<string | null>(focusWordId ?? anchorId ?? null)
  const [discardOpen, setDiscardOpen] = useState(false)
  const addSearch = useRef<HTMLInputElement>(null)
  const memberSection = useRef<HTMLElement>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)
  const glossField = useRef<HTMLTextAreaElement>(null)

  const selecting = picking && !sourceMissing
  useLayoutEffect(() => {
    if (selecting) addSearch.current?.focus({ preventScroll: true })
  }, [selecting])
  const searchMembers = useMemo(() => selecting
    ? createMemberSearch(state.words, selectedWords, draft.kind, state.settings.threshold)
    : null, [selecting, state.words, selectedWords, draft.kind, state.settings.threshold])

  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  function requestClose() {
    if (dirty) setDiscardOpen(true)
    else onClose()
  }

  function addMember(word: WordSnapshot) {
    if (draft.ids.includes(word.id)) return
    setDraft(current => current.ids.includes(word.id) ? current : { ...current, ids: [...current.ids, word.id] })
    setAnnounce(`已添加「${word.text}」，当前第 ${draft.ids.length + 1} 个`)
  }

  function save() {
    if (blankGloss) {
      const blankWord = state.words[blankGloss]
      inspectMember(blankGloss, 'gloss')
      const description = draft.ids.includes(blankGloss)
        ? `请补充「${blankWord.text}」的释义，或撤销这次修改。`
        : `请补充「${blankWord.text}」的释义。`
      toast.error('中文释义不能为空', { description })
      return
    }

    confirmSave(saveNotice, () => saveDraft(draft).undo)
  }

  const restoreLocalMember = useCallback((wordId: string, index: number) => {
    // A persisted undo can outlive its editor. Never target a reopened draft with the same word ID.
    if (!memberSection.current) return
    setDraft(current => restoreDraftMember(current, wordId, index))
    requestAnimationFrame(() => {
      memberRow(memberSection.current, wordId)?.querySelector<HTMLButtonElement>('[data-member-actions]')
        ?.focus({ preventScroll: true })
    })
  }, [setDraft])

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
  }, [draft.ids, target, persistedIds, draftUndo, removeGroupMember, restoreLocalMember, setDraft, setAnnounce])

  const deleteWord = useCallback((word: WordSnapshot): (() => void) | void => {
    const index = draft.ids.indexOf(word.id)
    const undo = deleteManaged('word', word.id)
    if (word.id === requiredId) {
      onClose()
      return undo
    }
    setDraft(current => removeDraftMember(current, word.id, 'delete'))
    setAnnounce(`已删除「${word.text}」，可在提示中撤销。`)
    return () => { if (undo() === 'restored') restoreLocalMember(word.id, index) }
  }, [draft.ids, requiredId, deleteManaged, onClose, restoreLocalMember, setDraft, setAnnounce])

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
      const row = id && memberRow(memberSection.current, id)
      if (row) row.querySelector<HTMLButtonElement>('.management-grip')?.focus()
      else titleRef.current?.focus({ preventScroll: true })
    })
  }

  function chip(word: WordSnapshot) {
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
      {word.id !== (persisted ? requiredId : anchorId) && (persisted
        ? <ConfirmManagement {...memberRemoval(groupLabel, word.text)} description="保留单词与学习记录。"
            onConfirm={remove}>{close}</ConfirmManagement>
        : close)}
    </span>
  }

  function fields(word: WordSnapshot, detached = false) {
    return <WordFields
      word={word}
      edit={editableWord(word, draft.edits[word.id])}
      glossField={glossField}
      detached={detached}
      draftUndo={draftUndo}
      update={change => setDraft(current => editDraftWord(current, word, change))}
    />
  }

  const memberCount = selectedWords.length
  const memberTitle = <h3>成员 · {memberCount}{incomplete ? ' / 2' : ''}</h3>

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
              <EditorText layout="group" label="组名" placeholder="留空自动命名" value={draft.name} disabled={sourceMissing}
                onChange={name => setDraft(current => ({ ...current, name }))} />
              <EditorText layout="group" label="笔记" placeholder="笔记" value={draft.notes} disabled={sourceMissing}
                onChange={notes => setDraft(current => ({ ...current, notes }))} />
            </div>
          </section>}

          <section ref={memberSection} className={selecting ? 'group-picker' : 'management-editor-section'}
            aria-label={selecting ? '搜索选词' : '成员与排序'}>
            <div className="member-heading">
              {memberTitle}
              {selecting ? (
                (target.id || memberCount > 0) && <button type="button" className="inspect-members"
                  aria-label="管理成员" data-hint="管理成员" onClick={() => inspectMember()}><Pencil /></button>
              ) : (
                <Button type="button" size="sm" variant="ghost" onClick={() => setPicking(true)} disabled={sourceMissing}>
                  <Plus />{target.id ? '添加成员' : '返回选词'}
                </Button>
              )}
            </div>
            {selecting && memberCount > 0 && <SelectedMembers words={selectedWords} render={chip} onExpand={() => inspectMember()} />}
            <GroupMemberPicker input={addSearch} search={searchMembers} relations={relations} onAdd={addMember} />
            {!selecting && (
              <MemberList
                members={members}
                relations={relations}
                editor={{ expandedId, fields, toggle(id) {
                  setExpandedId(current => current === id ? null : id)
                } }}
                actions={(word, level) => (
                  <MemberActions
                    word={word}
                    groupLabel={groupLabel}
                    canRemove={word.id !== requiredId}
                    onRemove={removeMember}
                    onDelete={deleteWord}
                    level={level}
                    onRate={rateMember}
                  />
                )}
              />
            )}
          </section>
          <p className="sr-only" role="status" aria-live="polite">{announce}</p>

          <DialogFooter>
            <div className="mr-auto min-w-0 empty:hidden">
              {sourceGroup && sourceGroup.wordIds.length > 1 && (
                <ConfirmManagement
                  title={`解散${groupLabel}？`}
                  description="只解除分组；单词、词条笔记和学习记录保留，分组笔记随本组移除。可在提示中撤销。"
                  successMessage={`已解散${groupLabel}`}
                  confirmText="解散关系组"
                  onConfirm={dissolve}
                >
                  <Button type="button" size="sm" variant="ghost" className="text-destructive hover:text-destructive">
                    <Trash2 />解散关系组
                  </Button>
                </ConfirmManagement>
              )}
            </div>
            <div className="group-actions">
              <Button data-guide="editor-cancel" type="button" variant="ghost" onClick={requestClose}>取消</Button>
              <Button type="button" className="group-save" onClick={save} disabled={sourceMissing || incomplete}>
                {saveLabel}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ListConflictDialog error={conflict} words={state.words}
        onClose={() => setConflict(null)}
        onChoose={(change, choice) => {
          setDraft(current => resolveDraftConflict(current, change, choice))
          setAnnounce('已更新草稿，请检查后保存。')
        }} />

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

function ListConflictDialog({ error, words, onChoose, onClose }: {
  error: DraftConflict | null
  words: LibrarySnapshot['words']
  onChoose: (change: DraftConflict['change'], choice: 'mine' | 'saved') => void
  onClose: () => void
}) {
  if (!error) return null
  const { change } = error
  const subject = change.kind === 'meanings' ? '「' + (words[change.id]?.text ?? '该词') + '」的' : ''
  const describe = (side: 'saved' | 'proposed') => change.kind === 'members'
    ? change[side].map(id => words[id]?.text ?? '已删除').join(' → ')
    : change[side].map((row, index) => (index + 1) + '. ' + [row.pos, row.en, row.zh].filter(Boolean).join(' ')).join('\n')
  return (
    <AlertDialog open onOpenChange={open => { if (!open) onClose() }}>
      <AlertDialogContent className="sm:max-w-[540px]">
        <AlertDialogHeader>
          <AlertDialogTitle className="break-words">{subject}{error.message}</AlertDialogTitle>
          <AlertDialogDescription>请选择一个版本，检查草稿后再保存。其他修改会保留。</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="grid min-w-0 gap-3">
          {(['proposed', 'saved'] as const).map(side => (
            <section key={side} className="min-w-0 rounded-xl bg-muted p-3 text-sm">
              <h3 className="mb-1 text-xs text-muted-foreground">{side === 'saved' ? '词库当前内容' : '我的草稿'}</h3>
              <p tabIndex={0} className="max-h-[18vh] select-text overflow-y-auto whitespace-pre-wrap break-words leading-6">
                {describe(side) || '已清空'}
              </p>
            </section>
          ))}
        </div>
        <AlertDialogFooter className="max-sm:grid max-sm:grid-cols-2">
          <AlertDialogCancel className="max-sm:order-last max-sm:col-span-2">返回编辑</AlertDialogCancel>
          <AlertDialogAction className="border bg-background text-foreground hover:bg-muted max-sm:px-2" onClick={() => onChoose(change, 'saved')}>
            使用词库版本
          </AlertDialogAction>
          <AlertDialogAction className="max-sm:px-2" onClick={() => onChoose(change, 'mine')}>保留我的修改</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
