import type { GroupKind, LibraryState, Word } from '../types'
import { saveGroup } from './grouping'
import { rateMastery } from './memorySchedule'
import { readRelation, type RelationTarget } from './relations'

export type WordEdit = Pick<Word, 'gloss' | 'meanings'> &
  Required<Pick<Word, 'phonetic' | 'usageNote' | 'example'>>

export function editableWord(word: Word): WordEdit {
  return {
    gloss: word.gloss,
    phonetic: word.phonetic ?? '',
    meanings: word.meanings,
    usageNote: word.usageNote ?? '',
    example: word.example ?? '',
  }
}

interface RelationEdit {
  kind: GroupKind
  name: string
  notes: string
  wordIds: string[]
  keepAutomaticName: boolean
  allowMissingSource: boolean
}

interface ManagementEdits {
  target: RelationTarget
  relation?: RelationEdit
  words: Record<string, WordEdit>
  mastery: Record<string, number>
}

/** Apply the final relation, word fields and mastery to one private transaction draft. */
export function saveManagementEdits(state: LibraryState, edits: ManagementEdits, now = Date.now()): void {
  const { target, relation } = edits
  if (target.kind === 'isolated' && !state.words[target.id]) throw new Error('这个单词已不存在')

  if (relation) {
    const current = readRelation(state, target)
    const destination = !current && relation.allowMissingSource ? { kind: relation.kind } : target
    const nameSource = current && 'nameSource' in current ? current.nameSource : undefined
    const keepName = relation.keepAutomaticName && !relation.name.trim()
    saveGroup(state, destination, {
      kind: relation.kind,
      name: keepName ? current?.name ?? '' : relation.name.trim(),
      nameSource: keepName ? nameSource ?? 'auto' : undefined,
      notes: relation.notes.trim(),
      wordIds: relation.wordIds,
    })
  }

  for (const [wordId, edit] of Object.entries(edits.words)) {
    const word = state.words[wordId]
    if (!word) continue
    word.gloss = edit.gloss.trim()
    word.phonetic = edit.phonetic.trim()
    word.meanings = structuredClone(edit.meanings)
    word.usageNote = edit.usageNote.trim()
    word.example = edit.example.trim()
  }

  for (const [wordId, level] of Object.entries(edits.mastery)) {
    if (state.words[wordId]) state.stats[wordId] = rateMastery(state.stats[wordId], level, now)
  }
}
