import type { ReactNode } from 'react'
import { ChevronDown, Menu } from '@/components/ui/icons'
import { cn } from '@/components/ui/classNames'
import type { useMemberDraft } from '@/hooks/useMemberDraft'
import { membershipsOf, type ManagementView } from '@/lib/managementView'
import { useLibrary } from '@/store/libraryContext'
import type { WordSnapshot } from '@/types'
import CollapsibleGloss from './CollapsibleGloss'
import { RelationTag } from './RelationTag'

interface MemberListProps {
  members: ReturnType<typeof useMemberDraft>
  relations: ManagementView['relations']
  reorderable?: boolean
  actions: (word: WordSnapshot, level: number) => ReactNode
  editor?: {
    expandedId: string | null
    toggle: (id: string) => void
    fields: (word: WordSnapshot, detached?: boolean) => ReactNode
  }
}

export default function MemberList({
  members,
  relations,
  reorderable = true,
  actions,
  editor,
}: MemberListProps) {
  const { state } = useLibrary()
  const { selectedWords, draft, order } = members
  const expandedId = editor?.expandedId
  const detached =
    expandedId && draft.edits[expandedId] && !draft.ids.includes(expandedId)
      ? state.words[expandedId]
      : undefined
  const ordinalWidth = { width: `${String(selectedWords.length).length}ch` }
  return (
    <ul className="space-y-3" aria-label={reorderable ? '已选单词，可拖动或使用方向键排序' : '已选单词'}>
      {selectedWords.map((word, index) => {
        const expanded = expandedId === word.id
        const edit = draft.edits[word.id]
        const memberships = membershipsOf(relations[word.id]).filter((kind) => kind !== draft.kind)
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
                disabled={!reorderable}
                draggable={reorderable}
                {...(reorderable && order.handleProps(word))}
                aria-label={reorderable ? `拖动「${word.text}」排序，或按上下方向键调整` : '当前练习不可排序'}
                data-hint={reorderable ? '拖动排序；方向键也可排序' : undefined}
              >
                <Menu className="size-4" />
              </button>

              <span
                className="mt-1 min-w-5 shrink-0 text-center text-sm tabular-nums text-muted-foreground"
                style={ordinalWidth}
                aria-hidden="true"
              >
                {index + 1}
              </span>

              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="min-w-0 break-words font-word text-lg leading-7">{word.text}</span>
                  {word.phonetic && (
                    <span className="min-w-0 break-words text-xs text-muted-foreground">{word.phonetic}</span>
                  )}
                  {memberships.map((kind) => (
                    <RelationTag key={kind} kind={kind} also />
                  ))}
                </div>
                <CollapsibleGloss text={edit?.gloss ?? word.gloss} className="mt-1" />
                {editor && (
                  <div className="member-tools mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 rounded-sm text-xs text-primary underline-offset-2 hover:underline"
                      aria-expanded={expanded}
                      aria-controls={`word-fields-${word.id}`}
                      onClick={() => editor.toggle(word.id)}
                    >
                      {expanded ? '收起词条编辑' : '编辑词条'}
                      <ChevronDown
                        className={cn('size-3.5 transition-transform duration-150', expanded && 'rotate-180')}
                      />
                    </button>
                    <span className="text-sm text-muted-foreground">{draft.edits[word.id] && '未保存'}</span>
                  </div>
                )}
              </div>

              <div className="flex shrink-0 flex-col items-end gap-1">
                {actions(word, draft.mastery[word.id] ?? state.stats[word.id]?.level ?? 0)}
              </div>
            </div>

            {expanded && editor?.fields(word)}
          </li>
        )
      })}
      {detached && <li role="presentation">{editor?.fields(detached, true)}</li>}
    </ul>
  )
}
