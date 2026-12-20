import { memo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { CircleMinus, Trash2 } from '@/components/ui/icons'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import type { WordSnapshot } from '@/types'
import { useManagementConfirmation, type ManagementUndo } from './managementFeedback'
import MasteryControl from './MasteryControl'

/** A field edit in a different row must not rebuild both popovers for every member. */
export default memo(function MemberActions({
  word,
  level,
  previewLevel,
  onRate,
  guided,
  groupLabel,
  canRemove,
  onRemove,
  onDelete,
}: {
  word: WordSnapshot
  level: number
  previewLevel?: number
  onRate?: (id: string, level: number) => void
  guided: boolean
  groupLabel: string
  canRemove: boolean
  onRemove: (word: WordSnapshot) => ManagementUndo
  onDelete: (word: WordSnapshot) => ManagementUndo
}) {
  const [menu, setMenu] = useState<'closed' | 'choose' | 'remove' | 'delete'>('closed')
  const pending = menu === 'remove' || menu === 'delete' ? menu : null
  const { busy, confirm } = useManagementConfirmation()
  const removeTitle = `从${groupLabel}移出「${word.text}」？`
  const deleteTitle = `删除「${word.text}」？`
  const title = pending === 'delete' ? deleteTitle : removeTitle
  const description =
    pending === 'delete'
      ? '单词、笔记、学习记录和它在所有关系组中的成员身份都会被删除。可在提示中撤销。'
      : '只解除这一个词与本组的关系；单词、笔记和学习记录都会保留。可在提示中撤销。'

  function finish() {
    if (!pending) return
    const remove = pending === 'remove'
    const message = remove ? `已从${groupLabel}移出「${word.text}」` : `已删除「${word.text}」`
    confirm(
      message,
      () => (remove ? onRemove(word) : onDelete(word)),
      () => setMenu('closed'),
    )
  }

  return (
    <div className="flex shrink-0 flex-col items-end gap-1">
      <MasteryControl
        previewLevel={previewLevel}
        value={level}
        onChange={onRate ? (value) => onRate(word.id, value) : undefined}
        label={word.text}
      />
      {!guided && (
        <div className="member-tools flex items-center">
          <Popover
            open={menu !== 'closed'}
            onOpenChange={(next) => {
              if (!busy) setMenu(next ? 'choose' : 'closed')
            }}
          >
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
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setMenu('choose')}
                      disabled={busy}
                    >
                      取消
                    </Button>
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
                    onClick={() => setMenu('remove')}
                  >
                    <CircleMinus />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">移出本组</span>
                      <span className="block text-sm font-normal text-muted-foreground">
                        保留单词与学习记录
                      </span>
                    </span>
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    className="mt-1 h-auto w-full justify-start whitespace-normal rounded-md px-2 py-2 text-left text-destructive hover:text-destructive"
                    onClick={() => setMenu('delete')}
                  >
                    <Trash2 />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">删除单词</span>
                      <span className="block text-sm font-normal text-muted-foreground">
                        同时删除学习记录与全部关系
                      </span>
                    </span>
                  </Button>
                </>
              )}
            </PopoverContent>
          </Popover>
        </div>
      )}
    </div>
  )
})
