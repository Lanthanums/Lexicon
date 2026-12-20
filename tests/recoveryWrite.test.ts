import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile, readdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { emptyLibrary } from '../src/lib/libraryDefaults'
import { createLibrarySnapshots } from '../src/platform/librarySnapshots'
import { createLibrarySession } from '../src/store/librarySession'

const { createSnapshotStore } = createRequire(import.meta.url)('../electron/snapshot.cjs')

const feedback = {
  undone: () => assert.fail(), undoFailed: () => assert.fail(), applied: () => assert.fail(),
}

for (const desktop of [false, true]) {
  test(`an edit before publication keeps the previous ${desktop ? 'desktop and browser' : 'browser'} recovery copy`, async () => {
    const previous = JSON.stringify({ ...emptyLibrary(), note: 'previous' })
    let mirror = previous
    let disk = previous
    const snapshots = createLibrarySnapshots(() => ({
      getItem: () => mirror,
      setItem: (_, value) => { mirror = value },
      removeItem: () => assert.fail(),
    }), () => desktop ? {
      saveBeforeImport: async raw => { disk = raw },
      finishBeforeImport: async keep => { if (!keep) disk = previous },
      hasBeforeImport: async () => true,
      loadBeforeImport: async () => disk,
      loadSnapshot: async () => null,
      saveSnapshot: async () => assert.fail(),
    } : undefined)
    const { actions } = createLibrarySession(emptyLibrary(), feedback, snapshots)
    const operation = actions.replaceLibrary({ operation: 'import', text: JSON.stringify(emptyLibrary()) })
    // The disk write may already have resolved in the same task. The session has not published yet.
    if (desktop) await Promise.resolve()
    actions.setThreshold(.82)
    assert.equal(await operation, 'stale')
    assert.equal(actions.getCurrentState().settings.threshold, .82)
    assert.equal(mirror, previous)
    assert.equal(disk, previous)
  })
}

test('a blocked browser recovery key cancels disk promotion and reports rollback failures', async () => {
  let failRollback = false
  const decisions: boolean[] = []
  const snapshots = createLibrarySnapshots(() => ({
    getItem: () => null,
    setItem: () => { throw Error('storage full') },
    removeItem: () => { throw Error('cannot remove stale mirror') },
  }), () => ({
    saveBeforeImport: async () => {},
    finishBeforeImport: async keep => {
      decisions.push(keep)
      if (failRollback) throw Error('disk locked')
    },
    loadBeforeImport: async () => null,
    hasBeforeImport: async () => true,
    saveSnapshot: async () => assert.fail(),
    loadSnapshot: async () => null,
  }))
  const { actions } = createLibrarySession(emptyLibrary(), feedback, snapshots)
  const initial = actions.getCurrentState()
  const attempt = () => actions.replaceLibrary({ operation: 'import', text: JSON.stringify(emptyLibrary()) })
  assert.equal(await attempt(), 'recovery-failed')
  failRollback = true
  assert.equal(await attempt(), 'rollback-failed')
  assert.deepEqual(decisions, [false, false])
  assert.equal(actions.getCurrentState(), initial)
})

for (const when of ['during disk promotion', 'after the disk promise settles']) {
  test(`edits ${when} keep the previous recovery head across restart`, async t => {
    const dir = await mkdtemp(path.join(tmpdir(), 'lexicon-recovery-'))
    t.after(() => rm(dir, { recursive: true, force: true }))
    let timestamp = Date.now()
    t.mock.method(Date, 'now', () => timestamp++)
    const store = createSnapshotStore(dir)
    const previous = JSON.stringify({ ...emptyLibrary(), note: 'previous' })
    const head = path.join(dir, 'backups', 'before-import-latest.json')
    await store.save(previous)
    await writeFile(head, previous)
    const memory = new Map<string, string>()
    let ticket: string
    const disk = {
      ...store,
      saveBeforeImport: async (raw: string) => {
        ticket = await store.saveBeforeImport(raw)
        if (when === 'during disk promotion') actions.setThreshold(.9)
        else queueMicrotask(() => queueMicrotask(() => actions.setThreshold(.9)))
      },
      finishBeforeImport: (keep: boolean) => store.finishBeforeImport({ ticket, keep }),
    }
    const snapshots = createLibrarySnapshots(() => ({
      getItem: key => memory.get(key) ?? null,
      setItem: (key, value) => { memory.set(key, value) },
      removeItem: key => { memory.delete(key) },
    }), () => disk)
    const { actions } = createLibrarySession(emptyLibrary(), feedback, snapshots)
    const result = await actions.replaceLibrary({ operation: 'restore' })
    assert.equal(result, 'stale')
    assert.equal(actions.getCurrentState().settings.threshold, .9)
    assert.equal(memory.size, 0)
    assert.equal(await createSnapshotStore(dir).loadBeforeImport(), previous)
    assert.equal(await readFile(head, 'utf8'), previous)
    const archives = await readdir(path.dirname(head))
    assert.equal(archives.filter(name => /^before-import-\d+\.json$/.test(name)).length, 1)
  })
}

test('rollback is scoped to one pending write and never removes an externally changed head', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'lexicon-rollback-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  let timestamp = Date.now()
  t.mock.method(Date, 'now', () => timestamp++)
  const store = createSnapshotStore(dir)
  const raw = JSON.stringify(emptyLibrary())
  const ticket = await store.saveBeforeImport(raw)
  await assert.rejects(store.finishBeforeImport({ ticket: 'wrong', keep: false }), /失效/)
  await assert.rejects(store.finishBeforeImport({ ticket, keep: 'false' }), /失效/)
  assert.equal(await store.loadBeforeImport(), raw)
  await store.finishBeforeImport({ ticket, keep: false })
  assert.equal(await store.hasBeforeImport(), false)
  await assert.rejects(store.finishBeforeImport({ ticket, keep: false }), /失效/)
  const next = await store.saveBeforeImport(raw)
  await writeFile(path.join(dir, 'backups', 'before-import-latest.json'), 'external copy')
  await assert.rejects(store.finishBeforeImport({ ticket: next, keep: false }), /其他操作/)
  assert.equal(await store.loadBeforeImport(), 'external copy')
  const accepted = await store.saveBeforeImport(raw)
  await store.finishBeforeImport({ ticket: accepted, keep: true })
  await assert.rejects(store.finishBeforeImport({ ticket: accepted, keep: false }), /失效/)
  assert.equal(await store.loadBeforeImport(), raw)
})

test('recovery distinguishes missing, unreadable and malformed files without replacing the library', async t => {
  const profile = await mkdtemp(path.join(tmpdir(), 'lexicon-recovery-read-'))
  t.after(() => rm(profile, { recursive: true, force: true }))
  const store = createSnapshotStore(profile)
  let mirror: string | null = null
  const snapshots = createLibrarySnapshots(() => ({
    getItem: () => mirror,
    setItem: () => assert.fail('must not replace the recovery copy'),
    removeItem: () => assert.fail('must not drop the recovery copy'),
  }), () => store)
  const { actions } = createLibrarySession(emptyLibrary(), feedback, snapshots)
  const initial = actions.getCurrentState()
  const restore = () => actions.replaceLibrary({ operation: 'restore' })
  assert.equal(await restore(), 'missing')
  await mkdir(path.join(profile, 'backups', 'before-import-latest.json'), { recursive: true })
  await assert.rejects(store.loadBeforeImport(), { message: '无法读取词库文件' })
  assert.equal(await restore(), 'read-failed')
  mirror = '{invalid'
  assert.equal(await restore(), 'invalid')
  assert.equal(actions.getCurrentState(), initial)
  assert.deepEqual(await readdir(path.join(profile, 'backups')), ['before-import-latest.json'])
})
