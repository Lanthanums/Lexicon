import { emptyLibrary, SYNONYM_KEY_LIMIT } from './libraryDefaults'
import { isWordNetSource } from './groupNames'
import { reconcileRelations } from './relations'
import { SHAPE_THRESHOLD } from './similarity'
import type { ArchivedRelation, LibraryState, Word, WordGroup, WordStats, SynonymSet } from '../types/index'

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
// State tables are later copied into ordinary objects. Reject keys that would
// resolve to inherited values or invoke the prototype setter on those copies.
const validId = (id: string) => !!id && !Object.hasOwn(Object.prototype, id)
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)

/** Validate before replacing a library; legacy v1 backups migrate without rewriting IDs. */
export function normalizeState(value: unknown, { relationsRepaired = false } = {}): LibraryState {
  if (!record(value) || !record(value.words) || !record(value.groups)) throw new Error('词库格式不正确')
  const words: Record<string, Word> = {}
  const groups: Record<string, WordGroup> = {}
  for (const [id, w] of Object.entries(value.words)) {
    if (!validId(id) || !record(w) || w.id !== id || typeof w.text !== 'string' || !w.text.trim() ||
      typeof w.gloss !== 'string' || typeof w.groupId !== 'string' || !finite(w.addedAt) ||
      !Array.isArray(w.meanings) || !w.meanings.every(m => record(m) && typeof m.pos === 'string' && typeof m.en === 'string' && (m.zh === undefined || typeof m.zh === 'string')) ||
      (w.source !== 'api' && w.source !== 'manual')) throw new Error('单词数据不完整')
    for (const key of ['phonetic', 'example', 'usageNote']) if (w[key] !== undefined && typeof w[key] !== 'string') throw new Error('单词附加信息格式错误')
    words[id] = w as unknown as Word
  }
  const validateExtra = (g: Record<string, unknown>) => {
    if (['notes', 'provenance'].some(k => g[k] !== undefined && typeof g[k] !== 'string') ||
      (g.nameSource !== undefined && g.nameSource !== 'auto' && g.nameSource !== 'manual') ||
      (g.pendingTypeChoice !== undefined && typeof g.pendingTypeChoice !== 'boolean')) throw new Error('分组附加信息格式错误')
  }
  const seen = new Set<string>()
  for (const [id, g] of Object.entries(value.groups)) {
    if (!validId(id) || !record(g) || (g.name !== undefined && typeof g.name !== 'string') || g.id !== id || !Array.isArray(g.wordIds) || typeof g.manual !== 'boolean' || !finite(g.createdAt) ||
      (g.kind !== undefined && g.kind !== 'single' && g.kind !== 'confusable')) throw new Error('分组格式错误')
    for (const wid of g.wordIds) {
      if (typeof wid !== 'string' || !Object.hasOwn(words, wid) || words[wid].groupId !== id || seen.has(wid)) throw new Error('单词与分组关系不一致')
      seen.add(wid)
    }
    validateExtra(g)
    groups[id] = g as unknown as WordGroup
  }
  if (seen.size !== Object.keys(words).length) throw new Error('存在没有分组的单词')
  const synonymSets: Record<string, SynonymSet> = {}
  if (value.synonymSets !== undefined && !record(value.synonymSets)) throw new Error('近义词群格式错误')
  for (const [id, g] of Object.entries(value.synonymSets ?? {})) {
    if (!validId(id) || !record(g) || g.id !== id || typeof g.name !== 'string' || typeof g.notes !== 'string' || !finite(g.createdAt) ||
      !Array.isArray(g.wordIds) || !g.wordIds.every(w => typeof w === 'string' && Object.hasOwn(words, w))) throw new Error('近义词群关系错误')
    validateExtra(g)
    const legacySource = isWordNetSource(g.notes)
    synonymSets[id] = { ...g, ...(legacySource ? {notes:'', provenance:g.provenance ?? g.notes, nameSource:g.nameSource ?? 'auto'} : {}), wordIds: [...new Set(g.wordIds)] } as unknown as SynonymSet
  }
  const customSets: NonNullable<LibraryState['customSets']> = {}
  if (value.customSets !== undefined && !record(value.customSets)) throw new Error('自定义组格式错误')
  for (const [id,g] of Object.entries(value.customSets ?? {})) {
    if (!validId(id) || !record(g) || g.id !== id || typeof g.name !== 'string' || typeof g.notes !== 'string' || !finite(g.createdAt) ||
      !Array.isArray(g.wordIds) || !g.wordIds.every(id => typeof id === 'string' && Object.hasOwn(words, id))) throw new Error('自定义组关系错误')
    validateExtra(g)
    customSets[id] = {...g, wordIds:[...new Set(g.wordIds)]} as unknown as SynonymSet
  }
  const stats: Record<string, WordStats> = {}
  if (value.stats !== undefined && !record(value.stats)) throw new Error('学习记录格式错误')
  for (const [id, st] of Object.entries(value.stats ?? {})) {
    if (!Object.hasOwn(words, id)) continue
    if (!record(st) || !finite(st.correct) || !finite(st.wrong) || !finite(st.level) || st.correct < 0 || st.wrong < 0 || st.level < 0 || st.level > 5 ||
      (st.lastSeen !== undefined && !finite(st.lastSeen)) || (st.dueAt !== undefined && !finite(st.dueAt)) ||
      (st.lastResult !== undefined && typeof st.lastResult !== 'boolean')) throw new Error('学习记录格式错误')
    if (st.memory !== undefined && (!record(st.memory) || !finite(st.memory.stability) || st.memory.stability < .1 || st.memory.stability > 365 || !finite(st.memory.difficulty) || st.memory.difficulty < 1 || st.memory.difficulty > 10 || !Number.isInteger(st.memory.lapses) || (st.memory.lapses as number) < 0)) throw new Error('复习计划格式错误')
    stats[id] = st as unknown as WordStats
  }
  const defaults = emptyLibrary()
  const settings = record(value.settings) ? value.settings : {}
  if (settings.synonymMode !== undefined && settings.synonymMode !== 'offline' && settings.synonymMode !== 'verified') throw new Error('近义词模式错误')
  if (settings.synonymApiKey !== undefined && (typeof settings.synonymApiKey !== 'string' || settings.synonymApiKey.length > SYNONYM_KEY_LIMIT)) throw new Error('近义词 API 配置错误')
  if (settings.threshold !== undefined && (!finite(settings.threshold) || settings.threshold < SHAPE_THRESHOLD.min || settings.threshold > SHAPE_THRESHOLD.max)) throw new Error('阈值格式错误')
  if (settings.dictProviders !== undefined && (!Array.isArray(settings.dictProviders) || !settings.dictProviders.every(p => record(p) && typeof p.id === 'string' && typeof p.label === 'string' && typeof p.enabled === 'boolean' && ['appId', 'apiKey', 'endpoint', 'glossPath'].every(k => p[k] === undefined || typeof p[k] === 'string')))) throw new Error('词典配置错误')
  const learning = record(value.learning) ? value.learning : defaults.learning
  if (typeof learning.enabled !== 'boolean' || !finite(learning.addCount) || !Array.isArray(learning.traces) || !learning.traces.every(t => record(t) && typeof t.id === 'string' && finite(t.at) && finite(t.suggested) && finite(t.previous) && finite(t.f1) && finite(t.wordCount) && finite(t.groupCount) && typeof t.applied === 'boolean')) throw new Error('阈值学习记录错误')
  const activity = record(value.activity) ? value.activity : {}
  if (!Object.values(activity).every(a => record(a) && finite(a.added) && finite(a.reviewed))) throw new Error('活动记录错误')
  if (value.relationArchive !== undefined && !Array.isArray(value.relationArchive)) throw new Error('关系归档格式错误')
  const relationArchive = value.relationArchive ?? []
  if (!relationArchive.every(g => record(g) && typeof g.id === 'string' && typeof g.name === 'string' && typeof g.notes === 'string' && finite(g.createdAt) && Array.isArray(g.wordIds) && g.wordIds.every(id => typeof id === 'string') && (g.kind === undefined || g.kind === 'shape' || g.kind === 'synonym' || g.kind === 'custom'))) throw new Error('关系归档格式错误')
  const state: LibraryState = {
    ...(relationArchive.length ? { relationArchive: relationArchive as unknown as ArchivedRelation[] } : {}),
    words, groups, stats, synonymSets, customSets,
    settings: { ...defaults.settings, ...settings } as LibraryState['settings'],
    learning: learning as unknown as LibraryState['learning'],
    activity: activity as LibraryState['activity'],
  }
  return relationsRepaired ? state : reconcileRelations(state, true)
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
