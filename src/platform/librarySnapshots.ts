import type { LibrarySnapshot, LibraryState } from '../types'
import snapshotLimits from '../../shared/snapshot-limits.json'
import { libraryDocument } from '../lib/state'
import { emptyLibrary } from '../lib/libraryDefaults'
import { restoreSnapshot } from './libraryWorkers'
import { getDesktopBridge, type InterruptedImport, type SaveFailure } from './desktop'

const STORAGE_KEY = 'lexicon-state-v1'
const BEFORE_IMPORT_KEY = 'lexicon-before-import'
const UNREADABLE_KEY = 'lexicon-unreadable-original'
export const SNAPSHOT_LIMIT_MIB = snapshotLimits.maxBytes / (1024 * 1024)

export type SaveWarning = SaveFailure | 'close-unavailable'

type BrowserStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
type SnapshotFiles = Pick<NonNullable<ReturnType<typeof getDesktopBridge>>,
  'loadSnapshot' | 'saveSnapshot' | 'preserveSnapshots' | 'saveBeforeImport' | 'finishBeforeImport' | 'hasBeforeImport' | 'loadBeforeImport' | 'resumeBeforeImport'>

export interface LibraryBootstrap {
  state: LibraryState
  snapshotAt: number
  snapshotRevision: number
  interruptedImport?: InterruptedImport
  readIssue?: never
}

export interface ProtectedLibrary extends Omit<LibraryBootstrap, 'readIssue' | 'state'> {
  state: LibrarySnapshot
  readIssue: 'unreadable' | 'desktop-unavailable' | 'browser-unavailable' | 'desktop-invalid' | 'browser-invalid' | 'conflict'
  alternative?: LibrarySnapshot
  preserve?: (choice?: 'mirror' | 'disk') => Promise<LibraryBootstrap>
  exportOriginal?: () => void
}

function readIssue(mirror: string | null | undefined, disk: string | null | undefined,
  chosen: Awaited<ReturnType<typeof restoreSnapshot>>): ProtectedLibrary['readIssue'] | undefined {
  if (mirror === null && disk === null) return
  if (!chosen) return 'unreadable'
  if (disk === undefined) return 'desktop-unavailable'
  if (mirror === undefined) return 'browser-unavailable'
  if (chosen.alternative) return 'conflict'
  if (chosen.damaged) return chosen.damaged === 'disk' ? 'desktop-invalid' : 'browser-invalid'
}

function serializeSnapshot(state: LibrarySnapshot, snapshotAt: number, snapshotRevision: number) {
  return JSON.stringify({ ...libraryDocument(state), snapshotAt, snapshotRevision })
}

export function createLibrarySnapshots(storage: () => BrowserStorage, desktop: () => SnapshotFiles | undefined) {
  // Both stores distinguish a missing copy (null) from an inaccessible one (undefined).
  function readBrowser(key: string) {
    try { return storage().getItem(key) } catch { return undefined }
  }

  async function resumeImport(files?: SnapshotFiles) {
    if (!files?.resumeBeforeImport) return null
    const status = await files.resumeBeforeImport()
    if (status !== 'inspect') return status
    const result = await files.resumeBeforeImport(readBrowser(BEFORE_IMPORT_KEY) ?? null)
    return result === 'inspect' ? 'blocked' : result
  }

  let recoveryBlocked = false
  async function load(onRead?: () => void): Promise<LibraryBootstrap | ProtectedLibrary> {
    const files = desktop()
    const interruption = await resumeImport(files).catch(() => 'blocked' as const)
    recoveryBlocked = interruption === 'pending' || interruption === 'blocked'
    const pending = files?.loadSnapshot().catch(() => undefined) ?? null
    const mirror = readBrowser(STORAGE_KEY)
    const disk = await pending
    onRead?.()
    const chosen = await restoreSnapshot(mirror, disk ?? null)
    const ready: LibraryBootstrap = {
      state: chosen?.state ?? emptyLibrary(), snapshotAt: chosen?.snapshotAt ?? 0,
      snapshotRevision: chosen?.snapshotRevision ?? 0,
    }
    if (interruption) ready.interruptedImport = interruption
    const issue = readIssue(mirror, disk, chosen)
    if (!issue) return ready

    // No provider or save subscription exists until the originals have been
    // verified. A denied read requires a retry before we can promise a backup.
    const alternative = chosen?.alternative
    const preserve: ProtectedLibrary['preserve'] = mirror === undefined || disk === undefined ? undefined : async choice => {
      if (alternative && choice !== 'disk' && choice !== 'mirror') throw new Error('请先选择词库')
      if (readBrowser(STORAGE_KEY) !== mirror) throw new Error('浏览器原件已改变')
      if (files) {
        if (!files.preserveSnapshots) throw new Error('桌面版本无法保留原件')
        await files.preserveSnapshots({ mirror, disk })
      } else if (mirror !== null) {
        preserveBrowser(mirror)
      }
      if (readBrowser(STORAGE_KEY) !== mirror) throw new Error('浏览器原件已改变')
      return choice === 'disk' && alternative ? { ...ready, state: alternative } : ready
    }
    const exportOriginal = mirror == null ? undefined : () => downloadJson(mirror, 'lexicon-private-original.json')
    return { ...ready, readIssue: issue, alternative, preserve, exportOriginal }
  }

  function preserveBrowser(mirror: string) {
    const old = readBrowser(UNREADABLE_KEY)
    if (old === undefined) throw new Error('无法检查旧原件')
    if (old === mirror) return
    const key = old === null ? UNREADABLE_KEY : UNREADABLE_KEY + '-' + crypto.randomUUID()
    storage().setItem(key, mirror)
    if (readBrowser(key) !== mirror) throw new Error('原件校验失败')
  }

  async function save(state: LibrarySnapshot, snapshotAt: number, snapshotRevision: number): Promise<'saved' | SaveFailure> {
    const raw = serializeSnapshot(state, snapshotAt, snapshotRevision)
    let mirrored = false
    try {
      storage().setItem(STORAGE_KEY, raw)
      mirrored = true
    } catch { /* the desktop snapshot can hold larger libraries */ }
    const files = desktop()
    if (!files) return mirrored ? 'saved' : 'storage-failed'
    try {
      await files.saveSnapshot(raw)
      return 'saved'
    } catch {
      return mirrored ? 'backup-failed' : 'storage-failed'
    }
  }

  function importFits(state: LibrarySnapshot) {
    // Measure the largest possible metadata with the same serializer as autosave.
    return !desktop() || new Blob([serializeSnapshot(state, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER)]).size <= snapshotLimits.maxBytes
  }

  // Disk promotion may yield. Retain its rollback ticket and leave the browser
  // copy alone until the session can publish in the same turn as commit().
  async function prepareBeforeImport(state: LibrarySnapshot) {
    if (recoveryBlocked) throw new Error('请先处理上次导入')
    const raw = JSON.stringify(libraryDocument(state))
    const files = desktop()
    let savedToDisk = false
    if (files) {
      const staged = await files.saveBeforeImport(raw).catch(() => 'failed')
      if (staged === false) throw new Error('请先处理上次导入')
      savedToDisk = staged !== 'failed'
    }
    async function finish(keep: boolean) {
      if (savedToDisk) await files?.finishBeforeImport?.(keep)
    }
    return {
      commit() {
        try { storage().setItem(BEFORE_IMPORT_KEY, raw) }
        catch {
          if (!savedToDisk) return false
          try { storage().removeItem(BEFORE_IMPORT_KEY) }
          catch { return false }
        }
        // Failure leaves the journal intact. The next startup checks both copies.
        void finish(true).catch(() => {})
        return true
      },
      rollback: () => finish(false),
    }
  }

  async function hasBeforeImport() {
    return readBrowser(BEFORE_IMPORT_KEY) !== null || (await desktop()?.hasBeforeImport().catch(() => true) ?? false)
  }

  async function loadBeforeImport() {
    const mirror = readBrowser(BEFORE_IMPORT_KEY)
    const disk = await (desktop()?.loadBeforeImport().catch(() => undefined) ?? null)
    return { mirror, disk }
  }

  return { load, save, importFits, prepareBeforeImport, hasBeforeImport, loadBeforeImport }
}

// Downloads omit both autosave counters.
export function downloadBackup(state: LibrarySnapshot, selection: 'portable' | 'private' | 'archive') {
  const archive = selection === 'archive'
  const data = archive ? state.relationArchive : libraryDocument(state, selection)
  if (!data) return
  const prefix = selection === 'private' ? 'lexicon-private' : 'lexicon-backup'
  const name = archive ? 'lexicon-relation-archive.json' : prefix + '-' + new Date().toISOString().slice(0, 10) + '.json'
  downloadJson(JSON.stringify(data, null, 2), name)
}

function downloadJson(raw: string, name: string) {
  const url = URL.createObjectURL(new Blob([raw], { type: 'application/json' }))
  try {
    const link = document.createElement('a')
    link.href = url
    link.download = name
    link.click()
  } finally {
    URL.revokeObjectURL(url)
  }
}

const { load, save, importFits, prepareBeforeImport, hasBeforeImport, loadBeforeImport } =
  createLibrarySnapshots(() => window.localStorage, getDesktopBridge)

// Startup and settings only read. openLibrary injects recovery into the session,
// and only the autosave subscription can publish the latest snapshot.
export const librarySnapshots = Object.freeze({ load, hasBeforeImport })
export const libraryRecovery = Object.freeze({ importFits, prepareBeforeImport, loadBeforeImport })

/** One subscription per personal workspace, including both browser exit events. */
export function watchLibrarySaves(
  bootstrap: Pick<LibraryBootstrap, 'snapshotAt' | 'snapshotRevision'>,
  { getCurrentState: current }: { getCurrentState(): LibrarySnapshot },
  subscribe: (changed: () => void) => () => void,
  report: (failure: SaveWarning) => void,
) {
  let latestAt = bootstrap.snapshotAt
  let revision = bootstrap.snapshotRevision
  let last: LibrarySnapshot | undefined
  let writing: ReturnType<typeof save> | undefined
  let approved: WeakRef<LibrarySnapshot> | undefined
  let timer: number
  let stopped = false
  const desktop = getDesktopBridge()
  let closeUnavailable = false

  function flush() {
    const snapshot = current()
    if (last === snapshot && writing) return writing
    last = snapshot
    // Keep old readers monotonic even if the system clock moves backwards.
    latestAt = Math.min(Number.MAX_SAFE_INTEGER, Math.max(Date.now(), latestAt + 1))
    revision = Math.min(Number.MAX_SAFE_INTEGER, revision + 1)
    const attempt = save(snapshot, latestAt, revision).catch(() => 'storage-failed' as const)
    writing = attempt
    void attempt.then(result => {
      if (stopped || writing !== attempt || result === 'saved') return
      // Retry on the next opportunity. Do not spin when a volume is full.
      last = undefined
      report(result)
    })
    return attempt
  }

  async function checkClose() {
    approved = undefined
    while (!stopped) {
      window.clearTimeout(timer)
      const snapshot = current()
      const result = await flush()
      if (stopped || current() !== snapshot) continue
      const choice = result === 'saved' ? 'leave' : await desktop?.resolveSaveFailure?.(result)
      if (stopped || current() !== snapshot || choice === 'retry') continue
      if (choice === 'export') downloadBackup(snapshot, 'portable')
      if (choice !== 'leave') return false
      // An editor may veto a subsequent native close. Its approved snapshot
      // must not retain old data or authorize a different edit.
      approved = new WeakRef(snapshot)
      return true
    }
    return false
  }

  function onExit(event: Event) {
    if (approved?.deref() === current()) return
    if (approved || closeUnavailable) event.preventDefault()
    approved = undefined
    void flush()
  }

  function schedule() {
    window.clearTimeout(timer)
    timer = window.setTimeout(flush, 180)
  }
  const unsubscribe = subscribe(schedule)
  schedule()
  void desktop?.monitorClose?.(checkClose).catch(() => {
    if (stopped) return
    closeUnavailable = true
    report('close-unavailable')
  })
  window.addEventListener('pagehide', onExit)
  window.addEventListener('beforeunload', onExit)
  return () => {
    stopped = true
    unsubscribe()
    window.clearTimeout(timer)
    void desktop?.monitorClose?.(null).catch(() => {})
    window.removeEventListener('pagehide', onExit)
    window.removeEventListener('beforeunload', onExit)
  }
}
