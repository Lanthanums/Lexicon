import type { LibrarySnapshot, LibraryState } from '../types'
import snapshotLimits from '../../shared/snapshot-limits.json'
import { libraryDocument } from '../lib/state'
import { emptyLibrary } from '../lib/libraryDefaults'
import { restoreSnapshot } from './libraryWorkers'
import { getDesktopBridge } from './desktop'

const STORAGE_KEY = 'lexicon-state-v1'
const BEFORE_IMPORT_KEY = 'lexicon-before-import'
const UNREADABLE_KEY = 'lexicon-unreadable-original'
export const SNAPSHOT_LIMIT_MIB = snapshotLimits.maxBytes / (1024 * 1024)

export type SaveFailure = 'backup-failed' | 'storage-failed'

type BrowserStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
type SnapshotFiles = Pick<NonNullable<ReturnType<typeof getDesktopBridge>>,
  'loadSnapshot' | 'saveSnapshot' | 'saveBeforeImport' | 'finishBeforeImport' | 'hasBeforeImport' | 'loadBeforeImport'>

export interface LibraryBootstrap {
  state: LibraryState
  snapshotAt: number
  /** Do not write an untouched fallback over a copy we could not inspect. */
  readIssue?: 'unreadable' | 'desktop-unavailable' | 'browser-unavailable'
}

export function createLibrarySnapshots(storage: () => BrowserStorage, desktop: () => SnapshotFiles | undefined) {
  // Both stores distinguish a missing copy (null) from an inaccessible one (undefined).
  function readBrowser(key: string) {
    try { return storage().getItem(key) } catch { return undefined }
  }

  async function load(onRead?: () => void): Promise<LibraryBootstrap> {
    const pending = desktop()?.loadSnapshot().catch(() => undefined) ?? null
    const mirror = readBrowser(STORAGE_KEY)
    const disk = await pending
    onRead?.()
    const chosen = await restoreSnapshot(mirror, disk ?? null)
    if (chosen) {
      if (disk === undefined) return { ...chosen, readIssue: 'desktop-unavailable' }
      if (mirror === undefined) return { ...chosen, readIssue: 'browser-unavailable' }
      return chosen
    }

    if (mirror) {
      try { storage().setItem(UNREADABLE_KEY, mirror) } catch { /* keep the original in place */ }
    }
    const fresh = mirror === null && disk === null
    return { state: emptyLibrary(), snapshotAt: 0, readIssue: fresh ? undefined : 'unreadable' }
  }

  async function save(state: LibrarySnapshot, snapshotAt: number): Promise<'saved' | SaveFailure> {
    const raw = JSON.stringify({ ...libraryDocument(state), snapshotAt })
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
    // Leave space for the timestamp and its property name on disk.
    return !desktop() || new Blob([JSON.stringify(libraryDocument(state))]).size <= snapshotLimits.maxBytes - snapshotLimits.snapshotTimestampReserveBytes
  }

  // Disk promotion may yield. Retain its rollback ticket and leave the browser
  // copy alone until the session can publish in the same turn as commit().
  async function prepareBeforeImport(state: LibrarySnapshot) {
    const raw = JSON.stringify(libraryDocument(state))
    const files = desktop()
    let savedToDisk = false
    if (files) {
      try { await files.saveBeforeImport(raw); savedToDisk = true }
      catch { /* the browser copy can still serve as recovery */ }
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
        // The acknowledgement only releases the buffer. The disk copy is already durable.
        void finish(true).catch(() => {})
        return true
      },
      rollback: () => finish(false),
    }
  }

  async function hasBeforeImport() {
    return !!readBrowser(BEFORE_IMPORT_KEY) || (await desktop()?.hasBeforeImport().catch(() => false) ?? false)
  }

  async function loadBeforeImport() {
    const mirror = readBrowser(BEFORE_IMPORT_KEY)
    if (mirror != null) return mirror
    const disk = await desktop()?.loadBeforeImport() ?? null
    if (disk === null && mirror === undefined) throw new Error('无法读取恢复副本')
    return disk
  }

  return { load, save, importFits, prepareBeforeImport, hasBeforeImport, loadBeforeImport }
}

// User downloads are portable, human-readable JSON without the automatic save timestamp.
export function downloadBackup(state: LibrarySnapshot, selection: 'portable' | 'private' | 'archive') {
  const archive = selection === 'archive'
  const data = archive ? state.relationArchive : libraryDocument(state, selection)
  if (!data) return
  const file = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(file)
  try {
    const link = document.createElement('a')
    link.href = url
    const prefix = selection === 'private' ? 'lexicon-private' : 'lexicon-backup'
    link.download = archive ? 'lexicon-relation-archive.json' : `${prefix}-${new Date().toISOString().slice(0, 10)}.json`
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
  bootstrap: Pick<LibraryBootstrap, 'snapshotAt' | 'readIssue'>,
  { getCurrentState: current, librarySignal: initialLibrary }: {
    getCurrentState(): LibrarySnapshot
    readonly librarySignal: AbortSignal
  },
  subscribe: (changed: () => void) => () => void,
  report: (failure: SaveFailure) => void,
) {
  let latestAt = bootstrap.snapshotAt
  let fallback = bootstrap.readIssue ? current() : undefined
  let last = fallback
  let timer: number
  let stopped = false

  async function flush() {
    const snapshot = current()
    if (last === snapshot) return
    last = snapshot
    // Saving a draft can publish an identical copy. Compare only while recovering
    // from a read failure. Import, restore and reset explicitly replace the library.
    if (fallback) {
      if (!initialLibrary.aborted && JSON.stringify(snapshot) === JSON.stringify(fallback)) return
      fallback = undefined
    }
    // The decoder treats unsafe integers as undated. At the limit preserve the existing tie rule.
    latestAt = Math.min(Number.MAX_SAFE_INTEGER, Math.max(Date.now(), latestAt + 1))
    const result = await save(snapshot, latestAt)
    if (stopped || last !== snapshot || result === 'saved') return
    // Retry at the next save opportunity. Repeated failures never schedule their own timer.
    last = undefined
    report(result)
  }

  function schedule() {
    window.clearTimeout(timer)
    timer = window.setTimeout(flush, 180)
  }
  const unsubscribe = subscribe(schedule)
  schedule()
  window.addEventListener('pagehide', flush)
  window.addEventListener('beforeunload', flush)
  return () => {
    stopped = true
    unsubscribe()
    window.clearTimeout(timer)
    window.removeEventListener('pagehide', flush)
    window.removeEventListener('beforeunload', flush)
  }
}
