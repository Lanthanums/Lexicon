import { SETTINGS } from './navigation'
import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { toast } from 'sonner'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Switch } from '@/components/ui/switch'
import { Button } from '@/components/ui/button'
import { Database, Download, FolderOpen, RotateCcw, Upload } from '@/components/ui/icons'
import { isDesktop, openDesktopDataFolder } from '@/platform/desktop'
import { downloadBackup, librarySnapshots, SNAPSHOT_LIMIT_MIB } from '@/platform/librarySnapshots'
import { useLibrary } from '@/store/libraryContext'
import { LibraryCopies } from '@/components/LibraryCopies'
import type { ChooseRecovery, LibraryImport, LibraryImportResult } from '@/store/librarySession'

function notifyLibraryImport(result: LibraryImportResult, operation: LibraryImport['operation']) {
  const restoring = operation === 'restore'
  switch (result) {
    case 'cancelled': return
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
      toast.error('无法保存恢复副本，词库未更改', { description: '请检查可用空间并确认上次导入已处理。' })
      break
    default:
      return result satisfies never
  }
}

type BackupRequest = { operation: 'export' } | { operation: 'import'; name: string; text: string }

function TransferDialog({ request, onClose, onConfirm }: {
  request: BackupRequest
  onClose: () => void
  onConfirm: (includeServices: boolean) => void
}) {
  // A later file selection must never inherit permission from a previous confirmation.
  const [approved, setApproved] = useState<BackupRequest | null>(null)
  const includeServices = approved === request
  const exporting = request.operation === 'export'
  const detail = exporting
    ? (includeServices ? '文件含有服务配置，可能包含明文密钥。请仅用于本人迁移。' : '适合日常备份。分享前请检查笔记、例句和学习记录。')
    : (includeServices ? '如果文件带有服务配置，将替换本机的词典、近义服务和密钥。' : '保留本机的词典、近义服务和密钥。')
  return (
    <AlertDialog open onOpenChange={open => { if (!open) onClose() }}>
      <AlertDialogContent>
        <AlertDialogHeader className="min-w-0">
          <AlertDialogTitle>{exporting ? '导出备份' : '导入备份？'}</AlertDialogTitle>
          <AlertDialogDescription className="[overflow-wrap:anywhere]">
            {request.operation === 'export'
              ? '导出单词、分组、笔记、学习记录和归组规则。'
              : '将用「' + request.name + '」替换当前词库、学习记录和归组规则。当前词库会保存为导入前副本。'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="grid gap-2 rounded-xl bg-muted p-4">
          <label className="flex items-center justify-between gap-3 text-sm font-medium">
            {exporting ? '包含服务配置与密钥' : '导入服务配置与密钥'}
            <Switch checked={includeServices} onCheckedChange={value => setApproved(value ? request : null)} />
          </label>
          <p role="status" className="text-sm leading-6 text-muted-foreground">{detail}</p>
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel>取消</AlertDialogCancel>
          <AlertDialogAction onClick={() => onConfirm(includeServices)}>
            {exporting ? '确认导出' : '确认导入'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export default function DataTransfer({ wordCount }: { wordCount: number }) {
  const { state, getCurrentState, librarySignal, replaceLibrary, clearAll } = useLibrary()
  const fileRef = useRef<HTMLInputElement>(null)
  const selection = useRef<symbol | null>(null)
  const [pending, setPending] = useState<BackupRequest | null>(null)
  const [available, setAvailable] = useState(false)
  const [copies, setCopies] = useState<Parameters<ChooseRecovery>[0] | null>(null)
  const decide = useRef<((choice: Awaited<ReturnType<ChooseRecovery>>) => void) | null>(null)

  // Mounted once per library. Changing preferences leaves the recovery copy alone.
  useEffect(() => {
    let current = true
    void librarySnapshots.hasBeforeImport().then(found => {
      if (current) setAvailable(found)
    })
    return () => {
      current = false
      selection.current = null
      decide.current?.(null)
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
      if (active()) setPending({ operation: 'import', name: file.name, text })
    } catch {
      if (active()) toast.error('无法读取备份文件，请重新选择')
    }
  }

  function restore() {
    const request = Symbol()
    selection.current = request
    void replace({ operation: 'restore', choose: copies => {
      if (librarySignal.aborted || selection.current !== request) return Promise.resolve(null)
      return new Promise(resolve => {
        decide.current = resolve
        setCopies(copies)
      })
    } })
  }

  function chooseCopy(choice: Awaited<ReturnType<ChooseRecovery>>) {
    decide.current?.(choice)
    decide.current = null
    setCopies(null)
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
          <Button variant="outline" className="pressable" onClick={() => {
            selection.current = null
            setPending({ operation: 'export' })
          }}>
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
      {pending && <TransferDialog request={pending} onClose={() => setPending(null)}
        onConfirm={includeServices => {
          if (pending.operation === 'export') downloadBackup(getCurrentState(), includeServices ? 'private' : 'portable')
          else void replace({ operation: 'import', text: pending.text, includeServices })
        }} />}

      {!!state.relationArchive?.length && (
        <div className="mt-4 py-4 text-sm">
          <p>关系归档 · {state.relationArchive.length} 项（含原成员和笔记）</p>
          <Button variant="outline" size="sm" className="mt-2" onClick={() => downloadBackup(getCurrentState(), 'archive')}>
            导出关系归档
          </Button>
        </div>
      )}
      <p className="mt-3 text-xs leading-5 text-muted-foreground">普通备份不含词典和近义服务配置。换机时可选择一并迁移。</p>
      {copies && (
        <AlertDialog open onOpenChange={open => { if (!open) chooseCopy(null) }}>
          <AlertDialogContent className="gap-4">
            <AlertDialogHeader>
              <AlertDialogTitle>选择要恢复的副本</AlertDialogTitle>
              <AlertDialogDescription>两份导入前副本内容不同。恢复后，当前词库会成为新的导入前副本。可先分别导出留存。</AlertDialogDescription>
            </AlertDialogHeader>
            <LibraryCopies copies={copies} action="恢复" onChoose={chooseCopy} />
            <AlertDialogFooter><AlertDialogCancel>取消</AlertDialogCancel></AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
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
              <AlertDialogDescription>将恢复单词、分组、学习记录和当时的服务配置。当前词库会保存为新的导入前副本。</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>取消</AlertDialogCancel>
              <AlertDialogAction onClick={restore}>确认恢复</AlertDialogAction>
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
