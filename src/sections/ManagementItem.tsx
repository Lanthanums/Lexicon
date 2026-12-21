import { memo, type ReactNode, type RefObject } from 'react'
import { groupKey, membershipsOf, type ManagementCard, type ManagementView } from '@/lib/managementView'
import { sameGroup } from '@/lib/relations'
import { useLibrary } from '@/store/libraryContext'
import type { GroupRef, WordSnapshot } from '@/types'
import CollapsibleGloss from './CollapsibleGloss'
import DropZoneOverlay from './DropZoneOverlay'
import MasteryControl from './MasteryControl'
import { RelationTag } from './RelationTag'
import type { useManagementDrag } from './useManagementDrag'
import type { useManagementPage } from './useManagementPage'

type ListWord = {
  word: WordSnapshot
  links: ManagementView['relations'][string]
  locateWord: (id: string, group: GroupRef) => void
}

type ItemProps = {
  gestures: ReturnType<typeof useManagementDrag>
  locationProps?: ReturnType<typeof useManagementPage>['locationProps']
  toolbar?: RefObject<HTMLDivElement | null>
  children?: ReactNode
} & ({ card: ManagementCard } | ListWord)

// A new navigation action must reach the buttons without rerendering the gloss.
// During a drag, neither the buttons nor the summary depends on the hovered zone.
const GroupLinks = memo(function GroupLinks({ word, links, locateWord }: ListWord) {
  return (
    <div className="mt-1 flex min-w-0 flex-wrap gap-x-3 gap-y-1">
      {links.map((group) => (
        <button
          key={groupKey(group)}
          type="button"
          onClick={() => locateWord(word.id, group)}
          className="min-w-0 break-words text-left text-xs text-muted-foreground hover:text-primary hover:underline"
        >
          {group.name}
        </button>
      ))}
    </div>
  )
})

const WordSummary = memo(function WordSummary({
  word,
  level,
  links,
}: {
  word: WordSnapshot
  level: number
  links?: ListWord['links']
}) {
  return (
    <>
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
          {links && (
            <span className="flex flex-wrap gap-1">
              {membershipsOf(links).map((kind) => (
                <RelationTag key={kind} kind={kind} />
              ))}
            </span>
          )}
        </div>
        <MasteryControl value={level} />
      </div>
      <CollapsibleGloss text={word.gloss} className="mt-2" />
    </>
  )
})

// The guide supplies the same cards and gestures without the personal library's edit tools.
export default function ManagementItem(props: ItemProps) {
  const { state } = useLibrary()
  const {
    gestures: { drag, hover, dragProps, dropProps },
    locationProps,
    toolbar,
    children,
  } = props
  const card = 'card' in props ? props.card : undefined
  const ref: GroupRef =
    'card' in props ? { kind: props.card.kind, id: props.card.id } : { kind: 'isolated', id: props.word.id }

  const overlay =
    hover && sameGroup(hover.target, ref) ? (
      <DropZoneOverlay
        active={hover.kind}
        choices={hover.choices}
        recommended={hover.recommended}
        toolbar={toolbar}
      />
    ) : null

  function wordBody(word: WordSnapshot) {
    return (
      <div
        {...locationProps?.(word.id, card)}
        data-management-word={word.id}
        data-drag-word={word.id}
        {...dragProps({ ref, wordId: word.id })}
        className={'management-word min-w-0 px-2 py-3 ' + (drag?.wordId === word.id ? 'is-dragging' : '')}
      >
        <WordSummary
          word={word}
          level={state.stats[word.id]?.level ?? 0}
          links={'links' in props ? props.links : undefined}
        />
        {'links' in props && props.links.length > 0 && (
          <GroupLinks word={word} links={props.links} locateWord={props.locateWord} />
        )}
      </div>
    )
  }

  if ('word' in props)
    return (
      <div
        data-list-drop-target={props.word.id}
        className="drop-zone-surface flex min-w-0 items-center gap-2"
        {...dropProps(ref)}
      >
        <div className="min-w-0 flex-1">{wordBody(props.word)}</div>
        {children}
        {overlay}
      </div>
    )
  const isSource = drag && !drag.wordId && sameGroup(drag.ref, ref)
  const { heading, kind, words } = props.card
  return (
    <article
      data-card-id={ref.id}
      data-card-kind={kind}
      {...dragProps({ ref })}
      {...dropProps(ref)}
      className={
        'management-card drop-zone-surface min-w-0 rounded-2xl bg-muted ' + (isSource ? 'is-dragging' : '')
      }
    >
      <div className="card-heading">
        {kind !== 'isolated' && <RelationTag kind={kind} />}
        {heading && (
          <h3 className="line-clamp-2 break-words" data-hint-overflow="" data-hint={heading}>
            {heading}
          </h3>
        )}
        {children && <div className="row-tools flex shrink-0 gap-1">{children}</div>}
      </div>
      <div className="card-words space-y-6">
        {words.map((word) => (
          <div key={word.id}>{wordBody(word)}</div>
        ))}
      </div>
      {overlay}
    </article>
  )
}
