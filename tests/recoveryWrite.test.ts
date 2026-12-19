import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile, readdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { emptyLibrary } from '../src/lib/libraryDefaults'
import { createLibrarySnapshots } from '../src/platform/librarySnapshots'
import { createLibrarySession } from '../src/store/librarySession'

const { createSnapshotStore } = createRequire(import.meta.url)('../electron/snapshot.cjs')

test('edits during a desktop recovery write keep the previous recovery head across restart', async t => {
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
      actions.setThreshold(.9)
    },
    finishBeforeImport: (keep: boolean) => store.finishBeforeImport({ ticket, keep }),
  }
  const snapshots = createLibrarySnapshots(() => ({
    getItem: key => memory.get(key) ?? null,
    setItem: (key, value) => { memory.set(key, value) },
    removeItem: key => { memory.delete(key) },
  }), () => disk)
  const { actions } = createLibrarySession(emptyLibrary(), {
    undone: () => assert.fail(), undoFailed: () => assert.fail(), applied: () => assert.fail(),
  }, snapshots)
  const result = await actions.replaceLibrary({ operation: 'restore' })
  assert.equal(result, 'stale')
  assert.equal(actions.getCurrentState().settings.threshold, .9)
  assert.equal(memory.size, 0)
  assert.equal(await createSnapshotStore(dir).loadBeforeImport(), previous)
  assert.equal(await readFile(head, 'utf8'), previous)
  const archives = await readdir(path.dirname(head))
  assert.equal(archives.filter(name => /^before-import-\d+\.json$/.test(name)).length, 1)
})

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
