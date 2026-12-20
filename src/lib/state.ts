import { DIFFICULTY, MAX_MASTERY_LEVEL, STABILITY_DAYS } from './memorySchedule'
import { copyLibrary, emptyLibrary, SYNONYM_KEY_LIMIT } from './libraryDefaults'
import { isWordNetSource } from './groupNames'
import { repairRelations } from './relations'
import { SHAPE_THRESHOLD } from './similarity'
import {
  hasDefinition, isRecord, RELATION_KINDS, SYNONYM_MODES,
  type ArchivedRelation, type LibraryState, type Settings, type SynonymSet,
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
    validateExtra(group)
    groups[id] = group as unknown as WordGroup
  }
  if (seen.size !== Object.keys(words).length) throw new Error('存在没有分组的单词')
  return groups
}

function readSets(table: unknown, words: LibraryState['words'], kind: 'synonym' | 'custom') {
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
    const set = { ...group, wordIds: [...new Set<string>(group.wordIds)] } as SynonymSet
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
  const memory = stat.memory
  if (memory !== undefined && (!isRecord(memory) || !finite(memory.stability) ||
      memory.stability < STABILITY_DAYS.legacyMin || memory.stability > STABILITY_DAYS.max ||
      !finite(memory.difficulty) || memory.difficulty < DIFFICULTY.min || memory.difficulty > DIFFICULTY.max ||
      !finite(memory.lapses) || !Number.isInteger(memory.lapses) || memory.lapses < 0)) {
    throw new Error('复习计划格式错误')
  }
}

function readStats(table: unknown, words: LibraryState['words']) {
  const stats: LibraryState['stats'] = {}
  if (table !== undefined && !isRecord(table)) throw new Error('学习记录格式错误')
  for (const [id, stat] of Object.entries(table ?? {})) {
    // Legacy snapshots can retain counters for words deleted long ago.
    if (!Object.hasOwn(words, id)) continue
    validateStats(stat)
    stats[id] = stat
  }
  return stats
}

function readSettings(value: unknown, defaults: Settings): Settings {
  const settings = isRecord(value) ? value : {}
  const { synonymMode, synonymApiKey, threshold, dictProviders } = settings
  if (synonymMode !== undefined && !SYNONYM_MODES.some(mode => mode === synonymMode)) {
    throw new Error('近义词模式错误')
  }
  if (synonymApiKey !== undefined && (typeof synonymApiKey !== 'string' || synonymApiKey.length > SYNONYM_KEY_LIMIT)) {
    throw new Error('近义词 API 配置错误')
  }
  if (threshold !== undefined && (!finite(threshold) || threshold < SHAPE_THRESHOLD.min || threshold > SHAPE_THRESHOLD.max)) {
    throw new Error('阈值格式错误')
  }
  if (dictProviders !== undefined && (!Array.isArray(dictProviders) || !dictProviders.every(p =>
    isRecord(p) && typeof p.id === 'string' && typeof p.label === 'string' && typeof p.enabled === 'boolean' &&
    ['appId', 'apiKey', 'endpoint', 'glossPath'].every(k => p[k] === undefined || typeof p[k] === 'string')))) {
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

/** Validate and assemble tables. Rows still belong to the input, which must be private before repair. */
export function validateLibraryTables(value: unknown): LibraryState {
  if (!isRecord(value) || !isRecord(value.words) || !isRecord(value.groups)) throw new Error('词库格式不正确')
  const words: LibraryState['words'] = {}
  for (const [id, word] of Object.entries(value.words)) {
    validateWord(id, word)
    words[id] = word
  }
  const groups = readShapeGroups(value.groups, words)
  const synonymSets = readSets(value.synonymSets, words, 'synonym')
  const customSets = readSets(value.customSets, words, 'custom')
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

const importRepair = { migrate: true }

/** Borrowed objects need an independent copy before any row can be changed. */
export function normalizeState(value: unknown): LibraryState {
  return repairRelations(copyLibrary(validateLibraryTables(value)), importRepair)
}

const DERIVED_TITLE = /^[a-z][a-z' -]*(?: \/ [a-z][a-z' -]*)+(?: …)?$/
const KIND_PREFIX = /^(?:形近组|自定义组)\s*[·•:：-]?\s*/

/**
 * Data migration applied when a library is opened or imported.
 *
 * Before v3.0.5 the group editor pre-filled the automatic title ("a / b / c …")
 * and stored it as the group's name on any save, so the title stopped following
 * later member changes. Such names are cleared so the title is derived again.
 * Synonym names are short glosses either way and stay untouched. Idempotent.
 */
export function migrateLibrary(state: LibraryState): LibraryState {
  const frozen = (name: string | undefined, wordIds: string[]) => {
    const label = name?.trim().replace(KIND_PREFIX, '') ?? ''
    if (!DERIVED_TITLE.test(label)) return false
    const members = new Set(wordIds.map(id => state.words[id]?.text))
    return label.replace(/ …$/, '').split(' / ').some(token => members.has(token))
  }
  for (const group of Object.values(state.groups)) {
    if (group.wordIds.length > 1 && frozen(group.name, group.wordIds)) delete group.name
  }
  for (const group of Object.values(state.customSets ?? {})) {
    if (frozen(group.name, group.wordIds)) { group.name = ''; group.nameSource = 'auto' }
  }
  return state
}

/** Manual imports and automatic recovery accept the same historical formats. */
export function decodeLibrary(raw: string) {
  const data = JSON.parse(raw) as { snapshotAt?: unknown }
  // JSON.parse already gave us exclusive ownership of the rows, including large definitions.
  const state = migrateLibrary(repairRelations(validateLibraryTables(data), importRepair))
  const at = data.snapshotAt
  const snapshotAt = typeof at === 'number' && Number.isSafeInteger(at) && at > 0 ? at : 0
  return { state, snapshotAt }
}

function tryDecode(raw: string | null | undefined) {
  if (!raw) return undefined
  try { return decodeLibrary(raw) } catch { return undefined }
}

// Prefer the first valid copy on ties. The storage adapter supplies its mirror first.
export function chooseSnapshot(first: string | null | undefined, second: string | null) {
  const primary = tryDecode(first)
  if (first === second) return primary
  const candidate = tryDecode(second)
  return candidate && (!primary || candidate.snapshotAt > primary.snapshotAt) ? candidate : primary
}
