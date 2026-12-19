import {useCallback,useEffect,useRef,useState,type ReactNode,type Ref} from 'react'
import {useLibrary} from '@/store/libraryContext'
import {lookupWord} from '@/platform/dictionary'
import { createEntryEvidence } from '@/platform/synonyms'
import { saveEntryBatch, type EntryResult, type EntryReviewTask, type EntryReviewAnswer } from '@/lib/batchEntry'
import { createEntryLookup, ENTRY_BATCH_LIMIT, type EntryBatch, type EntryInput } from '@/lib/entryLookup'
import { Plus } from '@/components/ui/icons'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useEntrySession } from './entrySession'
import EntryReview from './EntryReview'

interface ActiveEntry {
  controller: AbortController
  resolveReview?: (answer: EntryReviewAnswer | undefined) => void
}
const summarize = (entries: string[]) => entries.slice(0, 6).map(entry => entry.length > 48 ? entry.slice(0, 48) + '…' : entry).join('、') + (entries.length > 6 ? ` 等 ${entries.length} 项` : '')

function describeResult(batch: EntryBatch, result: EntryResult) {
  const { single, multiple, synonymGroups, synonymWords, missing, shapes, isolated, nearIssue } = result
  const synonymDetail = !synonymGroups ? '' : single
    ? `「${single.text}」已加入 ${synonymGroups} 个近义组：${summarize(single.groups)}`
    : `${synonymWords} 个词已加入 ${synonymGroups} 个近义组${multiple.length ? `，含 ${summarize(multiple.map(({text, count}) =>
      `「${text}」加入 ${count} 组`))}` : ''}`
  const repeated = result.duplicates + batch.repeated
  return [
    batch.remaining.length ? `还有 ${batch.remaining.length} 词留在录入框，可继续查询` : '',
    missing.length ? `已跳过缺少释义的词：${summarize(missing)}` : '',
    batch.invalid.length ? `未识别：${summarize(batch.invalid)}` : '',
    isolated ? `${isolated} 词已独立保存` : '',
    shapes ? `${shapes} 个词已加入形近组` : '',
    synonymDetail,
    repeated ? `已跳过 ${repeated} 个重复词` : '',
    nearIssue === 'verify' ? '近义联网校验未完成，相关词暂未自动建近义组；网络不稳时可在设置中改用离线候选' :
      nearIssue ? '部分近义关系暂未查到，可稍后调整' : '',
  ].filter(Boolean).join('。')
}

interface UnifiedEntryProps {
  onLocateWord: (id: string) => void
  compact?: boolean
  knownInput?: EntryInput
  renderTrigger?: (add: () => void, busy: boolean) => ReactNode
  visible?: boolean
  inputRef?: Ref<HTMLInputElement>
  onResumeInput?: () => void
}

export default function UnifiedEntry({onLocateWord,compact=false,knownInput,renderTrigger,inputRef,onResumeInput,visible=true}:UnifiedEntryProps){
  const {getCurrentState,managementTransaction,librarySignal}=useLibrary()
  const session = useEntrySession()
  const [owner]=useState(()=>Symbol('entry'))
  const active=useRef<ActiveEntry | null>(null)
  const [value,setValue]=useState(''),[busy,setBusy]=useState(false),[progress,setProgress]=useState('')
  const step = useRef(0)
  const [review,setReview]=useState<(EntryReviewTask & {step: number})|null>(null)
  const abortActive = useCallback(() => {
    const current = active.current
    active.current = null
    current?.controller.abort()
    current?.resolveReview?.(undefined)
    session.release(owner)
  }, [owner, session])

  const resetProgress = useCallback(() => {
    setBusy(false)
    setReview(null)
    setProgress('')
  }, [])

  useEffect(() => {
    function onReplace() {
      if (active.current) {
        abortActive()
        resetProgress()
      }
    }
    librarySignal.addEventListener('abort', onReplace)
    return () => {
      librarySignal.removeEventListener('abort', onReplace)
      abortActive()
    }
  }, [abortActive, resetProgress, librarySignal])
  useEffect(() => {
    if (visible || !active.current) return
    const timer = window.setTimeout(() => {
      abortActive()
      resetProgress()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [abortActive, resetProgress, visible])

  const alive=(controller:AbortController)=>active.current?.controller===controller && !controller.signal.aborted

  function cancel(){
    abortActive()
    resetProgress()
    onResumeInput?.()
    session.notify(librarySignal, 'info','已取消入库',{description:'本次查询的单词尚未加入词库。',duration:5000})
  }

  function ask(task: EntryReviewTask) {
    const current = active.current
    if (!current) return Promise.resolve(undefined)
    setReview({...task, step: ++step.current})
    setProgress('')
    setBusy(false)
    return new Promise<EntryReviewAnswer | undefined>(resolve => { current.resolveReview = resolve })
  }

  async function submit(input?:EntryInput){
    if(active.current || librarySignal.aborted)return
    if (!session.claim(owner)) {
      session.notify(librarySignal, 'info', '请先完成正在进行的入库', { duration: 5000 })
      return
    }
    const baseline = getCurrentState()
    const request = createEntryLookup(input ?? value, baseline)
    if (request.kind !== 'ready') {
      session.release(owner)
      if (request.kind === 'invalid') session.notify(librarySignal, 'error', '无法识别这个单词')
      else if (request.kind === 'empty') session.notify(librarySignal, 'info', '请输入英文单词', {
        duration: 5000, description: `多个单词之间用分号或换行分隔，每批最多查询 ${ENTRY_BATCH_LIMIT} 个。`,
      })
      else {
        const existing = request.word
        session.notify(librarySignal, 'info', '「'+existing.text+'」已在词库中', {
          duration: 5000, action: {label:'查看',onClick:()=>onLocateWord(existing.id)},
        })
        setValue('')
        onResumeInput?.()
      }
      return
    }
    const controller = new AbortController()
    active.current = { controller }
    setBusy(true)
    try {
      const evidence = createEntryEvidence(baseline.settings.synonymApiKey ?? '', controller.signal)
      const batch = await request.run({
        signal: controller.signal, evidence, lookup: lookupWord,
        report: (current, total, text, fallback) => setProgress(`正在查询 ${current}/${total}：${text}` +
          (fallback ? '。有道暂未返回可用释义，正在使用备用词典，速度较慢，请稍候……' : '')),
      })
      if (!alive(controller)) return
      const result = await saveEntryBatch(batch, {
        signal: controller.signal, evidence, getCurrentState, commit: managementTransaction, review: ask,
        planning(position, text, verified) {
          const label = `${position}/${batch.items.length}：${text}`
          setProgress(`正在归组 ${label}`)
          const slow = verified ? window.setTimeout(() => {
            if (alive(controller)) setProgress(`正在联网校验近义词 ${label}…`)
          }, 700) : undefined
          return () => window.clearTimeout(slow)
        },
      })
      if (!result || !alive(controller)) return
      const { added, target } = result
      session.notify(librarySignal, added ? 'success' : 'info', added ? `已入库 ${added} 个单词` : '没有新增单词', {
        description: describeResult(batch, result), duration: 12000,
        action: target ? {label: '查看', onClick: () => onLocateWord(target)} : undefined,
      })
      setValue([...batch.remaining, ...result.missing, ...batch.invalid].join(';'))
    }catch(error){
      if(alive(controller))session.notify(librarySignal, 'error','入库未完成',{duration:5000,description:error instanceof Error?error.message:'请重试。'})
    }finally{
      if(alive(controller)){
        active.current=null
        session.release(owner)
        resetProgress()
        onResumeInput?.()
      }
    }
  }

  return <div data-tutor="entry" className={renderTrigger?'contents':'entry-panel'}>
    {renderTrigger?renderTrigger(()=>void submit(knownInput),busy):<>
      {compact&&<h2 className="mb-5">录入新词</h2>}
      <form className="flex gap-2" onSubmit={e=>{e.preventDefault();if(!busy)void submit()}}>
        <Plus aria-hidden="true" className="entry-plus"/>
        <Input ref={inputRef} aria-label="录入英文单词" placeholder="输入英文单词" data-hint={`用分号或换行分隔，每批最多 ${ENTRY_BATCH_LIMIT} 词`} value={value} readOnly={busy||!!review} onChange={e=>setValue(e.target.value)} onPaste={event => {
          if (busy || review) return
          const clipboard = event.clipboardData.getData('text')
          if (!/[\r\n]/.test(clipboard)) return
          event.preventDefault()
          const field = event.currentTarget
          const start = field.selectionStart ?? value.length
          const end = field.selectionEnd ?? start
          const pasted = clipboard.replace(/[\r\n]+/g, ';')
          setValue(value.slice(0, start) + pasted + value.slice(end))
          requestAnimationFrame(() => field.setSelectionRange(start + pasted.length, start + pasted.length))
        }} className="h-11 min-w-0 font-word text-base"/>
        <Button type="button" className="h-11 shrink-0" disabled={!busy&&(!value.trim()||!!review)} onClick={e=>{e.preventDefault();if(busy)cancel();else void submit()}}>{busy?'取消查询':'查询并加入'}</Button>
      </form>
      {busy&&!review&&<p role="status" className="entry-progress mt-2 text-xs leading-5 text-primary">{progress}</p>}
    </>}
    <EntryReview task={review} busy={busy} progress={progress} onCancel={cancel} onCloseAutoFocus={onResumeInput}
      onAnswer={answer=>{
        const batch=active.current
        if(!batch?.resolveReview)return
        const resolve=batch.resolveReview
        batch.resolveReview=undefined
        setBusy(true)
        resolve(answer)
      }} />
  </div>
}
