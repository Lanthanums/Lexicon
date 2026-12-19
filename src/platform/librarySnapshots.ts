import type { LibraryState } from '../types'
import snapshotLimits from '../../shared/snapshot-limits.json'
import { emptyLibrary } from '../lib/libraryDefaults'
import { chooseSnapshot } from './decodeSnapshot'
export { decodeLibrary } from './decodeSnapshot'
import { getDesktopBridge } from './desktop'

const STORAGE_KEY = 'lexicon-state-v1'
const BEFORE_IMPORT_KEY = 'lexicon-before-import'
const UNREADABLE_KEY = 'lexicon-unreadable-original'
export const SNAPSHOT_LIMIT_MIB = snapshotLimits.maxBytes / (1024 * 1024)

type BrowserStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
type SnapshotFiles = Pick<NonNullable<Window['lexicon']>,
  'loadSnapshot' | 'saveSnapshot' | 'saveBeforeImport' | 'hasBeforeImport' | 'loadBeforeImport'>

export interface LibraryBootstrap {
  state: LibraryState
  snapshotAt: number
  preserveUnreadable: boolean
  warnUnreadable: boolean
}

async function restore(mirror: string | null | undefined, disk: string | null) {
  // Keep parsing off the UI thread. The fallback uses the same validation,
  // migrations and timestamp tie-breaker as the worker.
  if (typeof Worker !== 'undefined' && (mirror || disk)) {
    let worker: Worker | undefined
    try {
      worker = new Worker(new URL('./snapshot.worker.ts', import.meta.url), { type: 'module' })
      const decoder = worker
      return await new Promise<ReturnType<typeof chooseSnapshot>>((resolve, reject) => {
        decoder.onmessage = event => resolve(event.data)
        decoder.onerror = decoder.onmessageerror = reject
        decoder.postMessage({ mirror, disk: mirror === disk ? null : disk })
      })
    } catch { /* A browser may block worker creation. Recover locally. */ }
    finally { worker?.terminate() }
  }
  return chooseSnapshot(mirror, disk)
}

export function createLibrarySnapshots(storage: () => BrowserStorage, desktop: () => SnapshotFiles | undefined) {
  // null means a key is absent; undefined means browser storage was inaccessible.
  function readBrowser(key: string) {
    try { return storage().getItem(key) } catch { return undefined }
  }

  async function load(onRead?: () => void): Promise<LibraryBootstrap> {
    const pending = desktop()?.loadSnapshot().catch(() => null)
    const mirror = readBrowser(STORAGE_KEY)
    const disk = await pending ?? null
    onRead?.()
    const chosen = await restore(mirror, disk)
    if (chosen) return { ...chosen, preserveUnreadable: false, warnUnreadable: false }

    if (mirror) {
      try { storage().setItem(UNREADABLE_KEY, mirror) } catch { /* keep the original in place */ }
    }
    const preserveUnreadable = mirror != null || disk !== null
    return { state: emptyLibrary(), snapshotAt: 0, preserveUnreadable, warnUnreadable: preserveUnreadable || mirror === undefined }
  }

  async function save(state: LibraryState, snapshotAt: number) {
    const raw = JSON.stringify({ ...state, snapshotAt })
    let mirrored = false
    try {
      storage().setItem(STORAGE_KEY, raw)
      mirrored = true
    } catch { /* the desktop snapshot can hold larger libraries */ }
    const files = desktop()
    if (!files) return mirrored ? 'saved' : 'browser-failed'
    try {
      await files.saveSnapshot(raw)
      return 'saved'
    } catch {
      return mirrored ? 'backup-failed' : 'desktop-failed'
    }
  }

  function importFits(state: LibraryState) {
    // Leave space for the timestamp and its property name on disk.
    return !desktop() || new Blob([JSON.stringify(state)]).size <= snapshotLimits.maxBytes - snapshotLimits.snapshotTimestampReserveBytes
  }

  async function saveBeforeImport(state: LibraryState, stillCurrent: () => boolean) {
    const raw = JSON.stringify(state)
    const files = desktop()
    let savedToDisk = false
    if (files) {
      try { await files.saveBeforeImport(raw); savedToDisk = true }
      catch { /* the browser copy can still serve as recovery */ }
    }
    if (!stillCurrent()) return 'stale'
    try { storage().setItem(BEFORE_IMPORT_KEY, raw) }
    catch {
      if (!savedToDisk) return 'failed'
      storage().removeItem(BEFORE_IMPORT_KEY)
    }
    return 'saved'
  }

  async function hasBeforeImport() {
    return !!readBrowser(BEFORE_IMPORT_KEY) || (await desktop()?.hasBeforeImport().catch(() => false) ?? false)
  }

  async function loadBeforeImport() {
    return readBrowser(BEFORE_IMPORT_KEY) ?? await desktop()?.loadBeforeImport().catch(() => null) ?? null
  }

  return { load, save, importFits, saveBeforeImport, hasBeforeImport, loadBeforeImport }
}

export const librarySnapshots = createLibrarySnapshots(() => window.localStorage, getDesktopBridge)
