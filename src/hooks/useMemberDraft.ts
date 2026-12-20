import { useCallback, useMemo, useState } from 'react'
import { openManagementDraft, refreshManagementDraft } from '@/lib/managementEdits'
import { clampMasteryLevel } from '@/lib/memorySchedule'
import { memberWords, type RelationTarget } from '@/lib/relations'
import type { LibrarySnapshot } from '@/types'
import { useMemberOrder } from './useMemberOrder'

/** The editor and practice stage the same changes. Only the editor can commit them. */
export function useMemberDraft(state: LibrarySnapshot, target: RelationTarget) {
  const [draft, setDraft] = useState(() => openManagementDraft(state, target))
  const [previousWords, setPreviousWords] = useState(state.words)
  const [announce, setAnnounce] = useState('')
  const selectedWords = useMemo(() => memberWords(state.words, draft.ids), [draft.ids, state.words])

  // Live deletions and external edits: never leave a ghost row in the draft.
  if (state.words !== previousWords) {
    setPreviousWords(state.words)
    const next = refreshManagementDraft(state, draft)
    if (next !== draft) setDraft(next)
  }

  const order = useMemberOrder(draft.ids, ids => {
    setDraft(current => ({ ...current, ids }))
    const names = ids.map(id => state.words[id]?.text).filter(Boolean)
    setAnnounce(`顺序已更新：${names.join('、')}`)
  }, setAnnounce)

  const rateMember = useCallback((id: string, level: number) => {
    setDraft(current => ({ ...current, mastery: { ...current.mastery, [id]: clampMasteryLevel(level) } }))
  }, [])

  return { draft, setDraft, selectedWords, order, rateMember, announce, setAnnounce }
}
