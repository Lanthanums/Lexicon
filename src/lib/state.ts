import { clampMasteryLevel, isMemoryPlan, MAX_MASTERY_LEVEL } from './memorySchedule'
import { copyLibrary, emptyLibrary, isSynonymKey } from './libraryDefaults'
import { isStoredProvider } from './dictionaryProviders'
import { isWordNetSource } from './groupNames'
import { restoreValidatedRelations } from './relations'
import { isShapeThreshold } from './similarity'
import {
  hasDefinition, isRecord, RELATION_KINDS, SYNONYM_MODES,
  type ArchivedRelation, type LibrarySnapshot, type LibraryState, type Settings, type SynonymSet,
  type Word, type WordGroup, type WordStats,
} from '../types'

// State tables are later copied into ordinary objects. Reject keys that would
// resolve to inherited values or invoke the prototype setter on those copies.
const validId = (id: string) => !!id && !Object.hasOwn(Object.prototype, id)
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)

function validateWord(id: string, word: unknown): asserts word is Word {
  if (!validId(id) || !isRecord(word) || word.id !== id || !hasDefinition(word) ||
      !word.text.trim() || typeof word.groupId !== 'string' || !finite(word.addedAt) ||
      (word.source !== 'api' && word.source !== 'manual')) {
    throw new Error('单词数据不完整')
  }
  for (const key of ['phonetic', 'example', 'usageNote']) {
    if (word[key] !== undefined && typeof word[key] !== 'string') throw new Error('单词附加信息格式错误')
  }
}

function validateExtra(group: Record<string, unknown>) {
  if (['notes', 'provenance'].some(key => group[key] !== undefined && typeof group[key] !== 'string') ||
      (group.nameSource !== undefined && group.nameSource !== 'auto' && group.nameSource !== 'manual') ||
      (group.pendingTypeChoice !== undefined && typeof group.pendingTypeChoice !== 'boolean')) {
    throw new Error('分组附加信息格式错误')
  }
}

function readShapeGroups(table: Record<string, unknown>, words: LibraryState['words']) {
  const groups: LibraryState['groups'] = {}
  const seen = new Set<string>()
  for (const [id, group] of Object.entries(table)) {
    if (!validId(id) || !isRecord(group) || group.id !== id || !Array.isArray(group.wordIds) ||
        typeof group.manual !== 'boolean' || !finite(group.createdAt) ||
        (group.name !== undefined && typeof group.name !== 'string') ||
        (group.kind !== undefined && group.kind !== 'single' && group.kind !== 'confusable')) {
      throw new Error('分组格式错误')
    }
    for (const wid of group.wordIds) {
      if (typeof wid !== 'string' || !Object.hasOwn(words, wid) || words[wid].groupId !== id || seen.has(wid)) {
        throw new Error('单词与分组关系不一致')
      }
      seen.add(wid)
    }
    // A historical member-list title can also be a hand-written name.
    // Only an explicit name source can distinguish these cases.
    validateExtra(group)
    groups[id] = group as unknown as WordGroup
  }
  if (seen.size !== Object.keys(words).length) throw new Error('存在没有分组的单词')
  return groups
}

type TableSource = 'snapshot' | 'repaired'

function readSets(table: unknown, words: LibraryState['words'], kind: 'synonym' | 'custom', source: TableSource) {
  const label = kind === 'synonym' ? '近义词群' : '自定义组'
  if (table !== undefined && !isRecord(table)) throw new Error(label + '格式错误')
  const sets: Record<string, SynonymSet> = {}
  for (const [id, group] of Object.entries(table ?? {})) {
    if (!validId(id) || !isRecord(group) || group.id !== id || typeof group.name !== 'string' ||
        typeof group.notes !== 'string' || !finite(group.createdAt) || !Array.isArray(group.wordIds) ||
        !group.wordIds.every(wid => typeof wid === 'string' && Object.hasOwn(words, wid))) {
      throw new Error(label + '关系错误')
    }
    validateExtra(group)
    const wordIds = source === 'repaired' ? group.wordIds : [...new Set<string>(group.wordIds)]
    const set = { ...group, wordIds } as SynonymSet
    if (kind === 'synonym' && isWordNetSource(set.notes)) {
      set.provenance ??= set.notes
      set.nameSource ??= 'auto'
      set.notes = ''
    }
    sets[id] = set
  }
  return sets
}

function validateStats(stat: unknown): asserts stat is WordStats {
  if (!isRecord(stat) || !finite(stat.correct) || !finite(stat.wrong) || !finite(stat.level) ||
      stat.correct < 0 || stat.wrong < 0 || stat.level < 0 || stat.level > MAX_MASTERY_LEVEL ||
      (stat.lastSeen !== undefined && !finite(stat.lastSeen)) || (stat.dueAt !== undefined && !finite(stat.dueAt)) ||
      (stat.lastResult !== undefined && typeof stat.lastResult !== 'boolean')) {
    throw new Error('学习记录格式错误')
  }
  if (stat.memory !== undefined && !isMemoryPlan(stat.memory)) throw new Error('复习计划格式错误')
}

function readStats(table: unknown, words: LibraryState['words']) {
  const stats: LibraryState['stats'] = {}
  if (table !== undefined && !isRecord(table)) throw new Error('学习记录格式错误')
  for (const [id, stat] of Object.entries(table ?? {})) {
    // Legacy snapshots can retain counters for words deleted long ago.
    if (!Object.hasOwn(words, id)) continue
    validateStats(stat)
    // Fractional legacy ratings were valid. Round after range checks, leaving the schedule untouched.
    stats[id] = Number.isInteger(stat.level) ? stat : { ...stat, level: clampMasteryLevel(stat.level) }
  }
  return stats
}

function readSettings(value: unknown, defaults: Settings): Settings {
  const settings = isRecord(value) ? value : {}
  const { synonymMode, synonymApiKey, threshold, dictProviders } = settings
  if (synonymMode !== undefined && !SYNONYM_MODES.some(mode => mode === synonymMode)) {
    throw new Error('近义词模式错误')
  }
  if (synonymApiKey !== undefined && !isSynonymKey(synonymApiKey)) {
    throw new Error('近义词 API 配置错误')
  }
  if (threshold !== undefined && !isShapeThreshold(threshold)) {
    throw new Error('阈值格式错误')
  }
  if (dictProviders !== undefined && (!Array.isArray(dictProviders) || !dictProviders.every(isStoredProvider))) {
    throw new Error('词典配置错误')
  }
  return { ...defaults, ...settings }
}

function readLearning(value: unknown, defaults: LibraryState['learning']) {
  if (!isRecord(value)) return defaults
  if (typeof value.enabled !== 'boolean' || !finite(value.addCount) || !Array.isArray(value.traces) ||
      !value.traces.every(trace => isRecord(trace) && typeof trace.id === 'string' &&
        finite(trace.at) && finite(trace.suggested) && finite(trace.previous) && finite(trace.f1) &&
        finite(trace.wordCount) && finite(trace.groupCount) && typeof trace.applied === 'boolean')) {
    throw new Error('阈值学习记录错误')
  }
  return value as unknown as LibraryState['learning']
}

function readArchive(value: unknown): ArchivedRelation[] {
  if (value === undefined) return []
  // Archived member IDs need not refer to live words.
  if (!Array.isArray(value) || !value.every(g => isRecord(g) && typeof g.id === 'string' &&
      typeof g.name === 'string' && typeof g.notes === 'string' && finite(g.createdAt) &&
      Array.isArray(g.wordIds) && g.wordIds.every(id => typeof id === 'string') &&
      (g.kind === undefined || RELATION_KINDS.some(kind => kind === g.kind)))) {
    throw new Error('关系归档格式错误')
  }
  return value
}

// The on-disk format evolves independently of the application version.
// Unversioned backups predate the first explicit schema.
const SCHEMA_VERSION = 1
export function libraryDocument(state: LibrarySnapshot, scope: 'portable' | 'private' = 'private') {
  // A provider may also embed a token in its template or extension metadata.
  // Only the grouping threshold belongs in a shareable file.
  const settings = scope === 'portable' ? { threshold: state.settings.threshold } : state.settings
  return { ...state, settings, schemaVersion: SCHEMA_VERSION }
}

/** Rows belong to the input. Only a private draft from repairRelations already has distinct members. */
export function validateLibraryTables(value: unknown, source: TableSource = 'snapshot'): LibraryState {
  if (!isRecord(value) || !isRecord(value.words) || !isRecord(value.groups)) throw new Error('词库格式不正确')
  if (value.schemaVersion !== undefined && value.schemaVersion !== SCHEMA_VERSION) {
    throw new Error('此词库的格式版本不受支持')
  }
  const words: LibraryState['words'] = {}
  for (const [id, word] of Object.entries(value.words)) {
    validateWord(id, word)
    words[id] = word
  }
  const groups = readShapeGroups(value.groups, words)
  const synonymSets = readSets(value.synonymSets, words, 'synonym', source)
  const customSets = readSets(value.customSets, words, 'custom', source)
  const stats = readStats(value.stats, words)
  const defaults = emptyLibrary()
  const settings = readSettings(value.settings, defaults.settings)
  const learning = readLearning(value.learning, defaults.learning)
  const activity = isRecord(value.activity) ? value.activity : {}
  if (!Object.values(activity).every(day => isRecord(day) && finite(day.added) && finite(day.reviewed))) {
    throw new Error('活动记录错误')
  }
  const relationArchive = readArchive(value.relationArchive)
  return {
    ...(relationArchive.length ? { relationArchive } : {}),
    words, groups, stats, synonymSets, customSets, settings, learning,
    activity: activity as LibraryState['activity'],
  }
}

/** Borrowed objects need an independent copy before any row can be changed. */
export function normalizeState(value: unknown): LibraryState {
  return restoreValidatedRelations(copyLibrary(validateLibraryTables(value)))
}

function snapshotNumber(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0
}

/** Manual imports and automatic recovery accept the same historical formats. */
export function decodeLibrary(raw: string, importing?: {
  local: LibrarySnapshot['settings']
  includeServices?: boolean
}) {
  const data = JSON.parse(raw) as { snapshotAt?: unknown; snapshotRevision?: unknown; settings?: unknown }
  // JSON.parse already gave us exclusive ownership of the rows, including large definitions.
  const state = restoreValidatedRelations(validateLibraryTables(data))
  if (importing) {
    const settings = data.settings
    const hasServices = isRecord(settings) && ['dictProviders', 'synonymMode', 'synonymApiKey'].some(key => key in settings)
    if (!importing.includeServices || !hasServices) {
      const local = structuredClone(importing.local) as Settings
      state.settings = { ...local, threshold: state.settings.threshold }
    }
  }
  return { state, snapshotAt: snapshotNumber(data.snapshotAt), snapshotRevision: snapshotNumber(data.snapshotRevision) }
}

// Only for messages from our decoder. Its private tables are already validated.
// A completed result must have the settings and learning fields filled in, even
// when those fields were absent from a historical backup.
type DecodedSnapshot = ReturnType<typeof decodeLibrary>
type SnapshotSelection = DecodedSnapshot & { damaged?: 'mirror' | 'disk'; alternative?: LibraryState }

export function isDecodedSnapshot(value: unknown): value is SnapshotSelection {
  if (!isRecord(value) || snapshotNumber(value.snapshotAt) !== value.snapshotAt ||
      snapshotNumber(value.snapshotRevision) !== value.snapshotRevision) return false
  if (value.damaged !== undefined && value.damaged !== 'mirror' && value.damaged !== 'disk') return false
  if (value.alternative !== undefined && (value.damaged || !decodedTables(value.alternative))) return false
  return decodedTables(value.state)
}

function decodedTables(state: unknown) {
  if (!isRecord(state)) return false
  const { settings, learning, relationArchive } = state
  const defaults = emptyLibrary()
  if (!Object.keys(defaults).every(key => isRecord(state[key])) ||
      !isRecord(settings) || !isRecord(learning) ||
      Object.keys(defaults.settings).some(key => settings[key] === undefined) ||
      (relationArchive !== undefined && !Array.isArray(relationArchive))) return false
  try {
    readSettings(settings, defaults.settings)
    readLearning(learning, defaults.learning)
    return true
  } catch {
    return false
  }
}

function tryDecode(raw: string | null | undefined) {
  if (!raw) return undefined
  try { return decodeLibrary(raw) } catch { return undefined }
}

function different(first: DecodedSnapshot, second: DecodedSnapshot) {
  return first !== second && JSON.stringify(first.state) !== JSON.stringify(second.state)
}

// Only older clients rely on the clock. With two revisioned copies an equal
// counter cannot be broken by time, even when the wall clocks disagree.
function compareSnapshots(first: DecodedSnapshot, second: DecodedSnapshot) {
  const revision = first.snapshotRevision - second.snapshotRevision
  if (first.snapshotRevision && second.snapshotRevision) return revision
  return first.snapshotAt - second.snapshotAt || revision
}

export function chooseSnapshot(first: string | null | undefined, second: string | null): SnapshotSelection | undefined {
  const primary = tryDecode(first)
  if (first === second) return primary
  const candidate = tryDecode(second)
  if (candidate && !primary && first != null) return { ...candidate, damaged: 'mirror' }
  if (primary && !candidate && second !== null) return { ...primary, damaged: 'disk' }
  if (!primary || !candidate) return primary ?? candidate
  const order = compareSnapshots(primary, candidate)
  const selected: SnapshotSelection = {
    state: order < 0 ? candidate.state : primary.state,
    // The next write must advance both counters, including after a legacy write.
    snapshotAt: Math.max(primary.snapshotAt, candidate.snapshotAt),
    snapshotRevision: Math.max(primary.snapshotRevision, candidate.snapshotRevision),
  }
  if (order === 0 && different(primary, candidate)) selected.alternative = candidate.state
  return selected
}

export interface RecoveryCopies {
  mirror: string | null | undefined
  disk: string | null | undefined
}

// A pre-import backup has no ordering guarantee. Compare decoded content,
// ignoring formatting, file metadata and defaults filled by migration.
export function decodeRecovery({ mirror, disk }: RecoveryCopies) {
  const first = tryDecode(mirror)
  const second = mirror === disk ? first : tryDecode(disk)
  if (first && second && different(first, second)) {
    return { mirror: first.state, disk: second.state }
  }
  if (first || second) return first ?? second!
  if (typeof mirror === 'string' || typeof disk === 'string') return 'invalid' as const
  return mirror === null && disk === null ? 'missing' as const : 'read-failed' as const
}
