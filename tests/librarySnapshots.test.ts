import { decodeLibrary } from '../src/lib/state'
import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createLibrarySnapshots, librarySnapshots, SNAPSHOT_LIMIT_MIB } from '../src/platform/librarySnapshots'
import { emptyLibrary } from '../src/lib/libraryDefaults'

test('the renderer read interface cannot save, stage or replace snapshots', () => {
  assert.deepEqual(Object.keys(librarySnapshots).sort(), ['hasBeforeImport', 'load'])
  assert.equal(Object.isFrozen(librarySnapshots), true)
})

const key = 'lexicon-state-v1'
const recoveryKey = 'lexicon-before-import'
const unreadableKey = 'lexicon-unreadable-original'
function rawAt(snapshotAt: unknown, threshold = .7) {
  const state = emptyLibrary()
  state.settings.threshold = threshold
  return JSON.stringify({ ...state, snapshotAt })
}

function fixture(mirror: string | null, disk: string | null = null) {
  const data = new Map(mirror === null ? [] : [[key, mirror]])
  const storage = {
    getItem: (name: string) => data.get(name) ?? null,
    setItem: (name: string, value: string) => { data.set(name, value) },
    removeItem: (name: string) => { data.delete(name) },
  }
  const files = {
    loadSnapshot: async () => disk,
    saveSnapshot: async (value: string) => { disk = value },
    saveBeforeImport: async (value: string) => { data.set('disk-before-import', value) },
    hasBeforeImport: async () => data.has('disk-before-import'),
    loadBeforeImport: async () => data.get('disk-before-import') ?? null,
  }
  return { data, storage, files, snapshots: createLibrarySnapshots(() => storage, () => files) }
}

test('legacy timestamp ties provide a browser preview while distinct contents remain protected', async () => {
  const mirror = rawAt(10, .6)
  assert.equal((await fixture(mirror, rawAt(11, .8)).snapshots.load()).state.settings.threshold, .8)
  const tie = await fixture(mirror, rawAt(10, .8)).snapshots.load()
  assert.equal(tie.state.settings.threshold, .6)
  assert.equal(tie.readIssue, 'conflict')
  assert.equal((await fixture(mirror, '{bad json').snapshots.load()).state.settings.threshold, .6)
  assert.equal((await fixture('{bad json', rawAt(5, .8)).snapshots.load()).snapshotAt, 5)
  for (const at of [undefined, 0, -1, 1.1, '10', Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(decodeLibrary(rawAt(at)).snapshotAt, 0)
  }
  assert.throws(() => decodeLibrary('null'), /词库格式/)
})

test('failed recovery retains the unreadable mirror and distinguishes an empty profile', async () => {
  const corrupt = fixture('bad mirror', 'bad disk')
  const recovery = await corrupt.snapshots.load()
  assert.equal(recovery.readIssue, 'unreadable')
  assert.equal(corrupt.data.get(key), 'bad mirror')
  assert.equal(corrupt.data.has(unreadableKey), false, 'reading does not change history')

  assert.equal((await fixture(null).snapshots.load()).readIssue, undefined)
  assert.equal((await fixture('', null).snapshots.load()).readIssue, 'unreadable')
  assert.equal((await fixture(null, 'bad disk').snapshots.load()).readIssue, 'unreadable')
})

test('a failed browser storage read can recover from disk', async () => {
  const { files } = fixture(null, rawAt(20, .8))
  const snapshots = createLibrarySnapshots(() => { throw Error('storage blocked') }, () => files)
  const loaded = await snapshots.load()
  assert.equal(loaded.snapshotAt, 20)
  assert.equal(loaded.readIssue, 'browser-unavailable')
  assert.equal(await snapshots.save(emptyLibrary(), 21, 1), 'saved')
  assert.equal((await snapshots.load()).snapshotAt, 21)
})

test('a failed desktop snapshot write leaves a valid browser mirror for restart', async () => {
  const { storage, files, snapshots } = fixture(null)
  files.saveSnapshot = async () => { throw Error('disk unavailable') }
  assert.equal(await snapshots.save(emptyLibrary(), 30, 1), 'backup-failed')
  assert.equal(decodeLibrary(storage.getItem(key)!).snapshotAt, 30)
  assert.equal((await snapshots.load()).snapshotAt, 30)
})

test('backup interruption during import does not replace the browser recovery key', async () => {
  const { data, storage, files, snapshots } = fixture(null)
  let releaseDisk!: () => void
  files.saveBeforeImport = () => new Promise(resolve => { releaseDisk = resolve })
  storage.setItem(recoveryKey, 'older recovery')
  const operation = snapshots.prepareBeforeImport(emptyLibrary())
  releaseDisk()
  const staged = await operation
  await staged.rollback()
  assert.equal(data.get(recoveryKey), 'older recovery')
})

test('import recovery falls back to a disk backup when browser storage is full', async () => {
  const { storage, snapshots } = fixture(null)
  storage.setItem(recoveryKey, 'stale recovery')
  storage.setItem = () => { throw Error('storage full') }
  const staged = await snapshots.prepareBeforeImport(emptyLibrary())
  assert.equal(staged.commit(), true)
  assert.equal(storage.getItem(recoveryKey), null)
  assert.equal(await snapshots.hasBeforeImport(), true)
  assert.deepEqual(JSON.parse((await snapshots.loadBeforeImport()).disk!), { ...emptyLibrary(), schemaVersion: 1 })
})

test('desktop import measures UTF-8 bytes including both maximum counters', () => {
  const { snapshots } = fixture(null)
  const limit = SNAPSHOT_LIMIT_MIB * 1024 * 1024
  const state = emptyLibrary()
  state.settings.synonymApiKey = ''
  const base = Buffer.byteLength(JSON.stringify({
    ...state, schemaVersion: 1, snapshotAt: Number.MAX_SAFE_INTEGER, snapshotRevision: Number.MAX_SAFE_INTEGER,
  }))
  state.settings.synonymApiKey = '词'.repeat(Math.floor((limit - base) / 3))
  assert.equal(snapshots.importFits(state), true)
  state.settings.synonymApiKey += '词'
  assert.equal(snapshots.importFits(state), false)
})

test('an interrupted rollback is distinguished from an ordinary stale operation', async () => {
  const { files, storage } = fixture(null)
  const snapshots = createLibrarySnapshots(() => storage, () => ({
    ...files, finishBeforeImport: async () => { throw Error('disk is read-only') },
  }))
  const staged = await snapshots.prepareBeforeImport(emptyLibrary())
  await assert.rejects(staged.rollback(), /read-only/)
})

function mockDecoder(t: TestContext, reply: () => unknown) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'Worker')
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'Worker', original)
    else Reflect.deleteProperty(globalThis, 'Worker')
  })
  let closed = 0
  class Decoder {
    onmessage?: (event: { data: unknown }) => void
    postMessage() {
      const data = reply()
      queueMicrotask(() => this.onmessage?.({ data }))
    }
    terminate() { closed++ }
  }
  Object.defineProperty(globalThis, 'Worker', { configurable: true, value: Decoder })
  return () => closed
}

test('incomplete decoder messages use the original copies without quarantining a valid mirror', async t => {
  let message: unknown
  const closed = mockDecoder(t, () => message)
  const mirror = rawAt(10, .6)
  const disk = rawAt(12, .8)
  const decoded = decodeLibrary(disk)
  const malformed = [
    undefined, null, [], {}, JSON.parse(disk), { state: {}, snapshotAt: 12 },
    { ...decoded, snapshotAt: NaN }, { ...decoded, snapshotAt: -1 },
    { ...decoded, snapshotRevision: -1 }, { ...decoded, snapshotRevision: Number.MAX_SAFE_INTEGER + 1 },
    { ...decoded, alternative: {} }, { ...decoded, alternative: decoded.state, damaged: 'mirror' },
    ...Object.keys(decoded.state).map(key => ({ ...decoded, state: { ...decoded.state, [key]: undefined } })),
    ...[{ settings: {} }, { learning: {} }, { relationArchive: {} }].map(patch =>
      ({ ...decoded, state: { ...decoded.state, ...patch } })),
  ]
  for (const invalid of malformed) {
    message = invalid
    const { snapshots, data } = fixture(mirror, disk)
    assert.deepEqual(await snapshots.load(), decoded)
    assert.equal(data.has(unreadableKey), false)
  }
  message = decoded
  const restored = await fixture(mirror, disk).snapshots.load()
  assert.equal(restored.state, decoded.state, 'preserve ownership of a valid decoded graph')
  assert.equal(closed(), malformed.length + 1)
})

test('a decoder reply needs normalized settings and learning records before it can replace valid copies', async t => {
  const disk = rawAt(12, .8)
  const mirror = rawAt(10, .6)
  const decoded = decodeLibrary(disk)
  const { settings, learning } = decoded.state
  const broken = [
    ...Object.keys(settings).map(field => ({ settings: { ...settings, [field]: undefined } })),
    ...Object.keys(learning).map(field => ({ learning: { ...learning, [field]: undefined } })),
    { settings: { ...settings, threshold: 1.5 } },
    { settings: { ...settings, synonymMode: 'invalid' } },
    { settings: { ...settings, synonymApiKey: 12 } },
    { settings: { ...settings, dictProviders: [{ label: 'missing ID' }] } },
    { learning: { ...learning, enabled: 1 } },
    { learning: { ...learning, addCount: NaN } },
    { learning: { ...learning, traces: [{ suggested: .7 }] } },
  ]
  let message: unknown
  const closed = mockDecoder(t, () => message)
  for (const patch of broken) {
    message = { ...decoded, state: { ...decoded.state, ...patch } }
    const { snapshots } = fixture(mirror, disk)
    assert.deepEqual(await snapshots.load(), decoded)
  }
  assert.equal(closed(), broken.length)
})

test('a stalled decoder releases its worker and checks both copies locally despite late messages', async t => {
  const deadline = new AbortController()
  t.mock.method(AbortSignal, 'timeout', () => deadline.signal)
  const closed = mockDecoder(t, () => {
    deadline.abort(new DOMException('timeout', 'TimeoutError'))
    // A message already in the queue cannot replace a locally decoded copy.
    return undefined
  })
  const { snapshots } = fixture(rawAt(10, .6), rawAt(12, .8))
  const restored = await snapshots.load()
  assert.equal(closed(), 1)
  assert.equal(restored.state.settings.threshold, .8)
  assert.equal(restored.snapshotAt, 12)
  assert.equal(restored.readIssue, undefined)
})

test('an inaccessible copy never authorizes a startup overwrite, even when the other copy is valid', async () => {
  for (const mirror of [null, rawAt(12, .6), 'invalid']) {
    const { snapshots, files, data } = fixture(mirror)
    files.loadSnapshot = async () => { throw Error('access denied') }
    const boot = await snapshots.load()
    assert.equal(boot.readIssue, mirror && mirror !== 'invalid' ? 'desktop-unavailable' : 'unreadable')
    assert.equal(boot.snapshotAt, mirror && mirror !== 'invalid' ? 12 : 0)
    assert.ok(boot.readIssue)
    assert.equal(boot.preserve, undefined)
    assert.equal(data.get(key), mirror ?? undefined)
  }
  const { files } = fixture(null)
  const blocked = createLibrarySnapshots(() => { throw Error('access denied') }, () => files)
  assert.equal((await blocked.load()).readIssue, 'unreadable')
})

test('a blocked browser recovery slot can still use a desktop copy but cannot confirm absence alone', async () => {
  const { files, data } = fixture(null)
  const blocked = createLibrarySnapshots(() => { throw Error('storage blocked') }, () => files)
  assert.deepEqual(await blocked.loadBeforeImport(), { mirror: undefined, disk: null })
  data.set('disk-before-import', rawAt(10))
  assert.deepEqual(await blocked.loadBeforeImport(), { mirror: undefined, disk: rawAt(10) })
})

test('disk, mirror, and both pre-import copies use the same schema, with counters only on autosaves', async () => {
  const { snapshots, storage, files } = fixture(null)
  const library = emptyLibrary()
  const document = { ...library, schemaVersion: 1 }
  await snapshots.save(library, 123, 25)
  assert.deepEqual(JSON.parse(storage.getItem(key)!), { ...document, snapshotAt: 123, snapshotRevision: 25 })
  assert.equal(await files.loadSnapshot(), storage.getItem(key))
  assert.ok((await snapshots.prepareBeforeImport(library)).commit())
  assert.deepEqual(JSON.parse(storage.getItem(recoveryKey)!), document)
  assert.equal(await files.loadBeforeImport(), storage.getItem(recoveryKey))
  assert.deepEqual(decodeLibrary(storage.getItem(recoveryKey)!).state, library)
})

test('damaged inputs never enter a writable library without retaining both originals', async () => {
  for (const [mirror, disk, issue] of [
    ['{invalid', rawAt(1), 'browser-invalid'],
    [rawAt(1), '{invalid', 'desktop-invalid'],
    ['{invalid', '{invalid disk', 'unreadable'],
  ]) {
    const { storage, files } = fixture(mirror, disk)
    const saved: unknown[] = []
    const snapshots = createLibrarySnapshots(() => storage, () => ({
      ...files, preserveSnapshots: async (pair: unknown) => { saved.push(pair) },
    }))
    const result = await snapshots.load()
    assert.equal(result.readIssue, issue)
    assert.ok(result.readIssue && result.preserve)
    assert.deepEqual(saved, [])
    const opened = await result.preserve()
    assert.deepEqual(saved, [{ mirror, disk }])
    assert.equal(opened.readIssue, undefined)
    assert.equal(storage.getItem(key), mirror)
    assert.equal(await files.loadSnapshot(), disk)
    storage.setItem(key, 'changed after preview')
    await assert.rejects(result.preserve())
    assert.deepEqual(saved, [{ mirror, disk }])
  }
})

test('read-only recovery keeps historical raw mirrors and never unlocks without verified storage', async () => {
  const { data, storage } = fixture('new-corrupt')
  data.set(unreadableKey, 'previous-corrupt')
  const blocked = await createLibrarySnapshots(() => storage, () => undefined).load()
  assert.ok(blocked.readIssue && blocked.preserve)
  assert.equal(data.get(unreadableKey), 'previous-corrupt')
  const set = storage.setItem
  storage.setItem = () => {}
  await assert.rejects(blocked.preserve())
  storage.setItem = set
  await blocked.preserve()
  assert.equal(data.get(unreadableKey), 'previous-corrupt')
  assert.equal([...data].filter(([k, value]) => k.startsWith(unreadableKey) && value === 'new-corrupt').length, 1)
})

test('revision order survives backward clocks, legacy writers and equal-version conflicts', async () => {
  const timed = (at: number, revision: number, threshold: number) =>
    JSON.stringify({ ...JSON.parse(rawAt(at, threshold)), snapshotRevision: revision })
  const newer = timed(10, 7, .83)
  const older = timed(900, 6, .62)
  for (const [left, right] of [[newer, older], [older, newer]]) {
    const selected = await fixture(left, right).snapshots.load()
    assert.equal(selected.state.settings.threshold, .83)
    assert.equal(selected.snapshotAt, 900, 'keep the timestamp high-water mark for older clients')
    assert.equal(selected.snapshotRevision, 7)
    assert.equal(selected.readIssue, undefined)
  }
  const laterLegacy = await fixture(newer, rawAt(11, .71)).snapshots.load()
  assert.equal(laterLegacy.state.settings.threshold, .71)
  assert.equal(laterLegacy.snapshotRevision, 7)
  assert.equal((await fixture(rawAt(10, .71), newer).snapshots.load()).state.settings.threshold, .83)
  assert.equal((await fixture(timed(20, 7, .83), newer).snapshots.load()).readIssue, undefined)
  assert.equal((await fixture(rawAt(20, .67), rawAt(20, .84)).snapshots.load()).readIssue, 'conflict')
})

test('same revision and different content never authorizes an automatic or implicit selection', async () => {
  const doc = (at: number, threshold: number) =>
    JSON.stringify({ ...JSON.parse(rawAt(at, threshold)), snapshotRevision: 9 })
  for (const source of ['mirror', 'disk'] as const) {
    const mirror = doc(1, .72)
    const disk = doc(700, .81)
    const { storage, files } = fixture(mirror, disk)
    const kept: unknown[] = []
    const snapshots = createLibrarySnapshots(() => storage, () => ({
      ...files, preserveSnapshots: async (pair: unknown) => { kept.push(pair) },
    }))
    const choice = await snapshots.load()
    assert.equal(choice.readIssue, 'conflict')
    assert.ok(choice.readIssue && choice.preserve)
    assert.equal(choice.state.settings.threshold, .72)
    assert.equal(choice.alternative?.settings.threshold, .81)
    await assert.rejects(choice.preserve())
    assert.deepEqual(kept, [])
    const ready = await choice.preserve(source)
    assert.equal(ready.state.settings.threshold, source === 'disk' ? .81 : .72)
    assert.equal(ready.snapshotAt, 700)
    assert.equal(ready.snapshotRevision, 9)
    assert.deepEqual(kept, [{ mirror, disk }])
  }
})
