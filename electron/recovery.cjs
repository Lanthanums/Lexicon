const path = require('node:path')
const fs = require('node:fs/promises')
const { randomUUID, createHash } = require('node:crypto')

const digest = bytes => bytes === null ? null : createHash('sha256').update(bytes).digest('hex')

// The immutable dated file already contains the new copy. Only the previous
// head needs a temporary payload. Preserve even a non-UTF8 head byte for byte.
function journal(at, raw, previous) {
  return JSON.stringify({
    version: 1, at, staged: digest(raw), original: digest(previous),
    previous: previous === null ? null : previous.toString('base64'),
  })
}

function readJournal(text) {
  const record = JSON.parse(text)
  if (record?.version !== 1 || !Number.isSafeInteger(record.at) || record.at < 0 ||
      typeof record.staged !== 'string' || (record.previous !== null && typeof record.previous !== 'string')) {
    throw new Error('导入记录格式错误')
  }
  const previous = record.previous === null ? null : Buffer.from(record.previous, 'base64')
  if (digest(previous) !== record.original) throw new Error('导入记录校验失败')
  return { ...record, previous }
}

async function archive(file, bytes) {
  try {
    await fs.writeFile(file, bytes, { flag: 'wx', flush: true })
  } catch (error) {
    // A previous restart may have completed this exact preservation step.
    if (error.code !== 'EEXIST' || !(await fs.readFile(file)).equals(bytes)) throw error
  }
}

async function exists(file) {
  try { await fs.access(file); return true } catch (error) {
    if (error.code === 'ENOENT') return false
    throw error
  }
}

function createRecovery(directory, { readOptional, publish, validate }) {
  const head = path.join(directory, 'before-import-latest.json')
  const pending = path.join(directory, 'before-import-pending.json')
  const dated = at => path.join(directory, 'before-import-' + at + '.json')
  let activeTicket
  let queue = Promise.resolve()

  // Keep reads, decisions, staging and rollback in arrival order.
  function enqueue(operation) {
    const result = queue.then(operation)
    queue = result.then(() => {}, () => {})
    return result
  }

  async function stage(raw) {
    validate(raw)
    await fs.mkdir(directory, { recursive: true })
    if (await exists(pending)) return null
    const at = Date.now()
    const previous = await readOptional(head)
    await fs.writeFile(dated(at), raw, { flag: 'wx', flush: true })
    await publish(pending, journal(at, raw, previous))
    await publish(head, raw)
    activeTicket = randomUUID()
    return activeTicket
  }

  async function inspect(text) {
    const record = readJournal(text)
    if (digest(await fs.readFile(dated(record.at))) !== record.staged) throw new Error('导入副本校验失败')
    return record
  }

  async function decide(text, record, keep, restarting) {
    // Recheck after the prompt. Never overwrite a third party's newer head.
    if (await readOptional(pending, 'utf8') !== text) throw new Error('导入记录已改变')
    const current = digest(await readOptional(head))
    const changed = current !== record.staged && current !== record.original
    if (record.previous && (changed || (restarting && keep && current !== record.original))) {
      await archive(path.join(directory, 'before-import-preserved-' + record.at + '.json'), record.previous)
    }
    if (!keep && current === record.staged && current !== record.original) {
      if (record.previous === null) await fs.unlink(head)
      else await publish(head, record.previous)
    }
    await fs.unlink(pending)
    if (changed) return 'changed'
    return keep && current === record.staged ? 'kept' : 'restored'
  }

  async function finish({ ticket, keep }) {
    if (!activeTicket || ticket !== activeTicket || typeof keep !== 'boolean') throw new Error('恢复副本请求已失效')
    activeTicket = undefined
    const text = await fs.readFile(pending, 'utf8')
    const result = await decide(text, await inspect(text), keep, false)
    if (result === 'changed' || (keep && result !== 'kept')) throw new Error('恢复副本已被其他操作更改')
  }

  async function resume(mirror, choose) {
    // Normal startup must not read or send the entire recovery mirror.
    if (mirror === undefined) return (await exists(pending)) ? 'inspect' : null
    const text = await readOptional(pending, 'utf8')
    if (text === null) return null
    activeTicket = undefined
    const record = await inspect(text)
    const current = digest(await readOptional(head))
    // An interrupted promotion did not change the head, or someone else changed it.
    if (current !== record.staged) return decide(text, record, false, true)
    // A nonempty mirror records the renderer's synchronous commit. A missing
    // mirror is inconclusive because a full browser store falls back to disk.
    const evidence = typeof mirror === 'string' ? digest(mirror) : null
    if (!record.previous || evidence === record.staged || record.original === record.staged) {
      return decide(text, record, true, true)
    }
    if (evidence === record.original) return decide(text, record, false, true)
    const choice = await choose()
    if (choice !== 'keep' && choice !== 'restore') return 'pending'
    return decide(text, record, choice === 'keep', true)
  }

  return {
    saveBeforeImport: raw => enqueue(() => stage(raw)),
    finishBeforeImport: request => enqueue(() => finish(request)),
    resumeBeforeImport: (mirror, choose) => enqueue(() => resume(mirror, choose)),
    loadBeforeImport: () => enqueue(() => readOptional(head, 'utf8')),
    hasBeforeImport: () => enqueue(() => exists(head)),
    settled: () => queue,
  }
}

module.exports = { createRecovery }
