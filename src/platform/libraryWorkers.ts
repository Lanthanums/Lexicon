import { readThresholdSuggestion, type ThresholdRequest } from '../lib/learn'
import { reclusterRequest, type ClusterPreview } from '../lib/libraryEdits'
import { chooseSnapshot } from '../lib/state'

/** One request per worker. A rejected post, a failed decode and cancellation all release it. */
async function request<T>(open: () => Worker, input: unknown, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted()
  const worker = open()
  let cancel: (() => void) | undefined
  try {
    return await new Promise<T>((resolve, reject) => {
      if (signal) {
        cancel = () => reject(signal.reason)
        signal.addEventListener('abort', cancel, { once: true })
      }
      worker.onmessage = event => resolve(event.data)
      worker.onerror = worker.onmessageerror = reject
      worker.postMessage(input)
    })
  } finally {
    if (cancel) signal?.removeEventListener('abort', cancel)
    worker.terminate()
  }
}

// Boot cannot continue until this job settles. A stalled worker must fall back
// to local decoding, even if it never signals an error.
const STARTUP_DECODE_TIMEOUT_MS = 30_000

export async function restoreSnapshot(mirror: string | null | undefined, disk: string | null) {
  if (typeof Worker !== 'undefined' && (mirror || disk)) {
    try {
      return await request<ReturnType<typeof chooseSnapshot>>(
        () => new Worker(new URL('./snapshot.worker.ts', import.meta.url), { type: 'module' }),
        [mirror, mirror === disk ? null : disk] satisfies Parameters<typeof chooseSnapshot>,
        AbortSignal.timeout(STARTUP_DECODE_TIMEOUT_MS),
      )
    } catch { /* A browser may block workers. Use the same decoder on the main thread. */ }
  }
  return chooseSnapshot(mirror, disk)
}

export function learnThreshold(input: ThresholdRequest, signal: AbortSignal) {
  return request<unknown>(
    () => new Worker(new URL('./threshold.worker.ts', import.meta.url), { type: 'module' }),
    input, signal,
  ).then(readThresholdSuggestion)
}

export function previewClusters(preview: ClusterPreview, signal: AbortSignal) {
  return request<string[][]>(
    () => new Worker(new URL('./recluster.worker.ts', import.meta.url), { type: 'module' }),
    reclusterRequest(preview), signal,
  )
}
