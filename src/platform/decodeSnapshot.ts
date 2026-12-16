import { EMPTY } from '../lib/libraryDefaults'
import { migrateLibrary, normalizeState } from '../lib/state'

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

export function chooseSnapshot(mirror: string | null | undefined, disk: string | null) {
  const browserCopy = tryDecode(mirror)
  const diskCopy = mirror === disk ? browserCopy : tryDecode(disk)
  return diskCopy && (!browserCopy || diskCopy.snapshotAt > browserCopy.snapshotAt)
    ? diskCopy : browserCopy
}
