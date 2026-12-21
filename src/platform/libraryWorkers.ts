import { readThresholdSuggestion, type ThresholdRequest } from '../lib/learn'
import { inspectClusters, reclusterRequest, type ClusterSource } from '../lib/libraryEdits'
import { emptyLibrary } from '../lib/libraryDefaults'
import { chooseSnapshot, snapshotTime, type decodeLibrary } from '../lib/state'
import { isRecord } from '../types'

/** One request per worker. A rejected post, a failed decode and cancellation all release it. */
async function request(open: () => Worker, input: unknown, signal: AbortSignal): Promise<unknown> {
  signal.throwIfAborted()
  const worker = open()
  let cancel: (() => void) | undefined
  try {
    return await new Promise<unknown>((resolve, reject) => {
      cancel = () => reject(signal.reason)
      signal.addEventListener('abort', cancel, { once: true })
      worker.onmessage = event => resolve(event.data)
      worker.onerror = worker.onmessageerror = reject
      worker.postMessage(input)
    })
  } finally {
    if (cancel) signal.removeEventListener('abort', cancel)
    worker.terminate()
  }
}

// Boot cannot continue until this job settles. A stalled worker must fall back
// to local decoding, even if it never signals an error.
const STARTUP_DECODE_TIMEOUT_MS = 30_000

// Only for a structured clone from our decoder. It has already validated every row.
// Reject a missing table or an incomplete response without re-reading a large library.
function isDecodedSnapshot(value: unknown): value is ReturnType<typeof decodeLibrary> {
  if (!isRecord(value) || snapshotTime(value.snapshotAt) !== value.snapshotAt) return false
  const { state } = value
  if (!isRecord(state)) return false
  const { settings, learning, relationArchive } = state
  return Object.keys(emptyLibrary()).every(key => isRecord(state[key])) &&
    isRecord(settings) && Array.isArray(settings.dictProviders) &&
    isRecord(learning) && Array.isArray(learning.traces) &&
    (relationArchive === undefined || Array.isArray(relationArchive))
}

export async function restoreSnapshot(mirror: string | null | undefined, disk: string | null) {
  if (typeof Worker !== 'undefined' && (mirror || disk)) {
    try {
      const reply = await request(
        () => new Worker(new URL('./snapshot.worker.ts', import.meta.url), { type: 'module' }),
        [mirror, mirror === disk ? null : disk] satisfies Parameters<typeof chooseSnapshot>,
        AbortSignal.timeout(STARTUP_DECODE_TIMEOUT_MS),
      )
      if (reply === 'unreadable') return undefined
      if (isDecodedSnapshot(reply)) return { state: reply.state, snapshotAt: reply.snapshotAt }
    } catch { /* A browser may block workers. Use the same decoder on the main thread. */ }
  }
  return chooseSnapshot(mirror, disk)
}

export function learnThreshold(input: ThresholdRequest, signal: AbortSignal) {
  return request(
    () => new Worker(new URL('./threshold.worker.ts', import.meta.url), { type: 'module' }),
    input, signal,
  ).then(readThresholdSuggestion)
}

export async function previewClusters(source: ClusterSource, signal: AbortSignal) {
  const clusters = await request(
    () => new Worker(new URL('./recluster.worker.ts', import.meta.url), { type: 'module' }),
    reclusterRequest(source), signal,
  )
  return inspectClusters(source, clusters)
}
