export const RELATION_KINDS = Object.freeze(['shape', 'synonym', 'custom'] as const)
export type GroupKind = (typeof RELATION_KINDS)[number]
export interface GroupRef { kind: GroupKind | 'isolated'; id: string }
export interface DragItem { ref: GroupRef; wordId?: string }

export interface WordMeaning {
  pos: string
  en: string
  zh?: string
}

export interface Word {
  id: string
  /** New entries are normalized. Imports retain original spelling. Use entryText for duplicate checks. */
  text: string
  phonetic?: string
  /** primary Chinese gloss, editable */
  gloss: string
  meanings: WordMeaning[]
  groupId: string
  addedAt: number
  source: 'api' | 'manual'
  usageNote?: string
  example?: string
}

export type LookupResult = Pick<Word, 'text' | 'phonetic' | 'gloss' | 'meanings'>

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Shared dictionary payload. The library requires additional identity and history fields. */
export function hasDefinition(row: Record<string, unknown>): row is Record<string, unknown> & Pick<Word, 'text' | 'gloss' | 'meanings'> {
  return typeof row.text === 'string' && typeof row.gloss === 'string' &&
    Array.isArray(row.meanings) && row.meanings.every(meaning =>
      isRecord(meaning) && typeof meaning.pos === 'string' && typeof meaning.en === 'string' &&
      (meaning.zh === undefined || typeof meaning.zh === 'string'))
}

export interface WordGroup {
  /** Independent from manual, which locks membership during reclustering. */
  nameSource?: SynonymSet['nameSource']
  notes?: string
  provenance?: string
  name?: string
  kind?: 'confusable' | 'single'
  id: string
  wordIds: string[]
  /** manual groups are preserved when re-clustering by threshold */
  manual: boolean
  createdAt: number
}

export interface WordStats {
  memory?: { stability: number; difficulty: number; lapses: number }
  dueAt?: number
  correct: number
  wrong: number
  /** 0–5 displayed mastery; memory.stability controls review intervals. */
  level: number
  lastSeen?: number
  lastResult?: boolean
}

export interface DictProviderConfig {
  /** 'youdao-web' | 'wiktionary' | 'baidu' | 'youdao-cloud' | 'custom' */
  id: string
  label: string
  enabled: boolean
  appId?: string
  apiKey?: string
  /** custom: URL template with {word} {appid} {key} placeholders */
  endpoint?: string
  /** custom: dot path to the gloss field in a JSON response */
  glossPath?: string
}

export const SYNONYM_MODES = Object.freeze(['offline', 'verified'] as const)

export interface Settings {
  synonymMode?: (typeof SYNONYM_MODES)[number]
  synonymApiKey?: string
  /** 0.5 – 0.95, similarity required for auto-grouping */
  threshold: number
  /** dictionary providers, tried in list order */
  dictProviders: DictProviderConfig[]
}

/** one recorded threshold-learning observation */
export interface LearningTrace {
  id: string
  at: number
  /** threshold in effect when the trace was produced */
  previous: number
  /** threshold the learner recommends */
  suggested: number
  /** pairwise F1 of the suggested threshold against current grouping */
  f1: number
  wordCount: number
  groupCount: number
  applied: boolean
  /** user has seen/dismissed the top notification for this trace */
  ack?: boolean
}

export interface LearningState {
  /** master switch for threshold learning */
  enabled: boolean
  /** successful word adds observed so far */
  addCount: number
  /** newest first, capped */
  traces: LearningTrace[]
}

type Immutable<T> = T extends object ? { readonly [K in keyof T]: Immutable<T[K]> } : T

/** Readers may retain a snapshot. Mutations require a private LibraryState draft. */
export type LibrarySnapshot = Immutable<LibraryState>
export type WordSnapshot = Immutable<Word>

export interface LibraryState {
  customSets?: Record<string, CustomSet>
  relationArchive?: ArchivedRelation[]
  synonymSets: Record<string, SynonymSet>
  words: Record<string, Word>
  groups: Record<string, WordGroup>
  stats: Record<string, WordStats>
  settings: Settings
  learning: LearningState
  /** per-day activity, keyed by local date YYYY-MM-DD */
  activity: Record<string, { added: number; reviewed: number }>
}

export interface SynonymSet {
  provenance?: string
  nameSource?: 'auto' | 'manual'
  /** Retained when reading historical backups. Dragging now chooses the type before saving. */
  pendingTypeChoice?: boolean
  id: string
  name: string
  notes: string
  wordIds: string[]
  createdAt: number
}

export interface ArchivedRelation extends SynonymSet {
  kind?: GroupKind
}

type CustomSet = SynonymSet
