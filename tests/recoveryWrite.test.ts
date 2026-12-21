import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile, readdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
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

test('recovery validates both heads before any write and uses the only valid one', async () => {
  const saved = emptyLibrary()
  saved.settings.threshold = .87
  const raw = JSON.stringify(saved)
  for (const [mirror, disk] of [['{bad', raw], [raw, '{bad'], [raw, JSON.stringify(saved, null, 2)]]) {
    const records = new Map([['lexicon-before-import', mirror]])
    let reads = 0
    const snapshots = createLibrarySnapshots(() => ({
      getItem: key => records.get(key) ?? null,
      setItem: (key, value) => { records.set(key, value) },
      removeItem: () => assert.fail(),
    }), () => ({
      hasBeforeImport: async () => true,
      loadBeforeImport: async () => { reads++; return disk },
      saveBeforeImport: async () => { assert.equal(reads, 1) },
      saveSnapshot: async () => assert.fail(),
      loadSnapshot: async () => null,
    }))
    const { actions } = createLibrarySession(emptyLibrary(), feedback, snapshots)
    assert.equal(await actions.replaceLibrary({ operation: 'restore', choose: async () => assert.fail() }), 'imported')
    assert.equal(actions.getCurrentState().settings.threshold, .87)
    assert.equal(reads, 1)
  }
})

test('different recovery copies need an explicit selection and recheck the session after the decision', async () => {
  const make = (threshold: number) => {
    const library = emptyLibrary()
    library.settings.threshold = threshold
    return JSON.stringify(library)
  }
  let mirror = make(.75), disk = make(.86)
  const snapshots = createLibrarySnapshots(() => ({
    getItem: () => mirror,
    setItem: (_key, value) => { mirror = value },
    removeItem: () => assert.fail(),
  }), () => ({
    loadBeforeImport: async () => disk,
    saveBeforeImport: async value => { disk = value },
    hasBeforeImport: async () => true,
    saveSnapshot: async () => assert.fail(),
    loadSnapshot: async () => null,
  }))
  const { actions } = createLibrarySession(emptyLibrary(), feedback, snapshots)
  const before = actions.getCurrentState()
  assert.equal(await actions.replaceLibrary({ operation: 'restore' }), 'cancelled')
  assert.equal(await actions.replaceLibrary({ operation: 'restore', choose: async () => null }), 'cancelled')
  assert.equal(actions.getCurrentState(), before)
  assert.equal(await actions.replaceLibrary({ operation: 'restore', choose: async copies => {
    assert.equal(copies.mirror.settings.threshold, .75)
    assert.equal(copies.disk.settings.threshold, .86)
    assert.equal(await actions.replaceLibrary({ operation: 'restore' }), 'busy')
    actions.setThreshold(.81)
    return 'mirror'
  } }), 'stale')
  assert.equal(mirror, make(.75))
  assert.equal(disk, make(.86))
  assert.equal(await actions.replaceLibrary({ operation: 'restore', choose: async () => 'disk' }), 'imported')
  assert.equal(actions.getCurrentState().settings.threshold, .86)
  assert.equal(mirror, disk)
  assert.equal(JSON.parse(disk).settings.threshold, .81)
})

test('restart reconciles interrupted promotions from either evidenced mirror and keeps the dated file', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'lexicon-journal-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const raw = (tag: string) => JSON.stringify({ words: {}, groups: {}, tag })
  const previous = raw('previous')
  const candidate = raw('candidate')
  for (const [name, mirror, expected] of [
    ['before-commit', previous, previous],
    ['after-commit', candidate, candidate],
  ]) {
    const profile = path.join(dir, name)
    const folder = path.join(profile, 'backups')
    await mkdir(folder, { recursive: true })
    await writeFile(path.join(folder, 'before-import-latest.json'), previous)
    const crashed = createSnapshotStore(profile)
    const stale = await crashed.saveBeforeImport(candidate)
    const reopened = createSnapshotStore(profile)
    assert.ok((await readdir(folder)).includes('before-import-pending.json'))
    assert.equal(await reopened.resumeBeforeImport(mirror, () => assert.fail()), expected === candidate ? 'kept' : 'restored')
    assert.equal(await reopened.loadBeforeImport(), expected)
    await assert.rejects(reopened.finishBeforeImport({ ticket: stale, keep: false }), /失效/)
    assert.equal(await reopened.resumeBeforeImport(mirror, () => assert.fail()), null)
    const files = await readdir(folder)
    assert.ok(!files.includes('before-import-pending.json'))
    const dated = files.find(name => /^before-import-\d+\.json$/.test(name))!
    assert.equal(await readFile(path.join(folder, dated), 'utf8'), candidate)
  }
})

test('an uncertain interrupted import requires a decision and protects every candidate including outside edits', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'lexicon-journal-choice-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  for (const outcome of ['keep', 'restore', 'changed', 'incomplete', 'damaged', 'unpromoted']) {
    const dir = path.join(root, outcome)
    const folder = path.join(dir, 'backups')
    const head = path.join(folder, 'before-import-latest.json')
    const marker = path.join(folder, 'before-import-pending.json')
    await mkdir(folder, { recursive: true })
    const previous = Buffer.from([255, 14, 10, 0])
    await writeFile(head, previous)
    const candidate = JSON.stringify({ words: {}, groups: {}, note: 'new' })
    await createSnapshotStore(dir).saveBeforeImport(candidate)
    if (outcome === 'unpromoted') await writeFile(head, previous)
    if (outcome === 'damaged') await writeFile(marker, '{"version":1,"partial":true}')
    const copies = await readdir(folder)
    if (outcome === 'incomplete') await writeFile(path.join(folder, copies.find(f => /^before-import-\d+\.json$/.test(f))!), 'partial')
    const store = createSnapshotStore(dir)
    const resume = (choose: () => string) => store.resumeBeforeImport(null, choose)
    if (outcome === 'unpromoted') {
      assert.equal(await resume(() => assert.fail()), 'restored')
      assert.deepEqual(await readFile(head), previous)
      continue
    }
    if (['damaged', 'incomplete'].includes(outcome)) {
      await assert.rejects(resume(() => assert.fail()))
      assert.equal(await store.saveBeforeImport(candidate), null)
      assert.equal(await store.loadBeforeImport(), candidate)
      assert.ok((await readdir(folder)).includes('before-import-pending.json'))
      continue
    }
    assert.equal(await resume(() => 'later'), 'pending')
    assert.equal(await store.saveBeforeImport(candidate), null)
    assert.equal(await resume(() => {
      if (outcome === 'changed') {
        writeFileSync(head, 'external')
        return 'restore'
      }
      return outcome
    }), outcome === 'restore' ? 'restored' : outcome === 'changed' ? 'changed' : 'kept')
    const files = await readdir(folder)
    assert.ok(!files.includes('before-import-pending.json'))
    if (outcome === 'restore') assert.deepEqual(await readFile(head), previous)
    else {
      assert.equal(await store.loadBeforeImport(), outcome === 'changed' ? 'external' : candidate)
      const archive = files.find(name => name.startsWith('before-import-preserved-'))!
      assert.deepEqual(await readFile(path.join(folder, archive)), previous)
    }
  }
})

test('protecting a preview copies the on-disk bytes and rejects a changed head before any write', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'lexicon-preserve-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const folder = path.join(dir, 'backups')
  await mkdir(folder)
  const head = path.join(folder, 'latest.json')
  const bytes = Buffer.from([0, 12, 255, 9])
  await writeFile(head, bytes)
  const store = createSnapshotStore(dir)
  const pair = { mirror: JSON.stringify(emptyLibrary()), disk: await store.load() }
  await assert.rejects(store.preserveSnapshots({ ...pair, disk: null }))
  await assert.rejects(store.preserveSnapshots({ ...pair, mirror: {} }))
  assert.deepEqual(await readdir(folder), ['latest.json'])
  await store.preserveSnapshots(pair)
  assert.deepEqual(await readFile(head), bytes)
  const files = await readdir(folder)
  assert.equal(files.length, 3)
  assert.deepEqual(await readFile(path.join(folder, files.find(name => name.endsWith('-desktop.json'))!)), bytes)
  assert.equal(await readFile(path.join(folder, files.find(name => name.endsWith('-browser.json'))!), 'utf8'), pair.mirror)
  await writeFile(head, 'unrelated')
  await assert.rejects(store.preserveSnapshots(pair))
  assert.deepEqual(await readdir(folder), files)
})
