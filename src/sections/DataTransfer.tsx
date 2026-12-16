import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { FolderOpen, RotateCcw } from '@/components/ui/icons'
import { Button } from '@/components/ui/button'
import { useLibrary } from '@/store/libraryContext'
import { librarySnapshots } from '@/platform/librarySnapshots'
import { notifyLibraryImport } from './backupFeedback'
import { isDesktop, openDesktopDataFolder } from '@/platform/desktop'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'

export function OpenDataFolder(){return isDesktop()?<Button variant="ghost" size="sm" className="backup-folder" onClick={async()=>{
  if (!await openDesktopDataFolder()) toast.error('无法打开数据文件夹')
}}><FolderOpen/>打开数据文件夹</Button>:null}

export default function DataTransfer() {
  const { importState, state } = useLibrary()
  const [restoring, setRestoring] = useState(false)
  const [available, setAvailable] = useState(false)
  useEffect(() => {
    let current = true
    void librarySnapshots.hasBeforeImport().then(found => {
      if (current) setAvailable(found)
    })
    return () => { current = false }
  }, [state])
  return <>
    <Button variant="outline" size="sm" disabled={!available} onClick={() => setRestoring(true)} data-hint={!available?'导入备份后可恢复导入前的词库':undefined}><RotateCcw/>恢复导入前副本</Button>
    <AlertDialog open={restoring} onOpenChange={setRestoring}>
      <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>恢复导入前的词库？</AlertDialogTitle><AlertDialogDescription>将替换当前单词、分组和学习记录。当前词库会保存为新的导入前副本。</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>取消</AlertDialogCancel><AlertDialogAction onClick={async () => {
        const raw = await librarySnapshots.loadBeforeImport()
        notifyLibraryImport(raw ? await importState(raw) : 'invalid', 'restore')
      }}>确认恢复</AlertDialogAction></AlertDialogFooter></AlertDialogContent>
    </AlertDialog>
  </>
}
