import type { RefObject } from 'react'
import { Button } from '@/components/ui/button'
import { Plus } from '@/components/ui/icons'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import type { WordEdit } from '@/lib/managementEdits'
import type { Word, WordMeaning } from '@/types'
import ConfirmManagement from './ConfirmManagement'
import type { useDraftUndo } from './managementFeedback'

interface WordFieldsProps {
  word: Pick<Word, 'id' | 'text'>
  edit: WordEdit
  glossField: RefObject<HTMLTextAreaElement | null>
  detached: boolean
  draftUndo: ReturnType<typeof useDraftUndo>
  update: (apply: (current: WordEdit) => WordEdit) => void
}

export default function WordFields({ word, edit, glossField, detached, draftUndo, update }: WordFieldsProps) {
  const visible = edit.meanings.flatMap((meaning, slot) => meaning ? [{ meaning, slot }] : [])

  function change(fields: Partial<Omit<WordEdit, 'meanings'>>) {
    update(current => ({ ...current, ...fields }))
  }

  function setMeaning(slot: number, value: WordMeaning | null, restoring = false) {
    update(current => {
      if (restoring && current.meanings[slot] !== null) return current
      const meanings = [...current.meanings]
      meanings[slot] = value
      return { ...current, meanings }
    })
  }

  function removeMeaning(slot: number, meaning: WordMeaning) {
    setMeaning(slot, null)
    return draftUndo(word.id, () => setMeaning(slot, meaning, true))
  }

  function addMeaning() {
    update(current => ({ ...current, meanings: [...current.meanings, { pos: '', en: '', zh: '' }] }))
  }

  return (
    <div id={`word-fields-${word.id}`} className="management-word-fields grid min-w-0 gap-3 p-3 sm:grid-cols-2 sm:p-4">
      <label className="grid min-w-0 gap-2 text-xs font-medium sm:col-span-2">
        <span className="break-words">中文释义{detached && ` · 「${word.text}」已移出本组`}</span>
        <Textarea ref={glossField} aria-label={`编辑 ${word.text} 的中文释义`} rows={2} value={edit.gloss}
          onChange={event => change({ gloss: event.target.value })} />
      </label>
      <label className="grid min-w-0 gap-2 text-xs font-medium">
        音标
        <Input aria-label={`编辑 ${word.text} 的音标`} value={edit.phonetic}
          onChange={event => change({ phonetic: event.target.value })} />
      </label>
      <label className="grid min-w-0 gap-2 text-xs font-medium">
        用法笔记
        <Textarea aria-label={`编辑 ${word.text} 的用法笔记`} rows={2} value={edit.usageNote}
          onChange={event => change({ usageNote: event.target.value })} />
      </label>
      <div className="min-w-0 space-y-2 sm:col-span-2">
        <p className="text-xs font-medium">词典释义</p>
        {visible.map(({ meaning, slot }, index) => {
          const label = `${word.text} 第 ${index + 1} 条`
          return (
            <div key={slot} className="grid min-w-0 gap-2 py-3 sm:grid-cols-[5rem_minmax(0,1fr)]">
              <Input aria-label={`${label}词性`} placeholder="词性" value={meaning.pos}
                onChange={event => setMeaning(slot, { ...meaning, pos: event.target.value })} />
              <Textarea aria-label={`${label}英文释义`} placeholder="英文释义" rows={2} value={meaning.en}
                onChange={event => setMeaning(slot, { ...meaning, en: event.target.value })} />
              <Textarea className="sm:col-span-2" aria-label={`${label}中文释义`} placeholder="中文释义" rows={2}
                value={meaning.zh ?? ''} onChange={event => setMeaning(slot, { ...meaning, zh: event.target.value })} />
              <div className="sm:col-span-2">
                <ConfirmManagement title="移除这条词典释义？" successMessage="已移除这条释义"
                  description="保存词条后生效，可在提示中撤销。" onConfirm={() => removeMeaning(slot, meaning)}>
                  <Button size="sm" variant="ghost">移除此条释义</Button>
                </ConfirmManagement>
              </div>
            </div>
          )
        })}
        <Button size="sm" variant="outline" onClick={addMeaning}><Plus />添加词典释义</Button>
      </div>
      <label className="grid min-w-0 gap-2 text-xs font-medium sm:col-span-2">
        英文例句
        <Textarea className="font-word" aria-label={`编辑 ${word.text} 的例句`} rows={2} value={edit.example}
          onChange={event => change({ example: event.target.value })} />
      </label>
    </div>
  )
}
