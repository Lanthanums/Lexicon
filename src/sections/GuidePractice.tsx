import { useCallback, useEffect, useState } from 'react'
import { CircleCheckIcon, Refresh } from '@/components/ui/icons'
import { useReducedMotion } from '@/hooks/useReducedMotion'
import { LibraryProvider } from '@/store/library'
import {
  createGuideLibrary,
  GUIDE_INITIAL_LEVEL,
  guideBoard,
  memberFeedback,
  type MemberPractice,
  wrongDrop,
  type GuideTask,
  type GuideLesson,
  type GuidePractice as Practice,
} from './tutorial'
import GuideGesture from './GuideGesture'
import GuideTerms from './GuideTerms'
import { useLibrary } from '@/store/libraryContext'
import { useRelationView } from '@/hooks/useRelationView'
import { deriveManagementView, type ManagementView } from '@/lib/managementView'
import { RELATION_KINDS, type DragItem, type GroupRef, type GroupKind } from '@/types'
import { RELATION_LABELS } from '@/lib/groupNames'
import { useManagementDrag } from './useManagementDrag'
import ManagementItem from './ManagementItem'
import { useMemberDraft } from '@/hooks/useMemberDraft'
import MemberList from './MemberList'
import MasteryControl from './MasteryControl'

export default function GuidePractice({
  lesson,
  onResult,
}: {
  lesson: GuideLesson
  onResult: (id: GuideTask, completed: boolean) => void
}) {
  const { id } = lesson
  const [library] = useState(createGuideLibrary)
  const [result, setResult] = useState({ completed: false, feedback: '' })
  const [demo, setDemo] = useState(false)
  const [previewLevel, setPreviewLevel] = useState<number>()
  const reduced = useReducedMotion()
  const [attempt, setAttempt] = useState(0)
  const report = useCallback(
    (completed: boolean, feedback: string) => {
      setDemo(false)
      setResult({ completed, feedback })
      onResult(id, completed)
    },
    [id, onResult],
  )

  useEffect(() => {
    if (!demo) return
    const timers = [setTimeout(() => setDemo(false), 3400)]
    if (id === 'mastery') {
      if (!reduced)
        timers.push(
          setTimeout(() => setPreviewLevel(GUIDE_INITIAL_LEVEL), 1440),
          setTimeout(() => setPreviewLevel(GUIDE_INITIAL_LEVEL + 1), 2040),
        )
      timers.push(setTimeout(() => setPreviewLevel(GUIDE_INITIAL_LEVEL + 2), reduced ? 480 : 2480))
    }
    return () => {
      timers.forEach(clearTimeout)
      setPreviewLevel(undefined)
    }
  }, [demo, id, reduced])

  function takeControl(event: React.SyntheticEvent) {
    if (event.target instanceof Element && !event.target.closest('.guide-choices')) setDemo(false)
  }

  function replay() {
    report(false, '')
    setAttempt((n) => n + 1)
  }

  return (
    <>
      <div className="guide-practice" onPointerDownCapture={takeControl} onKeyDownCapture={takeControl}>
        <LibraryProvider key={attempt} practice={library}>
          <LessonView
            practice={{ ...lesson, report, preview: demo, previewLevel: demo ? previewLevel : undefined }}
          />
        </LibraryProvider>
        {demo && previewLevel === undefined && <GuideGesture id={id} />}
      </div>
      <div className="guide-response">
        <p role="status" data-success={result.completed}>
          {result.completed && <CircleCheckIcon />}
          <GuideTerms>{result.feedback || lesson.hint}</GuideTerms>
        </p>
        {result.completed ? (
          <button onClick={replay}>
            <Refresh />
            重新练习
          </button>
        ) : (
          <button onClick={() => setDemo((value) => !value)} aria-pressed={demo}>
            {demo ? '停止演示' : '查看演示'}
          </button>
        )}
      </div>
    </>
  )
}

function LessonView({ practice }: { practice: Practice }) {
  const { state } = useLibrary()
  const model = useRelationView(state, deriveManagementView)
  return practice.screen === 'members' ? (
    <PracticeMembers practice={practice} relations={model.relations} />
  ) : (
    <PracticeBoard board={practice} model={model} />
  )
}

function PracticeMembers({
  practice,
  relations,
}: {
  practice: MemberPractice
  relations: ManagementView['relations']
}) {
  const { state } = useLibrary()
  const members = useMemberDraft(state, practice.target)
  const { draft, announce, rateMember } = members
  const { id: lesson, masteryId, report } = practice
  const level = masteryId ? draft.mastery[masteryId] : undefined
  useEffect(() => {
    const feedback = memberFeedback(lesson, draft.ids, !!announce, level)
    if (feedback) report(...feedback)
  }, [draft.ids, lesson, level, report, announce])

  return (
    <section className="guide-members" aria-label="形近组成员">
      <MemberList
        members={members}
        relations={relations}
        reorderable={lesson === 'sort'}
        actions={(word, value) => (
          <MasteryControl
            value={value}
            label={word.text}
            onChange={word.id === masteryId ? (next) => rateMember(word.id, next) : undefined}
            previewLevel={word.id === masteryId ? practice.previewLevel : undefined}
          />
        )}
      />
      <p className="sr-only" role="status">
        {announce}
      </p>
    </section>
  )
}

function PracticeBoard({
  board,
  model,
}: {
  board: Extract<Practice, { screen: 'board' }>
  model: ManagementView
}) {
  const { mergeGroups } = useLibrary()
  const [choosing, setChoosing] = useState(false)
  const { cards, previewDrop } = model
  const gestures = useManagementDrag({
    active: true,
    previewDrop,
    draggable({ ref, wordId }) {
      return board.dragWord ? wordId === board.dragWord : ref.id === board.from
    },
    canStart(item) {
      setChoosing(false)
      if (board.id === 'card' && item.wordId) {
        board.report(false, board.wordDragHint)
        return false
      }
      return true
    },
    onDrop(source, current) {
      if (current) practiceDrop(source, current.target, current.kind)
    },
  })

  // Both input methods use the production transaction, scoped to the temporary provider.
  function practiceDrop(source: DragItem, target: GroupRef, kind: GroupKind) {
    if (kind !== board.kind) {
      board.report(false, wrongDrop(board, kind))
      return
    }
    mergeGroups(source, target, kind)
    setChoosing(false)
    board.report(true, board.success)
  }
  const { from, to, result } = guideBoard(board, cards)
  if (result)
    return (
      <div className="guide-result" inert>
        <ManagementItem card={result} gestures={gestures} />
      </div>
    )
  if (!from || !to) return null
  const pick = (kind: GroupKind) => practiceDrop({ ref: from, wordId: board.dragWord }, to, kind)
  const choose = () => {
    setChoosing((value) => !value)
    board.report(false, '')
  }
  return (
    <div className="guide-board">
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
        <ManagementItem card={from} gestures={gestures} />
      </div>
      <div data-guide-destination>
        <ManagementItem card={to} gestures={gestures} />
        {!gestures.drag && (choosing || board.preview) && (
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
