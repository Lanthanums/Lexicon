import { toast } from 'sonner'
import { SNAPSHOT_LIMIT_MIB } from '@/platform/librarySnapshots'
import type { LibraryImportResult } from '@/store/librarySession'

export function notifyLibraryImport(result: LibraryImportResult, operation: 'import' | 'restore') {
  const restoring = operation === 'restore'
  switch (result) {
    case 'imported':
      toast.success(restoring ? '词库已恢复' : '备份已导入')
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
    case 'stale':
      toast.error(restoring ? '备份期间词库发生变化，请重新恢复' : '备份期间词库发生变化，请重新导入')
      break
    case 'rollback-failed':
      toast.error('未能还原上一次恢复副本，当前词库已保留', { description: '请在数据文件夹中检查带时间戳的备份。' })
      break
    case 'recovery-failed':
      toast.error('无法保存恢复副本，词库未更改', { description: '请检查可用存储空间后重试。' })
      break
  }
}
