import type { LibrarySnapshot, WordSnapshot } from '../types'
import { memberWords, type RelationData } from './relations'
import { groupTitle, memberPreview } from './groupNames'
import { pickScheduled, type ReviewResult } from './memorySchedule'
import { prepareSpelling, similarityScore } from './similarity'
import { mergeExcluded, SPELL_HINT_LIMIT, synonymWordResults, type SynonymEvaluation, type SynonymMember } from './quizRules'

const DISTRACTORS = 3
const OPTION_SLOTS = Array.from({ length: DISTRACTORS + 1 }, (_, index) => index)
const SCOPE = { shape: 'group:', custom: 'custom:', synonym: 'set:' }

interface WordPrompt {
  key: string
  wordId: string
  prompt: string
  answer: string
  phonetic?: string
}

export interface ChoiceQuestion extends WordPrompt {
  mode: 'zh2en' | 'en2zh'
  /** First read ranks the missing distractors. The order is fixed when the round is drawn. */
  readonly options: ReadonlyArray<{ id: string; label: string }>
  /** Progressive recognition warm-up only counts misses toward mastery. */
  credit?: 'wrong-only'
}

export interface SpellingQuestion extends WordPrompt {
  mode: 'spell'
}

export interface SynonymQuestion {
  key: string
  mode: 'synonym'
  setId: string
  prompt: string
  members: SynonymMember[]
}

type WordQuestion = ChoiceQuestion | SpellingQuestion
export type Question = WordQuestion | SynonymQuestion
export type QuizMode = Question['mode'] | 'mixed' | 'progressive'

export interface AnswerRec {
  q: Question
  correct: boolean
  given: string
  skipped?: boolean
  synonym?: SynonymEvaluation
  hintUsed?: number
}

export interface RoundConfig {
  mode: QuizMode
  scope: string
  count: string
}

export function meaningOf(w: WordSnapshot): string {
  const g = w.gloss.trim()
  if (g && g.toLowerCase() !== w.text.toLowerCase()) return g
  const m = w.meanings.find((x) => x.zh?.trim())?.zh ?? w.meanings[0]?.en
  return m?.trim() || '（无释义）'
}

// Peers follow word-table order, which can differ from a group's display order.
// Every valid word has a nonblank spelling and meaningOf always has a fallback.
function indexChoices(words: WordSnapshot[]) {
  const groups = new Map<string, WordSnapshot[]>()
  const spellings = new Set<string>()
  const meanings = new Set<string>()
  for (const word of words) {
    const peers = groups.get(word.groupId)
    if (peers) peers.push(word)
    else groups.set(word.groupId, [word])
    if (spellings.size <= DISTRACTORS) spellings.add(word.text)
    if (meanings.size <= DISTRACTORS) meanings.add(meaningOf(word))
  }
  const enoughLabels = { zh2en: spellings.size > DISTRACTORS, en2zh: meanings.size > DISTRACTORS }
  let candidates: { word: WordSnapshot; spelling: ReturnType<typeof prepareSpelling> }[] | undefined

  function completeChoices(selected: WordSnapshot[], labelOf: (w: WordSnapshot) => string) {
    const needed = DISTRACTORS + 1 - selected.length
    if (!needed) return selected
    const word = selected[0]
    const seen = new Set(selected.map(labelOf))
    // Only the best occurrence of each label matters. Stable ties preserve library order.
    const best: { word: WordSnapshot; score: number; label: string }[] = []
    const spelling = prepareSpelling(word)
    candidates ??= words.map(w => ({ word: w, spelling: prepareSpelling(w) }))
    for (const candidate of candidates) {
      const other = candidate.word
      if (other.groupId === word.groupId) continue
      const floor = best[needed - 1]?.score ?? 0
      const score = similarityScore(spelling, candidate.spelling, floor)
      if (best.length === needed && score <= floor) continue
      const label = labelOf(other)
      if (seen.has(label) || !label.trim()) continue
      const previous = best.findIndex(pick => pick.label === label)
      if (previous >= 0) {
        if (best[previous].score >= score) continue
        best.splice(previous, 1)
      }
      best.push({ word: other, score, label })
      best.sort((a, b) => b.score - a.score)
      if (best.length > needed) best.pop()
    }
    return [...selected, ...best.map(pick => pick.word)]
  }

  return function planChoice(word: WordSnapshot, mode: ChoiceQuestion['mode']) {
    const peers = groups.get(word.groupId) ?? []
    const sameGroup = shuffle(peers.filter(w => w.id !== word.id))
    // Keep the same random draws even when the question must fall back to spelling.
    if (!enoughLabels[mode]) return
    const label = mode === 'zh2en' ? (w: WordSnapshot) => w.text : meaningOf
    const answer = label(word)
    const selected = [word]
    const seen = new Set([answer])
    for (const peer of sameGroup) {
      const value = label(peer)
      if (seen.has(value)) continue
      seen.add(value)
      selected.push(peer)
      if (selected.length > DISTRACTORS) break
    }

    // Reserve the option permutation now. Later reads consume no randomness, even out of order.
    const order = shuffle(OPTION_SLOTS)
    function build() {
      const options = completeChoices(selected, label)
      return order.map(index => ({ id: options[index].id, label: label(options[index]) }))
    }
    return choiceQuestion(word, mode, answer, selected.length === order.length ? build() : build)
  }
}

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

// Keep a completed answer independent of the pool, including in retry history.
function choiceQuestion(
  word: WordSnapshot,
  mode: ChoiceQuestion['mode'],
  answer: string,
  options: ChoiceQuestion['options'] | (() => ChoiceQuestion['options']),
): ChoiceQuestion {
  return {
    key: `${mode}:${word.id}`, mode, wordId: word.id,
    prompt: mode === 'zh2en' ? meaningOf(word) : word.text,
    phonetic: mode === 'en2zh' ? word.phonetic : undefined,
    get options() {
      if (typeof options === 'function') options = options()
      return options
    },
    answer,
  }
}

function synonymQuestion(state: RelationData, set: RelationData['synonymSets'][string]): SynonymQuestion | null {
  const words = memberWords(state.words, set.wordIds)
  if (words.length < 2) return null
  return {
    key: `synonym:${set.id}`, mode: 'synonym', setId: set.id,
    prompt: groupTitle('synonym', set, words),
    members: words.map(({ id, text }) => ({ id, text })),
  }
}

export function questionIsStale(state: RelationData, q: Question): boolean {
  if (q.mode !== 'synonym') {
    const live = state.words[q.wordId]
    return !live || (q.mode === 'en2zh' ? q.answer : q.prompt) !== meaningOf(live)
  }
  const set = state.synonymSets[q.setId]
  const current = set && synonymQuestion(state, set)
  return !current || current.prompt !== q.prompt ||
    current.members.length !== q.members.length ||
    current.members.some(({ id, text }, i) => id !== q.members[i].id || text !== q.members[i].text)
}

export interface RoundHistory {
  retries: AnswerRec[]
  words: string[]
  sets: string[]
}

/** An omitted value requests the complete menu. A missing or mismatched ID selects nothing. */
function scopeRows<T>(rows: Readonly<Record<string, T>>, prefix: string, value?: string) {
  if (value === undefined) return Object.values(rows)
  if (!value.startsWith(prefix)) return []
  const id = value.slice(prefix.length)
  return Object.hasOwn(rows, id) ? [rows[id]] : []
}

/** Counts, draws and retries share the same word and membership index. Each draw receives live review data. */
export function quizPool(state: RelationData) {
  type SynonymGroup = RelationData['synonymSets'][string]
  let words: WordSnapshot[] | undefined
  let synonyms: SynonymGroup[] | undefined
  const allWords = () => words ??= Object.values(state.words)

  function selectable(set: SynonymGroup) {
    let found = 0
    for (const id of set.wordIds) {
      if (state.words[id] && ++found === 2) return true
    }
    return false
  }

  function synonymGroups(value?: string) {
    if (value !== undefined) return scopeRows(state.synonymSets, SCOPE.synonym, value).filter(selectable)
    return synonyms ??= Object.values(state.synonymSets).filter(selectable).sort((a, b) => b.createdAt - a.createdAt)
  }

  let planChoice: ReturnType<typeof indexChoices> | undefined
  function wordQuestion(word: WordSnapshot, mode: WordQuestion['mode']): WordQuestion {
    if (mode !== 'spell') {
      planChoice ??= indexChoices(allWords())
      const choice = planChoice(word, mode)
      if (choice) return choice
    }
    // A short pool falls back to spelling. Phonetics remain behind hints.
    return {
      key: `spell:${word.id}`, mode: 'spell', wordId: word.id,
      prompt: meaningOf(word),
      phonetic: word.phonetic, answer: word.text,
    }
  }

  // A closed menu and a continuation both need only the original selection.
  function scopeChoices(mode: QuizMode, value?: string) {
    const choices: { value: string; label: string }[] = []
    if (value === undefined || value === 'all') {
      const label = mode === 'synonym' ? `全部近义组（${synonymGroups().length}）` : `全部单词（${allWords().length}）`
      choices.push({ value: 'all', label })
      if (value === 'all') return choices
    }
    if (mode === 'synonym') {
      for (const set of synonymGroups(value)) {
        const members = memberWords(state.words, set.wordIds)
        const title = groupTitle('synonym', set, members)
        choices.push({ value: SCOPE.synonym + set.id, label: `${title}（${members.length} 词）` })
      }
      return choices
    }
    const shapes = scopeRows(state.groups, SCOPE.shape, value)
      .filter(group => group.kind !== 'single' && group.wordIds.length > 1)
      .sort((a, b) => b.wordIds.length - a.wordIds.length)
    for (const group of shapes) {
      const members = memberWords(state.words, group.wordIds)
      choices.push({ value: SCOPE.shape + group.id, label: `${memberPreview(members)}（${members.length}）` })
    }
    for (const group of scopeRows(state.customSets ?? {}, SCOPE.custom, value)) {
      const title = groupTitle('custom', group, memberWords(state.words, group.wordIds))
      choices.push({ value: SCOPE.custom + group.id, label: `${title}（${group.wordIds.length}）` })
    }
    return choices
  }

  function wordsInScope(scope: string) {
    if (scope.startsWith(SCOPE.custom)) {
      const [group] = scopeRows(state.customSets ?? {}, SCOPE.custom, scope)
      return memberWords(state.words, group?.wordIds ?? [])
    }
    const [group] = scopeRows(state.groups, SCOPE.shape, scope)
    return group ? memberWords(state.words, group.wordIds) : allWords()
  }

  function setsInScope(scope: string) {
    return synonymGroups(scope.startsWith(SCOPE.synonym) ? scope : undefined)
  }

  function available(mode: QuizMode, scope: string) {
    return mode === 'synonym' ? setsInScope(scope).length : wordsInScope(scope).length
  }

  function draw(
    { mode, scope, count }: RoundConfig, stats: LibrarySnapshot['stats'], excluded?: RoundHistory,
  ): Question[] {
    const limit = (size: number) => Math.min(Number(count) || size, size)
    if (mode === 'synonym') {
      const blocked = new Set(excluded?.sets)
      const pool = setsInScope(scope).filter(set => !blocked.has(set.id))
      return pickScheduled(pool, set => set.wordIds.map(id => stats[id]), limit(pool.length))
        .map(set => synonymQuestion(state, set)).filter(q => q !== null)
    }
    const blocked = new Set(excluded?.words)
    const pool = wordsInScope(scope).filter(word => !blocked.has(word.id))
    const picked = pickScheduled(pool, word => [stats[word.id]], limit(pool.length))
    if (mode === 'progressive') {
      const warmUp = picked.map((word, i) => {
        const q = wordQuestion(word, i % 2 === 0 ? 'zh2en' : 'en2zh')
        if (q.mode !== 'spell') q.credit = 'wrong-only'
        return q
      })
      return [...warmUp, ...shuffle(picked).map(word => wordQuestion(word, 'spell'))]
    }
    const modes: WordQuestion['mode'][] = mode === 'mixed' ? ['zh2en', 'en2zh', 'spell'] : [mode]
    return picked.map((word, i) => wordQuestion(word, modes[i % modes.length]))
  }

  function retry(records: AnswerRec[]) {
    const questions: Question[] = []
    for (const { q } of records) {
      if (q.mode === 'synonym') {
        const set = state.synonymSets[q.setId]
        const next = set && synonymQuestion(state, set)
        if (next) questions.push(next)
      } else if (state.words[q.wordId]) {
        questions.push(wordQuestion(state.words[q.wordId], q.mode))
      }
    }
    return questions
  }
  return { scopeChoices, available, draw, retry }
}

/** The progress bar and final grade count the same attempts. Credit and retry eligibility differ. */
export function scoreRound(answers: readonly AnswerRec[]) {
  let answered = 0, correct = 0, hinted = false
  for (const answer of answers) {
    if (answer.skipped) continue
    answered++
    if (answer.correct) correct++
    if (answer.hintUsed) hinted = true
  }
  const percent = answered ? Math.round((correct / answered) * 100) : 0
  return { answers, answered, correct, skipped: answers.length - answered, hinted, percent }
}

/** Feedback can say correct even when a hint or warm-up suppresses credit. */
export function masteryResults({ q, correct, skipped, synonym, hintUsed = 0 }: AnswerRec): ReviewResult[] {
  if (skipped) return []
  if (synonym) return synonymWordResults(synonym)
  if (q.mode === 'synonym' || (correct && q.mode !== 'spell' && q.credit === 'wrong-only')) return []
  if (correct && hintUsed > 0 && hintUsed < SPELL_HINT_LIMIT) return []
  return [{ wordId: q.wordId, correct: correct && hintUsed === 0 }]
}

/** Retry keeps the latest attempt per question. Exclusions remember every miss. */
export function finishRound(previous: RoundHistory, records: AnswerRec[]): RoundHistory {
  const retries = new Map(previous.retries.map(record => [record.q.key, record]))
  const words: string[] = []
  const sets: string[] = []
  for (const record of records) {
    if (record.skipped) continue
    const { q, correct, hintUsed, synonym } = record
    if (correct && !hintUsed && !synonym?.entries.some(entry => entry.verdict !== 'correct')) {
      retries.delete(q.key)
      continue
    }
    retries.set(q.key, record)
    if (q.mode === 'synonym') sets.push(q.setId)
    else words.push(q.wordId)
  }
  return {
    retries: [...retries.values()],
    words: [...mergeExcluded(previous.words, words)],
    sets: [...mergeExcluded(previous.sets, sets)],
  }
}
