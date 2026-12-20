const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { maxBytes: snapshotMaxBytes } = require('../shared/snapshot-limits.json')
const fs = require('node:fs/promises')

// Antivirus, indexers and sync clients can hold the destination open for a moment.
const TRANSIENT = new Set(['EPERM', 'EACCES', 'EBUSY'])
const RETRY_DELAYS = [40, 120, 300]
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

// Some Windows file systems reject rename even within the same directory.
// Keep the staged snapshot until the cross-device copy has succeeded.
async function replaceSnapshot(staged, destination, io = fs, wait = pause) {
  for (let attempt = 0; ; attempt++) {
    try {
      await io.rename(staged, destination)
      return
    } catch (error) {
      if (TRANSIENT.has(error.code) && attempt < RETRY_DELAYS.length) {
        await wait(RETRY_DELAYS[attempt])
        continue
      }
      if (error.code !== 'EXDEV') throw error
      await io.copyFile(staged, destination)
      await io.unlink(staged).catch(() => {})
      return
    }
  }
}

/**
 * Serialises snapshot writes and skips intermediate states: while one write runs,
 * only the newest pending snapshot is kept. Every caller resolves once a snapshot
 * at least as new as its own is on disk.
 */
function createSnapshotWriter(write) {
  let running = false
  let pending

  async function drain() {
    running = true
    while (pending) {
      const job = pending
      pending = undefined
      try {
        await write(job.raw)
        job.resolve()
      } catch (error) {
        job.reject(error)
      }
    }
    running = false
  }

  return raw => {
    if (pending) {
      pending.raw = raw
      return pending.promise
    }
    const job = { raw, ...Promise.withResolvers() }
    pending = job
    if (!running) void drain()
    return job.promise
  }
}

function validSnapshot(raw) {
  if (typeof raw !== 'string' || Buffer.byteLength(raw) > snapshotMaxBytes) throw new Error('词库文件过大或格式错误')
  const state = JSON.parse(raw)
  if (!state || !state.words || !state.groups || typeof state.words !== 'object' || Array.isArray(state.words) || typeof state.groups !== 'object' || Array.isArray(state.groups)) throw new Error('词库文件格式错误')
  return state
}

// Only absence is a fresh profile. Access errors must not authorize a startup write.
async function readOptional(file, encoding) {
  try {
    return await fs.readFile(file, encoding)
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw new Error('无法读取词库文件')
  }
}

/** One store per desktop profile. The daily archive keeps its first write,
 * while pre-import archives are exclusive and never coalesced. */
function createSnapshotStore(profile) {
  const directory = path.join(profile, 'backups')
  const latest = path.join(directory, 'latest.json')
  const recovery = path.join(directory, 'before-import-latest.json')
  let latestWrite = Promise.resolve()
  let recoveryQueue = Promise.resolve()
  let pendingRecovery

  // Keep incoming reads in order with staging and rollback. The queue retains neither
  // a returned file nor a rejection that could block the next operation.
  function enqueueRecovery(operation) {
    const result = recoveryQueue.then(operation)
    recoveryQueue = result.then(() => {}, () => {})
    return result
  }

  async function publish(file, raw) {
    const staged = file + '.tmp'
    await fs.writeFile(staged, raw, 'utf8')
    await replaceSnapshot(staged, file)
  }

  const write = createSnapshotWriter(async raw => {
    await fs.mkdir(directory, { recursive: true })
    const day = new Date().toLocaleDateString('sv-SE')
    try {
      await fs.writeFile(path.join(directory, day + '.json'), raw, { flag: 'wx' })
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
    await publish(latest, raw)
  })

  function save(raw) {
    validSnapshot(raw)
    const result = write(raw)
    // IPC reports the failure. Reads and shutdown wait for the write to settle either way.
    latestWrite = result.catch(() => {})
    return result
  }

  // Keep the previous head only until the originating renderer has checked its
  // snapshot. Dated archives are independent and remain available on either outcome.
  async function saveBeforeImport(raw) {
    validSnapshot(raw)
    await fs.mkdir(directory, { recursive: true })
    const dated = path.join(directory, 'before-import-' + Date.now() + '.json')
    const previous = await readOptional(recovery)
    await fs.writeFile(dated, raw, { encoding: 'utf8', flag: 'wx' })
    await publish(recovery, raw)
    pendingRecovery = { ticket: randomUUID(), previous, raw }
    return pendingRecovery.ticket
  }

  async function finishBeforeImport({ ticket, keep }) {
    if (!pendingRecovery || ticket !== pendingRecovery.ticket || typeof keep !== 'boolean') {
      throw new Error('恢复副本请求已失效')
    }
    const { previous, raw } = pendingRecovery
    pendingRecovery = undefined
    if (keep) return
    if (await fs.readFile(recovery, 'utf8') !== raw) throw new Error('恢复副本已被其他操作更改')
    if (previous === null) await fs.unlink(recovery)
    else await publish(recovery, previous)
  }

  return {
    save,
    saveBeforeImport: raw => enqueueRecovery(() => saveBeforeImport(raw)),
    finishBeforeImport: request => enqueueRecovery(() => finishBeforeImport(request)),
    settled: () => Promise.all([latestWrite, recoveryQueue]),
    // A renderer reload can overtake its own exit save, especially when the mirror is full.
    load: () => latestWrite.then(() => readOptional(latest, 'utf8')),
    loadBeforeImport: () => enqueueRecovery(() => readOptional(recovery, 'utf8')),
    hasBeforeImport: () => enqueueRecovery(async () => {
      try { await fs.access(recovery); return true } catch { return false }
    }),
  }
}

module.exports = { replaceSnapshot, createSnapshotWriter, createSnapshotStore }
