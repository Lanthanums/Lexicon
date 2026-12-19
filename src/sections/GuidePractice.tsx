import { useCallback, useEffect, useState } from 'react'
import { CircleCheckIcon, Refresh } from '@/components/ui/icons'
import { useReducedMotion } from '@/hooks/useReducedMotion'
import { LibraryProvider } from '@/store/library'
import { createGuideLibrary, GUIDE_INITIAL_LEVEL, type GuideTask, type GuideLesson } from './tutorial'
import GuideGesture from './GuideGesture'
import GuideTerms from './GuideTerms'
import Management from './Management'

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
          <Management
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
