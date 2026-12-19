const path = require('node:path')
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
  let running = null
  let pending = null
  function drain() {
    const job = pending
    pending = null
    running = write(job.raw).then(() => job.resolve(), error => job.reject(error)).finally(() => {
      running = null
      if (pending) drain()
    })
  }
  return raw => {
    if (pending) {
      const replaced = pending
      pending = { raw, waiters: replaced.waiters }
    } else pending = { raw, waiters: [] }
    const job = pending
    const done = new Promise((resolve, reject) => job.waiters.push({ resolve, reject }))
    job.resolve = () => job.waiters.forEach(waiter => waiter.resolve())
    job.reject = error => job.waiters.forEach(waiter => waiter.reject(error))
    if (!running) drain()
    return done
  }
}

function validSnapshot(raw) {
  if (typeof raw !== 'string' || Buffer.byteLength(raw) > snapshotMaxBytes) throw new Error('词库文件过大或格式错误')
  const state = JSON.parse(raw)
  if (!state || !state.words || !state.groups || typeof state.words !== 'object' || Array.isArray(state.words) || typeof state.groups !== 'object' || Array.isArray(state.groups)) throw new Error('词库文件格式错误')
  return state
}

/** One store per desktop profile. The daily archive keeps its first write,
 * while pre-import archives are exclusive and never coalesced. */
function createSnapshotStore(profile) {
  const directory = path.join(profile, 'backups')
  const latest = path.join(directory, 'latest.json')
  const recovery = path.join(directory, 'before-import-latest.json')
  let settled = Promise.resolve()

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
    // IPC reports the failure. Shutdown waits for settlement even on failure.
    settled = result.catch(() => {})
    return result
  }

  async function saveBeforeImport(raw) {
    validSnapshot(raw)
    await fs.mkdir(directory, { recursive: true })
    const dated = path.join(directory, 'before-import-' + Date.now() + '.json')
    await fs.writeFile(dated, raw, { encoding: 'utf8', flag: 'wx' })
    await publish(recovery, raw)
  }

  const read = file => fs.readFile(file, 'utf8').catch(() => null)
  return {
    save, saveBeforeImport, settled: () => settled,
    load: () => read(latest),
    loadBeforeImport: () => read(recovery),
    async hasBeforeImport() {
      try { await fs.access(recovery); return true } catch { return false }
    },
  }
}

module.exports = { replaceSnapshot, createSnapshotWriter, createSnapshotStore }
