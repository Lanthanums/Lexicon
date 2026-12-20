import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const { replaceSnapshot, createSnapshotWriter, createSnapshotStore } = createRequire(import.meta.url)('../electron/snapshot.cjs')
const failure = (code: string) => Object.assign(new Error(code), { code })

test('snapshot replacement prefers atomic rename without copying', async () => {
  const calls: string[] = []
  await replaceSnapshot('staged', 'latest', {
    rename: async (from: string, to: string) => { calls.push(`rename:${from}:${to}`) },
    copyFile: async () => { assert.fail('copy must not run') },
    unlink: async () => { assert.fail('cleanup must not run') },
  })
  assert.deepEqual(calls, ['rename:staged:latest'])
})

test('EXDEV copies the completed snapshot before removing its staged recovery file', async () => {
  const calls: string[] = []
  await replaceSnapshot('staged', 'latest', {
    rename: async () => { throw failure('EXDEV') },
    copyFile: async (from: string, to: string) => { calls.push(`copy:${from}:${to}`) },
    unlink: async (file: string) => { calls.push(`unlink:${file}`) },
  })
  assert.deepEqual(calls, ['copy:staged:latest', 'unlink:staged'])
})

test('other rename failures propagate without replacing the destination', async () => {
  const error = failure('EPERM')
  let attempts = 0
  await assert.rejects(replaceSnapshot('staged', 'latest', {
    rename: async () => { attempts++; throw error },
    copyFile: async () => { assert.fail('unrelated errors must not copy') },
    unlink: async () => { assert.fail('recovery file must remain') },
  }, async () => {}), error)
  assert.equal(attempts, 4)
})

test('a briefly locked destination is retried before the save fails', async () => {
  const calls: string[] = []
  await replaceSnapshot('staged', 'latest', {
    rename: async () => { calls.push('rename'); if (calls.filter(call => call === 'rename').length < 3) throw failure('EBUSY') },
    copyFile: async () => { assert.fail('copy must not run') },
    unlink: async () => { assert.fail('cleanup must not run') },
  }, async (ms: number) => { calls.push('wait:' + ms) })
  assert.deepEqual(calls, ['rename', 'wait:40', 'rename', 'wait:120', 'rename'])
})

test('queued snapshots collapse to the newest one and every caller is told when it is saved', async () => {
  const written: string[] = []
  let release!: () => void
  const writer = createSnapshotWriter(async (raw: string) => {
    written.push(raw)
    if (raw === 'a') await new Promise<void>(resolve => { release = resolve })
  })
  const a = writer('a'), b = writer('b'), c = writer('c')
  await Promise.resolve()
  release()
  await Promise.all([a, b, c])
  assert.deepEqual(written, ['a', 'c'])
  const failing = createSnapshotWriter(async () => { throw failure('ENOSPC') })
  await assert.rejects(failing('x'))
  const recovered: string[] = []
  const writer2 = createSnapshotWriter(async (raw: string) => { recovered.push(raw); if (raw === 'bad') throw failure('ENOSPC') })
  await assert.rejects(writer2('bad'))
  await writer2('good')
  assert.deepEqual(recovered, ['bad', 'good'])
})

test('superseded callers share a single outcome and a failed batch cannot poison later saves', async () => {
  const calls: string[] = []
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  const writer = createSnapshotWriter(async (raw: string) => {
    calls.push(raw)
    if (raw === 'start') await pending
    if (raw === '999') throw failure('ENOSPC')
  })
  const first = writer('start')
  const batch = Array.from({ length: 1000 }, (_, n) => writer(String(n)))
  const done = Promise.allSettled(batch)
  assert.deepEqual(calls, ['start'])
  release()
  await first
  const results = await done
  assert.ok(results.every(result => result.status === 'rejected' && result.reason.code === 'ENOSPC'))
  await writer('next')
  assert.deepEqual(calls, ['start', '999', 'next'])
  assert.equal(new Set(batch).size, 1)
})

test('copy failure keeps the staged recovery file and reports the save failure', async () => {
  const error = failure('ENOSPC')
  await assert.rejects(replaceSnapshot('staged', 'latest', {
    rename: async () => { throw failure('EXDEV') },
    copyFile: async () => { throw error },
    unlink: async () => { assert.fail('recovery file must remain') },
  }), error)
})

test('desktop store keeps first daily and separate recovery files across restart', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'lexicon-snapshots-'))
  t.after(() => rm(profile, { recursive: true, force: true }))
  const store = createSnapshotStore(profile)
  assert.equal(await store.load(), null)
  assert.equal(await store.hasBeforeImport(), false)
  assert.equal(await store.loadBeforeImport(), null)
  const first = JSON.stringify({ words: {}, groups: {}, note: '中文' })
  const last = JSON.stringify({ words: {}, groups: {}, snapshotAt: 2 })
  await store.save(first)
  const pending = store.save(last)
  await store.settled()
  assert.equal(await store.load(), last)
  await pending
  await store.saveBeforeImport(first)
  const reopened = createSnapshotStore(profile)
  assert.equal(await reopened.hasBeforeImport(), true)
  assert.equal(await reopened.loadBeforeImport(), first)
  assert.equal(await reopened.load(), last)
  const dir = join(profile, 'backups')
  const files = await readdir(dir)
  assert.ok(files.some(name => /^before-import-\d+\.json$/.test(name)))
  assert.ok(!files.some(name => name.endsWith('.tmp')))
  const daily = files.filter(name => /^\d{4}-\d{2}-\d{2}\.json$/.test(name)).sort()
  assert.equal(await readFile(join(dir, daily[0]), 'utf8'), first)
  assert.throws(() => reopened.save('{"words":[],"groups":{}}'), /格式/)
  await assert.rejects(reopened.saveBeforeImport('{}'), /格式/)
  assert.equal(await reopened.loadBeforeImport(), first)
  assert.equal(await reopened.load(), last)
})

test('recovery reads observe the queued save or rollback before them, including after an error', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'lexicon-recovery-queue-'))
  t.after(() => rm(profile, { recursive: true, force: true }))
  let timestamp = 1000
  t.mock.method(Date, 'now', () => ++timestamp)
  const raw = (note: string) => JSON.stringify({ words: {}, groups: {}, note })
  for (const previous of [null, raw('previous')]) {
    const store = createSnapshotStore(profile)
    if (previous) await store.finishBeforeImport({ ticket: await store.saveBeforeImport(previous), keep: true })
    const [ticket, present, saved] = await Promise.all([
      store.saveBeforeImport(raw('staged')), store.hasBeforeImport(), store.loadBeforeImport(),
    ])
    assert.equal(present, true)
    assert.equal(saved, raw('staged'))

    const [prior, , restored, exists] = await Promise.all([
      store.loadBeforeImport(), store.finishBeforeImport({ ticket, keep: false }),
      store.loadBeforeImport(), store.hasBeforeImport(),
    ])
    assert.equal(prior, raw('staged'))
    assert.equal(restored, previous)
    assert.equal(exists, !!previous)
    const invalid = assert.rejects(store.finishBeforeImport({ ticket, keep: true }), /失效/)
    assert.equal(await store.loadBeforeImport(), previous)
    await invalid
  }
})

test('a reloading renderer sees the newest queued desktop save even without a browser mirror', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'lexicon-reload-'))
  t.after(() => rm(profile, { recursive: true, force: true }))
  const store = createSnapshotStore(profile)
  const raw = (snapshotAt: number) => JSON.stringify({ words: {}, groups: {}, snapshotAt })
  await store.save(raw(1))
  const writing = [store.save(raw(2)), store.save(raw(3)), store.save(raw(4))]
  const loading = store.load()
  await Promise.all(writing)
  assert.equal(await loading, raw(4))

  // A failed save still reports its error to the writer. The last durable copy remains readable.
  await mkdir(join(profile, 'backups', 'latest.json.tmp'))
  const failing = assert.rejects(store.save(raw(5)))
  assert.equal(await store.load(), raw(4))
  await failing
})

test('a missing desktop head differs from a head that could not be read', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'lexicon-snapshot-read-'))
  t.after(() => rm(profile, { recursive: true, force: true }))
  const store = createSnapshotStore(profile)
  assert.equal(await store.load(), null)
  await mkdir(join(profile, 'backups', 'latest.json'), { recursive: true })
  await assert.rejects(store.load())
})
