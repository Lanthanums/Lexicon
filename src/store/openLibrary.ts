import { toast } from 'sonner'
import { libraryRecovery, watchLibrarySaves, type LibraryBootstrap, type SaveWarning } from '@/platform/librarySnapshots'
import type { LibraryState } from '@/types'
import { createLibrarySession } from './librarySession'

const interruptionWarnings = {
  kept: '上次导入曾中断，已保留新的导入前副本。',
  restored: '上次导入未完成，已恢复原来的导入前副本。',
  changed: '导入前副本有其他改动，已保留各版本。可在数据文件夹中核对。',
  pending: '导入和恢复已暂停。重新打开应用可继续选择恢复副本。',
  blocked: '上次导入记录无法校验，已暂停导入和恢复。请检查数据文件夹并重新打开应用。',
}

// The exit listeners live for the workspace lifetime. Keep their reporter
// outside render so it cannot retain a previous library snapshot.
function reportSaveFailure(failure: SaveWarning) {
  if (failure === 'close-unavailable') {
    toast.warning('暂时无法在退出前确认保存，请先导出备份。', { id: 'close-error' })
    return
  }
  if (failure === 'backup-failed') toast.error('自动备份失败，请手动导出词库', { id: 'backup-error' })
  else toast.error('词库未能保存，请立即导出备份', { id: 'storage-error' })
}

const feedback = {
  undone(recovered: boolean) {
    if (recovered) {
      toast.success('已恢复为独立单词', {
        description: '原关系已有后续变动，已保留这些变动。单词与学习记录已找回，请重新归组。', duration: 10000,
      })
    } else toast.success('已撤销')
  },
  undoFailed(error: unknown) {
    toast.error(error instanceof Error ? error.message : '无法撤销，当前数据已保留')
  },
  applied(threshold: number) {
    toast.success(`阈值已调整为 ${threshold.toFixed(2)}`, {
      description: '新录入的词将按学习建议的阈值归组',
    })
  },
}

// Assemble the session once, before the root mounts. Retain only the read
// status and counters needed by the save subscription after startup.
export function openLibrary(input: LibraryBootstrap | { practice: LibraryState }) {
  if ('practice' in input) {
    return { session: createLibrarySession(input.practice, feedback), watch: undefined }
  }
  if (input.readIssue) throw new Error('请先保留原件')
  const { state, snapshotAt, snapshotRevision, interruptedImport } = input
  const session = createLibrarySession({ owned: state }, feedback, libraryRecovery)
  function watch() {
    if (interruptedImport) toast.info(interruptionWarnings[interruptedImport], { id: 'interrupted', duration: 15000 })
    return watchLibrarySaves({ snapshotAt, snapshotRevision }, session.actions, session.subscribe, reportSaveFailure)
  }
  return { session, watch }
}

export type WorkspaceLibrary = ReturnType<typeof openLibrary>
