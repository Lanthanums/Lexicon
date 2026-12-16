import { clampMasteryLevel } from '@/lib/memorySchedule'
import { useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent, type PointerEvent as ReactPointerEvent } from 'react'
import {
  ChevronDown,
  CircleMinus,
  Menu,
  Plus,
  Pencil,
  X,
  ShieldAlert,
  Trash2,
} from '@/components/ui/icons'
import { toast } from 'sonner'
import type { GuidePractice } from '@/sections/tutorial'
import { useLibrary } from '@/store/libraryContext'
import { removeGroupMember } from '@/lib/grouping'
import { editableWord, saveManagementEdits, type WordEdit } from '@/lib/managementEdits'
import { wordSimilarity } from '@/lib/similarity'
import { RELATION_LABELS, groupTitle, userNotes } from '@/lib/groupNames'
import type { WordRelations } from '@/lib/managementView'
import { RelationTag } from './RelationTag'
import { readRelation, type RelationTarget } from '@/lib/relations'
import { RELATION_KINDS, type GroupKind, type GroupRef, type LibraryState, type Word, type WordMeaning } from '@/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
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
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import ConfirmManagement from '@/sections/ConfirmManagement'
import GroupMemberPicker, { SelectedMembers } from './GroupMemberPicker'
import MasteryControl from '@/sections/MasteryControl'
import CollapsibleGloss from '@/sections/CollapsibleGloss'
import { cn } from '@/components/ui/classNames'
import './management-editor.css'

export type ManagementEditorTarget = RelationTarget

export interface ManagementEditorProps {
  target: ManagementEditorTarget
  relations: Readonly<Record<string, WordRelations>>
  onClose: () => void
  onCloseAutoFocus?: (event: Event) => void
  focusWordId?: string
  practice?: GuidePractice
}

type WordField = keyof WordEdit
type GroupRecord = { id: string; name?: string; notes?: string; wordIds: string[]; nameSource?: 'auto' | 'manual' }

const KIND_PREFIX = /^(?:形近组|近义组|近义词群|自定义组)\s*[·•:：-]?\s*/

/** Only a name the person typed belongs in the field; derived titles stay a placeholder. */
function editableName(group: GroupRecord | undefined): string {
  const name = group?.name?.trim() ?? ''
  if (!name || group?.nameSource === 'auto' || /[·•]\s*近义词(?:群|组)?\s*$/.test(name)) return ''
  return name.replace(KIND_PREFIX, '')
}

interface EditorDraft {
  name: string
  notes: string
  kind: GroupKind
  ids: string[]
  edits: Record<string, WordEdit>
  mastery: Record<string, number>
}

const CANDIDATE_LIMIT = 80

function safeGroupTitle(state: LibraryState, ref: GroupRef): string {
  try {
    return groupTitle(state, ref)
  } catch {
    if (ref.kind === 'isolated') return state.words[ref.id]?.text ?? '独立单词'
    const group = readRelation(state, ref)
    return group?.name?.trim() || `${RELATION_LABELS[ref.kind]} · ${group?.wordIds.map(id => state.words[id]?.text).filter(Boolean).join(' / ') || '未命名'}`
  }
}

function membershipsOf(relation?: WordRelations): GroupKind[] {
  if (!relation) return []
  const kinds: GroupKind[] = []
  if (relation.shapeId) kinds.push('shape')
  if (relation.synonymIds.length) kinds.push('synonym')
  if (relation.customId) kinds.push('custom')
  return kinds
}

function WordRowMenu({
  word,
  groupLabel,
  canRemove,
  onRemove,
  onDelete,
}: {
  word: Word
  groupLabel: string
  canRemove: boolean
  onRemove: (word: Word) => (() => void) | void
  onDelete: (word: Word) => (() => void) | void
}) {
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState<'remove' | 'delete' | null>(null)
  const [busy, setBusy] = useState(false)
  const removeTitle = `从${groupLabel}移出「${word.text}」？`
  const deleteTitle = `删除「${word.text}」？`
  const title = pending === 'delete' ? deleteTitle : removeTitle
  const description = pending === 'delete'
    ? '单词、笔记、学习记录和它在所有关系组中的成员身份都会被删除。可在提示中撤销。'
    : '只解除这一个词与本组的关系；单词、笔记和学习记录都会保留。可在提示中撤销。'

  function finish() {
    if (!pending || busy) return
    setBusy(true)
    try {
      const undo = pending === 'remove' ? onRemove(word) : onDelete(word)
      setOpen(false)
      setPending(null)
      toast.success(pending === 'remove' ? `已从${groupLabel}移出「${word.text}」` : `已删除「${word.text}」`, {
        duration: 10000,
        action: undo
          ? {
              label: '撤销',
              onClick: () => {
                try { undo() } catch (error) {
                  toast.error(error instanceof Error ? error.message : '无法撤销，当前数据已保留')
                }
              },
            }
          : undefined,
      })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '操作未完成')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Popover open={open} onOpenChange={next => { if (!busy) { setOpen(next); if (!next) setPending(null) } }}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          className="shrink-0 text-muted-foreground hover:text-foreground"
          aria-label={`管理「${word.text}」的成员操作`}
          data-hint="移出或删除"
        >
          <CircleMinus />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="member-menu w-72">
        {pending ? (
          <div className="p-3">
            <p className="break-words text-sm font-medium">{title}</p>
            <p className="mt-2 text-sm leading-5 text-muted-foreground">{description}</p>
            <div className="mt-5 flex justify-end gap-3">
              <Button type="button" size="sm" variant="ghost" onClick={() => setPending(null)} disabled={busy}>取消</Button>
              <Button type="button" size="sm" variant="destructive" onClick={finish} disabled={busy}>
                {pending === 'remove' ? '移出本组' : '删除单词'}
              </Button>
            </div>
          </div>
        ) : (
          <>
            <p className="sr-only">「{word.text}」的成员操作</p>
            <Button
              type="button"
              variant="ghost"
              className="h-auto w-full justify-start whitespace-normal rounded-md px-2 py-2 text-left"
              disabled={!canRemove}
              onClick={() => setPending('remove')}
            >
              <CircleMinus />
              <span className="min-w-0">
                <span className="block text-sm font-medium">移出本组</span>
                <span className="block text-sm font-normal text-muted-foreground">保留单词与学习记录</span>
              </span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="mt-1 h-auto w-full justify-start whitespace-normal rounded-md px-2 py-2 text-left text-destructive hover:text-destructive"
              onClick={() => setPending('delete')}
            >
              <Trash2 />
              <span className="min-w-0">
                <span className="block text-sm font-medium">删除单词</span>
                <span className="block text-sm font-normal text-muted-foreground">同时删除学习记录与全部关系</span>
              </span>
            </Button>
          </>
        )}
      </PopoverContent>
    </Popover>
  )
}

/**
 * Single management workspace for one isolated word or one relation group.
 * Group metadata, membership, ordering and every word field are edited here;
 * there is no nested word dialog. Destructive membership actions confirm and
 * return an undo snackbar. Top-level Save commits everything in one transaction.
 */
export default function ManagementEditor({ target, relations, onClose, onCloseAutoFocus, focusWordId, practice }: ManagementEditorProps) {
  const guided = !!practice
  const { state, managementTransaction, deleteManaged } = useLibrary()

  const [initialGroup] = useState(() => readRelation(state,target))
  const anchorWord = target.kind === 'isolated' && target.id ? state.words[target.id] : undefined
  const [initial] = useState<EditorDraft>(() => ({
    name: editableName(initialGroup),
    notes: userNotes(initialGroup?.notes ?? ''),
    kind: target.kind === 'isolated' ? 'custom' : target.kind,
    ids: (initialGroup?.wordIds ?? (target.kind === 'isolated' && target.id ? [target.id] : [])).filter(id => !!state.words[id]),
    edits: {},
    mastery: {},
  }))

  const [baseline,setBaseline] = useState(initial)
  const [draft, setDraft] = useState<EditorDraft>(initial)
  const [previousWords, setPreviousWords] = useState(state.words)
  const [query, setQuery] = useState('')
  const [picking, setPicking] = useState(() => !target.id)
  const [expandedId, setExpandedId] = useState<string | null>(focusWordId ?? (target.kind==='isolated'?target.id:null))
  const [discardOpen, setDiscardOpen] = useState(false)
  const [announce, setAnnounce] = useState('')
  const [armedId, setArmedId] = useState<string | null>(null)
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [overId, setOverId] = useState<string | null>(null)

  const pressTimer = useRef<number | null>(null)
  const addSearch = useRef<HTMLInputElement>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)
  const pressPointerType = useRef<string>('mouse')
  const armedRef = useRef<string | null>(null)
  const draggingRef = useRef(false)
  const dragSourceRef = useRef<string | null>(null)
  const touchDragRef = useRef<{ source: string; over: string | null; after: boolean } | null>(null)
  const [ownMembershipChange, setOwnMembershipChange] = useState(false)

  const sourceGroup = readRelation(state, target)
  const anchorMissing = target.kind === 'isolated' && !!target.id && !state.words[target.id]
  const sourceMissing = anchorMissing || (!!initialGroup && target.kind !== 'isolated' && !sourceGroup && !ownMembershipChange)

  const selectedWords = useMemo(() => draft.ids.map(id => state.words[id]).filter((word): word is Word => !!word),
    [draft.ids, state.words])
  const selectedSet = useMemo(()=>new Set(draft.ids),[draft.ids])
  const groupLabel = target.kind === 'isolated'
    ? `「${anchorWord?.text ?? '该单词'}」`
    : sourceMissing
      ? '该关系组'
      : initialGroup
        ? `「${safeGroupTitle(state, { kind: target.kind as GroupKind, id: target.id as string })}」`
        : `「${draft.name.trim() || RELATION_LABELS[draft.kind]}」`

  const singleWorkspace=draft.ids.length===1 && (target.kind==='isolated'||ownMembershipChange)
  const headerTitle = singleWorkspace ? `管理「${state.words[draft.ids[0]]?.text??'单词'}」` : sourceMissing
    ? '关系已不存在'
    : initialGroup
      ? safeGroupTitle(state, { kind: target.kind as GroupKind, id: target.id as string })
      : target.kind === 'isolated'
        ? `管理「${anchorWord?.text ?? '单词'}」`
        : `新建${RELATION_LABELS[draft.kind]}`

  const dirty = draft.name.trim() !== baseline.name.trim() ||
    draft.notes !== baseline.notes ||
    draft.kind !== baseline.kind ||
    draft.ids.join('\u0000') !== baseline.ids.join('\u0000') ||
    Object.keys(draft.edits).length > 0 ||
    Object.keys(draft.mastery).length > 0

  const candidates = useMemo(() => {
    if (!picking) return []
    const needle = query.trim().toLocaleLowerCase()
    const matching = Object.values(state.words)
      .filter(word => !selectedSet.has(word.id))
      .filter(word => !needle || `${word.text} ${word.gloss} ${word.phonetic ?? ''}`.toLocaleLowerCase().includes(needle))
    // For a shape group, spelling neighbours of the current members come first.
    const scores = new Map<string, number>()
    if (draft.kind === 'shape' && draft.ids.length) {
      const threshold = state.settings.threshold
      for (const word of matching) {
        const score = Math.max(...selectedWords.map(member => wordSimilarity(word.text, member.text, word.phonetic, member.phonetic).score))
        if (score >= threshold - .1) scores.set(word.id, score)
      }
    }
    const sorted = matching.sort((a, b) => (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0) ||
      a.text.localeCompare(b.text, undefined, { sensitivity: 'base' }))
    return sorted.slice(0, CANDIDATE_LIMIT)
  }, [picking, state.words, state.settings.threshold, query, selectedSet, draft.kind, draft.ids, selectedWords])

  // Live deletions and external edits: never leave a ghost row in the draft.
  if (state.words !== previousWords) {
    setPreviousWords(state.words)
    const ids = draft.ids.filter(id => !!state.words[id])
    if (ids.length !== draft.ids.length) {
      const edits = { ...draft.edits }
      const mastery = { ...draft.mastery }
      for (const id of draft.ids) {
        if (state.words[id]) continue
        delete edits[id]
        delete mastery[id]
      }
      setDraft({ ...draft, ids, edits, mastery })
    }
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

  useEffect(() => () => {
    if (pressTimer.current !== null) window.clearTimeout(pressTimer.current)
  }, [])

  function requestClose() {
    if (dirty && !guided) setDiscardOpen(true)
    else onClose()
  }

  function addMember(word: Word) {
    if (selectedSet.has(word.id)) return
    setDraft(current => current.ids.includes(word.id) ? current : { ...current, ids: [...current.ids, word.id] })
    setAnnounce(`已添加「${word.text}」，当前第 ${draft.ids.length + 1} 个`)
  }

  function updateWordEdit<K extends WordField>(word: Word, field: K, value: WordEdit[K]) {
    setDraft(current => {
      const existing = current.edits[word.id] ?? editableWord(word)
      return { ...current, edits: { ...current.edits, [word.id]: { ...existing, [field]: value } } }
    })
  }

  function editValue<K extends WordField>(word: Word, field: K): WordEdit[K] {
    return (draft.edits[word.id] ?? editableWord(word))[field]
  }

  function updateMeaning(word: Word, index: number, patch: Partial<WordMeaning>) {
    const meanings = editValue(word, 'meanings').map((meaning, i) => i === index ? { ...meaning, ...patch } : meaning)
    updateWordEdit(word, 'meanings', meanings)
  }

  function announceOrder(ids: string[]) {
    const names = ids.map(id => state.words[id]?.text).filter(Boolean)
    setAnnounce(`顺序已更新：${names.join('、')}`)
  }

  function moveBy(wordId: string, direction: -1 | 1) {
    const from = draft.ids.indexOf(wordId)
    const to = from + direction
    if (from < 0 || to < 0 || to >= draft.ids.length) {
      if (from >= 0) setAnnounce(direction < 0 ? '已经是第一位' : '已经是最后一位')
      return
    }
    const ids = [...draft.ids]
    ;[ids[from], ids[to]] = [ids[to], ids[from]]
    setDraft(current => ({ ...current, ids }))
    announceOrder(ids)
  }

  function reorderTo(sourceId: string, insertIndex: number) {
    const from = draft.ids.indexOf(sourceId)
    if (from < 0) return
    let to = insertIndex
    if (from < to) to -= 1
    to = Math.max(0, Math.min(draft.ids.length - 1, to))
    if (to === from) {
      setAnnounce('顺序未改变')
      return
    }
    const ids = [...draft.ids]
    ids.splice(from, 1)
    ids.splice(to, 0, sourceId)
    setDraft(current => ({ ...current, ids }))
    announceOrder(ids)
  }

  function clearPressTimer() {
    if (pressTimer.current !== null) {
      window.clearTimeout(pressTimer.current)
      pressTimer.current = null
    }
  }

  function startPress(word: Word, pointerType: string) {
    clearPressTimer()
    pressPointerType.current = pointerType
    const arm = () => {
      armedRef.current = word.id
      setArmedId(word.id)
      if (pointerType === 'touch') {
        touchDragRef.current = { source: word.id, over: null, after: false }
        setAnnounce(`已按住「${word.text}」。拖动可排序，按上下方向键也可以调整顺序。`)
      }
    }
    // A mouse or pen drags straight from the handle. Touch keeps a short hold so a
    // swipe over the handle still scrolls the list.
    if (pointerType === 'touch') pressTimer.current = window.setTimeout(arm, 200)
    else arm()
  }

  function endPress() {
    clearPressTimer()
    if (!draggingRef.current) {
      armedRef.current = null
      setArmedId(null)
    }
  }

  function pointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
    if (pressPointerType.current === 'mouse' || !touchDragRef.current) return
    const element = document.elementFromPoint(event.clientX, event.clientY)
    const row = element?.closest<HTMLElement>('[data-editor-row-id]')
    if (!row) return
    const id = row.dataset.editorRowId ?? null
    if (!id) return
    const rect = row.getBoundingClientRect()
    touchDragRef.current = { ...touchDragRef.current, over: id, after: event.clientY > rect.top + rect.height / 2 }
    setOverId(id)
  }

  function pointerUp() {
    const touchDrag = touchDragRef.current
    clearPressTimer()
    if (touchDrag?.over) {
      const targetIndex = draft.ids.indexOf(touchDrag.over) + (touchDrag.after ? 1 : 0)
      if (targetIndex >= 0) reorderTo(touchDrag.source, targetIndex)
    }
    touchDragRef.current = null
    setOverId(null)
    if (!draggingRef.current) {
      armedRef.current = null
      setArmedId(null)
    }
  }

  function dragStart(event: ReactDragEvent<HTMLButtonElement>, word: Word) {
    if (armedRef.current !== word.id) {
      event.preventDefault()
      return
    }
    draggingRef.current = true
    dragSourceRef.current = word.id
    setDraggingId(word.id)
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', word.id)
  }

  function dragEnd() {
    draggingRef.current = false
    armedRef.current = null
    dragSourceRef.current = null
    setDraggingId(null)
    setOverId(null)
    setArmedId(null)
  }

  function dropOn(event: ReactDragEvent<HTMLLIElement>, word: Word) {
    event.preventDefault()
    const source = dragSourceRef.current ?? draggingId ?? armedId
    if (!source) return
    const rect = event.currentTarget.getBoundingClientRect()
    const after = event.clientY > rect.top + rect.height / 2
    const insertIndex = draft.ids.indexOf(word.id) + (after ? 1 : 0)
    reorderTo(source, insertIndex)
    draggingRef.current = false
    armedRef.current = null
    dragSourceRef.current = null
    setDraggingId(null)
    setOverId(null)
    setArmedId(null)
  }

  function save() {
    if (sourceMissing) {
      toast.error('该关系已不存在，无法保存', { description: '请关闭工作区，回到管理页刷新后再试。' })
      return
    }
    const single = draft.ids.length === 1 && (target.kind === 'isolated' || ownMembershipChange)
    if (draft.ids.length < 2 && !single) {
      toast.error('至少保留两个单词', { description: '关系组需要两个或更多成员；可以继续添加单词。' })
      setPicking(true)
      return
    }
    const blankGloss = draft.ids.find(id => draft.edits[id] && !draft.edits[id].gloss.trim())
    if (blankGloss) {
      const blankWord = state.words[blankGloss]
      inspectMember(blankGloss)
      toast.error('中文释义不能为空', { description: `请补充「${blankWord?.text ?? '该单词'}」的释义，或撤销这次修改。` })
      return
    }

    const relation = single ? undefined : {
      kind: draft.kind,
      name: draft.name,
      notes: draft.notes,
      wordIds: draft.ids,
      keepAutomaticName: !!initialGroup && draft.name.trim() === baseline.name.trim(),
      allowMissingSource: ownMembershipChange,
    }
    try {
      const { undo } = managementTransaction(transactionDraft => saveManagementEdits(transactionDraft, {
        target, relation, words: draft.edits, mastery: draft.mastery,
      }))
      toast.success(single ? '词条已保存' : '更改已保存', {duration:10000,action:{label:'撤销',onClick:undo}})
    } catch (error) {
      toast.error('更改未保存', { description: error instanceof Error ? error.message : '请检查数据后重试。' })
      return
    }
    onClose()
  }

  function restoreLocalMember(wordId: string, index: number) {
    const originalIndex=initial.ids.indexOf(wordId)
    if(originalIndex>=0)setBaseline(current=>current.ids.includes(wordId)?current:({...current,ids:[...current.ids.slice(0,originalIndex),wordId,...current.ids.slice(originalIndex)]}))
    setDraft(current => {
      if (current.ids.includes(wordId)) return current
      const ids = [...current.ids]
      ids.splice(Math.max(0, Math.min(index, ids.length)), 0, wordId)
      return { ...current, ids }
    })
    requestAnimationFrame(() => {
      document.querySelector<HTMLButtonElement>(
        `[data-editor-row-id="${CSS.escape(wordId)}"] [data-slot="popover-trigger"][data-hint="移出或删除"]`,
      )?.focus({preventScroll:true})
    })
  }

  function removeMember(word: Word): (() => void) | void {
    const index = draft.ids.indexOf(word.id)
    const restore = () => restoreLocalMember(word.id, index)
    if (target.kind === 'isolated' || !target.id || !sourceGroup?.wordIds.includes(word.id)) {
      setDraft(current => ({ ...current, ids: current.ids.filter(id => id !== word.id) }))
      setAnnounce(`已从本组暂存移除「${word.text}」，保存前尚未写入。`)
      return restore
    }
    const source: GroupRef = {kind: target.kind, id: target.id}
    const { undo } = managementTransaction(transactionDraft => removeGroupMember(transactionDraft, source, word.id))
    setOwnMembershipChange(true)
    setBaseline(current=>({...current,ids:current.ids.filter(id=>id!==word.id)}))
    setDraft(current => ({ ...current, ids: current.ids.filter(id => id !== word.id) }))
    setAnnounce(`已把「${word.text}」移出本组，可在提示中撤销。`)
    return () => { undo(); restore() }
  }

  function deleteWord(word: Word): (() => void) | void {
    const index = draft.ids.indexOf(word.id)
    const closing = (target.kind === 'isolated' && target.id === word.id) || draft.ids.length <= 1
    const undo = deleteManaged('word', word.id)
    setOwnMembershipChange(true)
    setBaseline(current=>({...current,ids:current.ids.filter(id=>id!==word.id)}))
    if (closing) {
      onClose()
      return undo
    }
    setDraft(current => {
      const edits = { ...current.edits }
      const mastery = { ...current.mastery }
      delete edits[word.id]
      delete mastery[word.id]
      return { ...current, ids: current.ids.filter(id => id !== word.id), edits, mastery }
    })
    setAnnounce(`已删除「${word.text}」，可在提示中撤销。`)
    return () => { undo(); restoreLocalMember(word.id, index) }
  }

  function dissolve(): (() => void) | void {
    const kind = target.kind
    if (kind === 'isolated' || !target.id) return
    const undo = deleteManaged(kind, target.id)
    onClose()
    return undo
  }

  function inspectMember(id?: string) {
    setPicking(false)
    setExpandedId(id ?? null)
    requestAnimationFrame(() => {
      const row = id && document.querySelector<HTMLElement>(`[data-editor-row-id="${CSS.escape(id)}"]`)
      if (row) row.querySelector<HTMLButtonElement>('.management-grip')?.focus()
      else titleRef.current?.focus({ preventScroll: true })
    })
  }

  function showPicker() {
    setPicking(true)
    requestAnimationFrame(() => addSearch.current?.focus({ preventScroll: true }))
  }

  function chip(word: Word) {
    const anchor = target.kind === 'isolated' && target.id === word.id
    const persisted = sourceGroup?.wordIds.includes(word.id)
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
        onKeyDown={event => {
          if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            event.preventDefault()
            moveBy(word.id, event.key === 'ArrowUp' ? -1 : 1)
          }
        }}>{word.text}</button>
      {!anchor && !(persisted && draft.ids.length === 1) && (persisted
        ? <ConfirmManagement title={`从${groupLabel}移出「${word.text}」？`} description="保留单词与学习记录。"
            successMessage={`已从${groupLabel}移出「${word.text}」`} confirmText="移出本组" onConfirm={remove}>{close}</ConfirmManagement>
        : close)}
    </span>
  }

  const lesson = practice?.id
  const report = practice?.report
  const level = draft.mastery['guide-stout']
  useEffect(() => {
    if (!report) return
    if (lesson === 'sort') {
      const sorted = draft.ids[0] === 'guide-spout'
      if (announce) report(sorted, sorted ? 'stout 已移动至第二位。' : '请将 stout 移动至 spout 下方。')
    } else if (lesson === 'mastery' && level !== undefined) {
      report(level !== 2, level === 2 ? '请选择其他熟练度。' : `熟练度已调整为 ${level} 级。`)
    }
  }, [draft.ids, lesson, level, report, announce])

  function renderMembers() {
    return (
      <ul className="space-y-3" aria-label="已选单词，可拖动或使用方向键排序">
        {selectedWords.map((word, index) => {
          const expanded = expandedId === word.id
          const memberships = membershipsOf(relations[word.id]).filter(kind => kind !== draft.kind)
          const canRemove = draft.ids.length > 1 && !(target.kind === 'isolated' && target.id === word.id)
          return (
            <li
              key={word.id}
              data-editor-row-id={word.id}
              data-dragging={draggingId === word.id ? 'true' : 'false'}
              data-over={overId === word.id && draggingId !== word.id ? 'true' : 'false'}
              className="management-editor-row min-w-0"
              aria-posinset={index + 1}
              aria-setsize={selectedWords.length}
              onDragOver={event => {
                event.preventDefault()
                event.dataTransfer.dropEffect = 'move'
                setOverId(word.id)
              }}
              onDragLeave={event => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                  setOverId(current => current === word.id ? null : current)
                }
              }}
              onDrop={event => dropOn(event, word)}
            >
              <div className="flex min-w-0 items-start gap-2 py-3 sm:gap-3">
                <button
                  type="button"
                  className="management-grip mt-1 inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                  disabled={practice?.id === 'mastery'}
                  draggable={practice?.id !== 'mastery'}
                  data-armed={armedId === word.id ? 'true' : 'false'}
                  aria-label={`拖动「${word.text}」排序，或按上下方向键调整`}
                  data-hint="拖动排序；方向键也可排序"
                  onPointerDown={event => {
                    if (event.button !== 0) return
                    startPress(word, event.pointerType || 'mouse')
                  }}
                  onPointerUp={pointerUp}
                  onPointerMove={pointerMove}
                  onPointerCancel={() => { touchDragRef.current = null; armedRef.current = null; endPress(); setOverId(null) }}
                  onPointerLeave={() => { if (!armedRef.current) endPress() }}
                  onKeyDown={event => {
                    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                      event.preventDefault()
                      moveBy(word.id, event.key === 'ArrowUp' ? -1 : 1)
                    }
                  }}
                  onDragStart={event => dragStart(event, word)}
                  onDragEnd={dragEnd}
                >
                  <Menu className="size-4" />
                </button>

                <span className="mt-1 w-5 shrink-0 text-center text-sm tabular-nums text-muted-foreground" aria-hidden="true">{index + 1}</span>

                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="min-w-0 break-words font-word text-lg leading-7">{word.text}</span>
                    {word.phonetic && <span className="min-w-0 break-words text-xs text-muted-foreground">{word.phonetic}</span>}
                    {memberships.map(kind => <RelationTag key={kind} kind={kind} also/>)}
                  </div>
                  <CollapsibleGloss text={editValue(word, 'gloss')} className="mt-1" />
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

                <div className="flex shrink-0 flex-col items-end gap-1">
                  <MasteryControl
                    previewLevel={word.id === 'guide-stout' ? practice?.previewLevel : undefined}
                    value={draft.mastery[word.id] ?? clampMasteryLevel(state.stats[word.id]?.level ?? 0)}
                    onChange={practice && (practice.id !== 'mastery' || word.id !== 'guide-stout') ? undefined : level => setDraft(current => ({ ...current, mastery: { ...current.mastery, [word.id]: clampMasteryLevel(level) } }))}
                    label={word.text}
                  />
                  <div hidden={guided} className="member-tools flex items-center">
                    <WordRowMenu word={word} groupLabel={groupLabel} canRemove={canRemove} onRemove={removeMember} onDelete={deleteWord} />
                  </div>
                </div>
              </div>

              {expanded && (
                <div id={`word-fields-${word.id}`} className="management-word-fields grid min-w-0 gap-3 p-3 sm:grid-cols-2 sm:p-4">
                  <label className="grid min-w-0 gap-2 text-xs font-medium sm:col-span-2">
                    中文释义
                    <Textarea aria-label={`编辑 ${word.text} 的中文释义`} value={editValue(word, 'gloss')} onChange={event => updateWordEdit(word, 'gloss', event.target.value)} rows={2} />
                  </label>
                  <label className="grid min-w-0 gap-2 text-xs font-medium">
                    音标
                    <Input aria-label={`编辑 ${word.text} 的音标`} value={editValue(word, 'phonetic')} onChange={event => updateWordEdit(word, 'phonetic', event.target.value)} />
                  </label>
                  <label className="grid min-w-0 gap-2 text-xs font-medium">
                    用法笔记
                    <Textarea aria-label={`编辑 ${word.text} 的用法笔记`} value={editValue(word, 'usageNote')} onChange={event => updateWordEdit(word, 'usageNote', event.target.value)} rows={2} />
                  </label>
                  <div className="min-w-0 space-y-2 sm:col-span-2"><p className="text-xs font-medium">词典释义</p>
                    {editValue(word,'meanings').map((meaning,meaningIndex)=><div key={meaningIndex} className="grid min-w-0 gap-2 py-3 sm:grid-cols-[5rem_minmax(0,1fr)]">
                      <Input aria-label={`${word.text} 第 ${meaningIndex+1} 条词性`} placeholder="词性" value={meaning.pos} onChange={event=>updateMeaning(word,meaningIndex,{pos:event.target.value})}/>
                      <Textarea aria-label={`${word.text} 第 ${meaningIndex+1} 条英文释义`} placeholder="英文释义" rows={2} value={meaning.en} onChange={event=>updateMeaning(word,meaningIndex,{en:event.target.value})}/>
                      <Textarea className="sm:col-span-2" aria-label={`${word.text} 第 ${meaningIndex+1} 条中文释义`} placeholder="中文释义" rows={2} value={meaning.zh??''} onChange={event=>updateMeaning(word,meaningIndex,{zh:event.target.value})}/>
                      <div className="sm:col-span-2"><ConfirmManagement title="移除这条词典释义？" successMessage="已移除这条释义" description="保存词条后生效，可在提示中撤销。" onConfirm={()=>{const before=editValue(word,'meanings');updateWordEdit(word,'meanings',before.filter((_,index)=>index!==meaningIndex));return ()=>updateWordEdit(word,'meanings',before)}}><Button size="sm" variant="ghost">移除此条释义</Button></ConfirmManagement></div>
                    </div>)}
                    <Button size="sm" variant="outline" onClick={()=>updateWordEdit(word,'meanings',[...editValue(word,'meanings'),{pos:'',en:'',zh:''}])}><Plus/>添加词典释义</Button>
                  </div>
                  <label className="grid min-w-0 gap-2 text-xs font-medium sm:col-span-2">
                    英文例句
                    <Textarea className="font-word" aria-label={`编辑 ${word.text} 的例句`} value={editValue(word, 'example')} onChange={event => updateWordEdit(word, 'example', event.target.value)} rows={2} />
                  </label>

                </div>
              )}
            </li>
          )
        })}
      </ul>
    )
  }

  if (guided) return <section className="guide-members" aria-label="形近组成员">
    {renderMembers()}
    <p className="sr-only" role="status">{announce}</p>
  </section>

  const selecting = picking && !sourceMissing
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
            <div className="group-kinds" role="radiogroup" aria-label="关系类型">
              {RELATION_KINDS.map((kind, index) =>
                <button key={kind} type="button" role="radio" aria-checked={draft.kind === kind}
                  tabIndex={draft.kind === kind ? 0 : -1} disabled={sourceMissing}
                  className="management-kind-option"
                  onKeyDown={event => {
                    if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)) return
                    event.preventDefault()
                    const step = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1
                    const next = (index + step + RELATION_KINDS.length) % RELATION_KINDS.length
                    const button = event.currentTarget.parentElement?.querySelectorAll('button')[next]
                    button?.click()
                    button?.focus()
                  }}
                  onClick={() => {
                    setDraft(current => ({ ...current, kind }))
                    setAnnounce(`类型将保存为${RELATION_LABELS[kind]}`)
                  }}>{RELATION_LABELS[kind]}</button>
              )}
            </div>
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

          {selecting ? (
            <section className="group-picker" aria-label="搜索选词">
              <div className="member-heading">
                {memberTitle}
                {(target.id || memberCount > 0) && <button type="button" className="inspect-members"
                  aria-label="管理成员" data-hint="管理成员" onClick={() => inspectMember()}><Pencil /></button>}
              </div>
              {memberCount > 0 && <SelectedMembers words={selectedWords} render={chip} onExpand={() => inspectMember()} />}
              <GroupMemberPicker input={addSearch} candidates={candidates} query={query} onQuery={setQuery}
                memberships={id => membershipsOf(relations[id])} onAdd={addMember} />
            </section>
          ) : (
            <section className="management-editor-section" aria-label="成员与排序">
              <div className="member-heading">
                {memberTitle}
                <Button type="button" size="sm" variant="ghost" onClick={showPicker} disabled={sourceMissing}>
                  <Plus />{target.id ? '添加成员' : '返回选词'}
                </Button>
              </div>
              {renderMembers()}
            </section>
          )}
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
              <Button type="button" className="group-save" onClick={save} disabled={sourceMissing || draft.ids.length < 1 || (draft.ids.length===1 && target.kind!=='isolated' && !ownMembershipChange)}>
                {singleWorkspace?'保存词条':target.kind==='isolated'?'保存并成组':initialGroup?'保存修改':'创建关系组'}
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
