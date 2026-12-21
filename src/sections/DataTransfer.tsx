import { SETTINGS } from './navigation'
import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { toast } from 'sonner'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Database, Download, FolderOpen, RotateCcw, Upload } from '@/components/ui/icons'
import { isDesktop, openDesktopDataFolder } from '@/platform/desktop'
import { downloadBackup, librarySnapshots, SNAPSHOT_LIMIT_MIB } from '@/platform/librarySnapshots'
import { useLibrary } from '@/store/libraryContext'
import type { LibraryImport, LibraryImportResult } from '@/store/librarySession'

function notifyLibraryImport(result: LibraryImportResult, operation: LibraryImport['operation']) {
  const restoring = operation === 'restore'
  switch (result) {
    case 'imported':
      toast.success(restoring ? '词库已恢复' : '备份已导入')
      break
    case 'read-failed':
      toast.error('无法读取导入前副本，当前词库未更改')
      break
    case 'missing':
      toast.info('未找到导入前副本，当前词库未更改')
      break
    case 'invalid':
      toast.error(restoring ? '副本校验失败，当前词库未更改' : '导入失败：文件格式不正确')
      break
    case 'too-large':
      toast.error(`词库超过桌面快照的 ${SNAPSHOT_LIMIT_MIB} MiB 容量`)
      break
    case 'busy':
      toast.info('正在处理另一项词库操作，请稍后重试')
      break
    case 'draft-open':
      toast.info('词库未更改，请关闭词条或分组编辑器后重试')
      break
    case 'stale':
      toast.error(restoring ? '备份期间词库发生变化，请重新恢复' : '备份期间词库发生变化，请重新导入')
      break
    case 'rollback-failed':
      toast.error('未能还原上一次恢复副本，当前词库已保留', { description: '请在数据文件夹中检查带时间戳的备份。' })
      break
    case 'recovery-failed':
      toast.error('无法保存恢复副本，词库未更改', { description: '请检查可用存储空间后重试。' })
      break
    default:
      return result satisfies never
  }
}

export default function DataTransfer({ wordCount }: { wordCount: number }) {
  const { state, getCurrentState, librarySignal, replaceLibrary, clearAll } = useLibrary()
  const fileRef = useRef<HTMLInputElement>(null)
  const selection = useRef<symbol | null>(null)
  const [pending, setPending] = useState<{ name: string; text: string } | null>(null)
  const [available, setAvailable] = useState(false)

  // Mounted once per library. Changing preferences leaves the recovery copy alone.
  useEffect(() => {
    let current = true
    void librarySnapshots.hasBeforeImport().then(found => {
      if (current) setAvailable(found)
    })
    return () => {
      current = false
      selection.current = null
    }
  }, [])

  async function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const request = Symbol()
    selection.current = request
    const active = () => !librarySignal.aborted && selection.current === request
    try {
      const text = await file.text()
      if (active()) setPending({ name: file.name, text })
    } catch {
      if (active()) toast.error('无法读取备份文件，请重新选择')
    }
  }

  async function replace(source: LibraryImport) {
    const result = await replaceLibrary(source)
    if (result === 'missing') setAvailable(false)
    notifyLibraryImport(result, source.operation)
  }

  return (
    <div data-guide="backup" className="settings-card" style={{ transitionDelay: '180ms' }}>
      <h3 id={SETTINGS.backup.id} className="settings-title"><Database />{SETTINGS.backup.label}</h3>
      <div className="backup-top mt-5">
        <div className="backup-primary-actions flex flex-wrap gap-2">
          <Button variant="outline" className="pressable" onClick={() => downloadBackup(getCurrentState(), 'library')}>
            <Download />导出备份
          </Button>
          <Button variant="outline" className="pressable" onClick={() => fileRef.current?.click()}>
            <Upload />导入备份
          </Button>
          <input ref={fileRef} type="file" accept="application/json" className="hidden" onChange={chooseFile} />
        </div>
        {isDesktop() && (
          <Button variant="ghost" size="sm" className="backup-folder" onClick={async () => {
            if (!await openDesktopDataFolder()) toast.error('无法打开数据文件夹')
          }}><FolderOpen />打开数据文件夹</Button>
        )}
      </div>
      <AlertDialog open={pending !== null} onOpenChange={open => { if (!open) setPending(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>导入备份？</AlertDialogTitle>
            <AlertDialogDescription className="break-all">
              将导入「{pending?.name}」，替换当前单词、分组和学习记录。当前词库会保存为导入前副本，供之后恢复。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={() => {
              if (pending) void replace({ operation: 'import', text: pending.text })
            }}>确认导入</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {!!state.relationArchive?.length && (
        <div className="mt-4 py-4 text-sm">
          <p>关系归档 · {state.relationArchive.length} 项（含原成员和笔记）</p>
          <Button variant="outline" size="sm" className="mt-2" onClick={() => downloadBackup(getCurrentState(), 'archive')}>
            导出关系归档
          </Button>
        </div>
      )}
      <p className="mt-3 text-xs leading-5 text-muted-foreground">备份文件可能包含词典密钥。</p>
      <div className="backup-maintenance mt-8">
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="outline" size="sm" disabled={!available}
              data-hint={!available ? '导入备份后可恢复导入前的词库' : undefined}>
              <RotateCcw />恢复导入前副本
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>恢复导入前的词库？</AlertDialogTitle>
              <AlertDialogDescription>将替换当前单词、分组和学习记录。当前词库会保存为新的导入前副本。</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>取消</AlertDialogCancel>
              <AlertDialogAction onClick={() => void replace({ operation: 'restore' })}>确认恢复</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        <div className="backup-delete">
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="ghost" className="pressable text-destructive hover:text-destructive">清空全部数据</Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>清空词库？</AlertDialogTitle>
                <AlertDialogDescription>
                  将删除全部 {wordCount} 个单词、分组与练习记录，且无法恢复。建议先导出备份。
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel className="pressable">取消</AlertDialogCancel>
                <AlertDialogAction className="pressable bg-destructive text-destructive-foreground hover:bg-destructive/90"
                  onClick={() => { clearAll(); toast.info('词库已清空') }}>
                  全部清空
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </div>
    </div>
  )
}
