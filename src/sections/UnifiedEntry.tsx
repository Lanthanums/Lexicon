import { useEffectEvent, useLayoutEffect, useRef, useState, type Ref } from 'react'
import type { LookupResult } from '@/types'
import { useLibrary } from '@/store/libraryContext'
import { createEntryEvidence } from '@/platform/synonyms'
import type { EntryResult } from '@/lib/batchEntry'
import { createEntryLookup, ENTRY_BATCH_LIMIT, type EntryBatch } from '@/lib/entryLookup'
import { Plus } from '@/components/ui/icons'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useEntrySession, type EntryPrompt } from './entrySession'
import EntryReview from './EntryReview'

const summarize = (entries: string[]) =>
  entries
    .slice(0, 6)
    .map((entry) => (entry.length > 48 ? entry.slice(0, 48) + '…' : entry))
    .join('、') + (entries.length > 6 ? ` 等 ${entries.length} 项` : '')

function describeResult(batch: EntryBatch, result: EntryResult) {
  const { single, multiple, synonymGroups, synonymWords, missing, shapes, isolated, nearIssue } = result
  const synonymDetail = !synonymGroups
    ? ''
    : single
      ? `「${single.text}」已加入 ${synonymGroups} 个近义组：${summarize(single.groups)}`
      : `${synonymWords} 个词已加入 ${synonymGroups} 个近义组${
          multiple.length
            ? `，含 ${summarize(multiple.map(({ text, count }) => `「${text}」加入 ${count} 组`))}`
            : ''
        }`
  const repeated = result.duplicates + batch.repeated
  return [
    batch.remaining.length ? `还有 ${batch.remaining.length} 词留在录入框，可继续查询` : '',
    missing.length ? `已跳过缺少释义的词：${summarize(missing)}` : '',
    batch.invalid.length ? `未识别：${summarize(batch.invalid)}` : '',
    isolated ? `${isolated} 词已独立保存` : '',
    shapes ? `${shapes} 个词已加入形近组` : '',
    synonymDetail,
    repeated ? `已跳过 ${repeated} 个重复词` : '',
    nearIssue === 'verify'
      ? '近义联网校验未完成，相关词暂未自动建近义组；网络不稳时可在设置中改用离线候选'
      : nearIssue
        ? '部分近义关系暂未查到，可稍后调整'
        : '',
  ]
    .filter(Boolean)
    .join('。')
}

interface UnifiedEntryProps {
  onLocateWord: (id: string) => void
  compact?: boolean
  definition?: LookupResult
  visible?: boolean
  inputRef?: Ref<HTMLInputElement>
  onResumeInput?: () => void
}

export default function UnifiedEntry({
  onLocateWord,
  compact = false,
  definition,
  inputRef,
  onResumeInput,
  visible = true,
}: UnifiedEntryProps) {
  const { getCurrentState, saveEntryBatch, librarySignal, dictionarySignal, lookupWord } = useLibrary()
  const session = useEntrySession()
  const active = useRef<ReturnType<typeof session.begin>>(undefined)
  const [value, setValue] = useState('')
  // A review can stay open while the next step runs. Only null means no work
  // is in progress. An empty label lets the dialog show its pending message.
  const [progress, setProgress] = useState<string | null>(null)
  const busy = progress !== null
  const [review, setReview] = useState<EntryPrompt | null>(null)
  function finish() {
    const batch = active.current
    if (!batch) return
    active.current = undefined
    batch.close()
    setReview(null)
    setProgress(null)
  }
  const release = useEffectEvent(finish)

  // Release the batch in the commit that hides this entry. A resolved response
  // can otherwise finish planning and write to the library before the next timer.
  useLayoutEffect(() => {
    if (!visible) return
    const end = () => release()
    dictionarySignal.addEventListener('abort', end)
    return () => {
      dictionarySignal.removeEventListener('abort', end)
      end()
    }
  }, [dictionarySignal, visible])

  function cancel() {
    finish()
    onResumeInput?.()
    session.notify(librarySignal, 'info', '已取消入库', {
      description: '本次查询的单词尚未加入词库。',
      duration: 5000,
    })
  }

  function viewWord(id: string) {
    return { label: '查看', onClick: () => onLocateWord(id) }
  }

  function prepareInput(source: string | LookupResult) {
    const request = createEntryLookup(source, getCurrentState())
    switch (request.kind) {
      case 'invalid':
        session.notify(librarySignal, 'error', '无法识别这个单词')
        break
      case 'empty':
        session.notify(librarySignal, 'info', '请输入英文单词', {
          duration: 5000,
          description: `多个单词之间用分号或换行分隔，每批最多查询 ${ENTRY_BATCH_LIMIT} 个。`,
        })
        break
      case 'existing':
        session.notify(librarySignal, 'info', `「${request.word.text}」已在词库中`, {
          duration: 5000,
          action: viewWord(request.word.id),
        })
        setValue('')
        break
    }
    return request
  }

  async function submit() {
    if (!visible || active.current || dictionarySignal.aborted) return
    const attempt = session.begin((prompt) => {
      setReview(prompt)
      setProgress(null)
    })
    if (!attempt) {
      session.notify(librarySignal, 'info', '请先完成正在进行的入库', { duration: 5000 })
      return
    }
    active.current = attempt
    const { signal } = attempt
    let resume = false
    try {
      const request = prepareInput(definition ?? value)
      resume = request.kind === 'existing' || request.kind === 'ready'
      if (request.kind !== 'ready') return
      setProgress('')
      const evidence = createEntryEvidence(() => getCurrentState().settings, signal)
      const batch = await request.run({
        signal,
        evidence,
        lookup: lookupWord,
        report: (current, total, text, fallback) =>
          setProgress(
            `正在查询 ${current}/${total}：${text}` +
              (fallback ? '。有道暂未返回可用释义，正在使用备用词典，速度较慢，请稍候……' : ''),
          ),
      })
      if (signal.aborted) return
      const result = await saveEntryBatch(batch, {
        signal,
        evidence,
        review: attempt.review,
        planning(position, text, verified) {
          const label = `${position}/${batch.items.length}：${text}`
          setProgress(`正在归组 ${label}`)
          const slow = verified
            ? window.setTimeout(() => {
                if (!signal.aborted) setProgress(`正在联网校验近义词 ${label}…`)
              }, 700)
            : undefined
          return () => window.clearTimeout(slow)
        },
      })
      if (!result || signal.aborted) return
      const { added, target } = result
      session.notify(
        librarySignal,
        added ? 'success' : 'info',
        added ? `已入库 ${added} 个单词` : '没有新增单词',
        {
          description: describeResult(batch, result),
          duration: 12000,
          action: target ? viewWord(target) : undefined,
        },
      )
      setValue([...batch.remaining, ...result.missing, ...batch.invalid].join(';'))
    } catch (error) {
      if (!signal.aborted)
        session.notify(librarySignal, 'error', '入库未完成', {
          duration: 5000,
          description: error instanceof Error ? error.message : '请重试。',
        })
    } finally {
      if (!signal.aborted) {
        finish()
        if (resume) onResumeInput?.()
      }
    }
  }

  return (
    <div data-tutor="entry" className={definition ? 'contents' : 'entry-panel'}>
      {definition ? (
        <Button variant="outline" className="mt-6" onClick={() => void submit()} disabled={busy}>
          {busy ? '正在归组…' : '加入词库'}
        </Button>
      ) : (
        <>
          {compact && <h2 className="mb-5">录入新词</h2>}
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              if (!busy) void submit()
            }}
          >
            <Plus aria-hidden="true" className="entry-plus" />
            <Input
              ref={inputRef}
              aria-label="录入英文单词"
              placeholder="输入英文单词"
              data-hint={`用分号或换行分隔，每批最多 ${ENTRY_BATCH_LIMIT} 词`}
              value={value}
              readOnly={busy || !!review}
              onChange={(e) => setValue(e.target.value)}
              onPaste={(event) => {
                if (busy || review) return
                const clipboard = event.clipboardData.getData('text')
                if (!/[\r\n]/.test(clipboard)) return
                event.preventDefault()
                const field = event.currentTarget
                const start = field.selectionStart ?? value.length
                const end = field.selectionEnd ?? start
                const pasted = clipboard.replace(/[\r\n]+/g, ';')
                setValue(value.slice(0, start) + pasted + value.slice(end))
                requestAnimationFrame(() =>
                  field.setSelectionRange(start + pasted.length, start + pasted.length),
                )
              }}
              className="h-11 min-w-0 font-word text-base"
            />
            <Button
              type="button"
              className="h-11 shrink-0"
              disabled={!busy && (!value.trim() || !!review)}
              onClick={(e) => {
                e.preventDefault()
                if (busy) cancel()
                else void submit()
              }}
            >
              {busy ? '取消查询' : '查询并加入'}
            </Button>
          </form>
          {busy && !review && (
            <p role="status" className="entry-progress mt-2 text-xs leading-5 text-primary">
              {progress}
            </p>
          )}
        </>
      )}
      <EntryReview
        task={review}
        progress={progress}
        onCancel={cancel}
        onCloseAutoFocus={onResumeInput}
        onAnswered={() => setProgress('')}
      />
    </div>
  )
}
