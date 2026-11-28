import type { LibraryState } from '../types'
import snapshotLimits from '../../shared/snapshot-limits.json'
import { EMPTY } from '../lib/libraryDefaults'
import { migrateLibrary, normalizeState } from '../lib/state'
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

export function decodeLibrary(raw: string) {
  const data = JSON.parse(raw) as { snapshotAt?: unknown }
  const state = migrateLibrary(normalizeState(data, EMPTY))
  const at = data.snapshotAt
  const snapshotAt = typeof at === 'number' && Number.isSafeInteger(at) && at > 0 ? at : 0
  return { state, snapshotAt }
}

function tryDecode(raw: string | null | undefined) {
  if (!raw) return undefined
  try { return decodeLibrary(raw) } catch { return undefined }
}

export function createLibrarySnapshots(storage: () => BrowserStorage, desktop: () => SnapshotFiles | undefined) {
  // null means a key is absent; undefined means browser storage was inaccessible.
  function readBrowser(key: string) {
    try { return storage().getItem(key) } catch { return undefined }
  }

  async function load(): Promise<LibraryBootstrap> {
    const mirror = readBrowser(STORAGE_KEY)
    const disk = await desktop()?.loadSnapshot().catch(() => null) ?? null
    const browserCopy = tryDecode(mirror)
    const diskCopy = mirror === disk ? browserCopy : tryDecode(disk)
    const chosen = diskCopy && (!browserCopy || diskCopy.snapshotAt > browserCopy.snapshotAt)
      ? diskCopy : browserCopy
    if (chosen) return { ...chosen, preserveUnreadable: false, warnUnreadable: false }

    if (mirror) {
      try { storage().setItem(UNREADABLE_KEY, mirror) } catch { /* keep the original in place */ }
    }
    const preserveUnreadable = mirror != null || disk !== null
    return { state: EMPTY, snapshotAt: 0, preserveUnreadable, warnUnreadable: preserveUnreadable || mirror === undefined }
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
