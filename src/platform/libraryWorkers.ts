import { readThresholdSuggestion, type ThresholdRequest } from '../lib/learn'
import { inspectClusters, reclusterRequest, type ClusterSource } from '../lib/libraryEdits'
import { chooseSnapshot, isDecodedSnapshot } from '../lib/state'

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

export async function restoreSnapshot(mirror: string | null | undefined, disk: string | null): Promise<ReturnType<typeof chooseSnapshot>> {
  if (typeof Worker !== 'undefined' && (mirror || disk)) {
    try {
      const reply = await request(
        () => new Worker(new URL('./snapshot.worker.ts', import.meta.url), { type: 'module' }),
        [mirror, mirror === disk ? null : disk] satisfies Parameters<typeof chooseSnapshot>,
        AbortSignal.timeout(STARTUP_DECODE_TIMEOUT_MS),
      )
      if (reply === 'unreadable') return undefined
      if (isDecodedSnapshot(reply)) {
        const { state, snapshotAt, snapshotRevision, damaged, alternative } = reply
        return { state, snapshotAt, snapshotRevision, damaged, alternative }
      }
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
