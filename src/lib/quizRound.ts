import type { LibraryState, QuizMode, SynonymSet, Word } from '../types'
import { groupTitle } from './groupNames'
import { pickScheduled, type ReviewResult } from './memorySchedule'
import { wordSimilarity } from './similarity'
import { mergeExcluded, SPELL_HINT_LIMIT, synonymWordResults, type SynonymEvaluation } from './quizRules'

type QMode = 'zh2en' | 'en2zh' | 'spell' | 'synonym'
type WordMode = 'zh2en' | 'en2zh' | 'spell'

export interface Question {
  key: string
  mode: QMode
  wordId?: string
  setId?: string
  setName?: string
  prompt: string
  sub?: string
  phonetic?: string
  options?: Array<{ id: string; label: string }>
  answer: string
  members?: Array<{ id: string; text: string }>
  /** 'wrong-only': recognition warm-up in progressive mode — a correct pick
      proves little, so only a miss touches the mastery stats */
  credit?: 'wrong-only'
}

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

export function meaningOf(w: Word): string {
  const g = w.gloss.trim()
  if (g && g.toLowerCase() !== w.text.toLowerCase()) return g
  const m = w.meanings.find((x) => x.zh?.trim())?.zh ?? w.meanings[0]?.en
  return m?.trim() || '（无释义）'
}

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}


function membersOf(state: LibraryState, set: SynonymSet) {
  return set.wordIds.map(id => state.words[id]).filter(Boolean)
    .map(({ id, text }) => ({ id, text }))
}

function synonymQuestion(state: LibraryState, set: SynonymSet): Question | null {
  const members = membersOf(state, set)
  if (members.length < 2) return null
  const name = groupTitle(state, { kind: 'synonym', id: set.id })
  return {
    key: `synonym:${set.id}`, mode: 'synonym', setId: set.id, setName: name,
    prompt: name, answer: members.map(member => member.text).join(' · '), members,
  }
}

export function questionIsStale(state: LibraryState, q: Question): boolean {
  if (q.mode !== 'synonym') {
    const live = q.wordId && state.words[q.wordId]
    return !live || (q.mode === 'en2zh' ? q.answer : q.prompt) !== meaningOf(live)
  }
  const set = q.setId && state.synonymSets[q.setId]
  const current = set && synonymQuestion(state, set)
  return !current || current.setName !== q.setName ||
    current.members?.length !== q.members?.length ||
    !!current.members?.some(({ id, text }, i) => id !== q.members?.[i].id || text !== q.members[i].text)
}

function distractorsFor(allWords: Word[], word: Word, labelOf: (w: Word) => string): Word[] {
  const others = allWords.filter((w) => w.id !== word.id)
  const sameGroup = others.filter((w) => w.groupId === word.groupId)
  const scored = others
    .filter((w) => w.groupId !== word.groupId)
    .map((w) => ({
      w,
      s: wordSimilarity(word.text, w.text, word.phonetic, w.phonetic).score,
    }))
    .sort((a, b) => b.s - a.s)
    .map((x) => x.w)
  const ordered = [...shuffle(sameGroup), ...scored]
  const seen = new Set<string>([labelOf(word)])
  const out: Word[] = []
  for (const w of ordered) {
    const label = labelOf(w)
    if (!seen.has(label) && label.trim()) {
      seen.add(label)
      out.push(w)
    }
    if (out.length >= 3) break
  }
  return out
}


function wordQuestion(words: Word[], word: Word, mode: WordMode): Question {
  if (mode !== 'spell') {
    const label = mode === 'zh2en' ? (w: Word) => w.text : meaningOf
    const others = distractorsFor(words, word, label)
    if (others.length === 3) {
      return {
        key: `${mode}:${word.id}`, mode, wordId: word.id,
        prompt: mode === 'zh2en' ? meaningOf(word) : word.text,
        sub: mode === 'zh2en' ? '选择对应的英文单词' : word.phonetic,
        options: shuffle([word, ...others].map(w => ({ id: w.id, label: label(w) }))),
        answer: label(word),
      }
    }
  }
  // A short pool falls back to spelling. Phonetics remain behind hints.
  return {
    key: `spell:${word.id}`, mode: 'spell', wordId: word.id,
    prompt: meaningOf(word), sub: word.meanings[0]?.pos || undefined,
    phonetic: word.phonetic, answer: word.text,
  }
}

export interface RoundHistory {
  retries: AnswerRec[]
  words: string[]
  sets: string[]
}

/** Scope counts, draws and retries must all use the same live library. */
export function quizPool(state: LibraryState) {
  const allWords = Object.values(state.words)
  const confusableGroups = Object.values(state.groups)
    .filter(g => g.kind !== 'single' && g.wordIds.length > 1)
    .sort((a, b) => b.wordIds.length - a.wordIds.length)
  const synonymGroups = Object.values(state.synonymSets)
    .filter(set => set.wordIds.filter(id => state.words[id]).length >= 2)
    .sort((a, b) => b.createdAt - a.createdAt)

  function wordsInScope(scope: string) {
    if (scope.startsWith('custom:')) {
      return (state.customSets?.[scope.slice(7)]?.wordIds ?? []).map(id => state.words[id]).filter(Boolean)
    }
    const group = scope.startsWith('group:') && state.groups[scope.slice(6)]
    return group ? group.wordIds.map(id => state.words[id]).filter(Boolean) : allWords
  }

  function setsInScope(scope: string) {
    return scope.startsWith('set:') ? synonymGroups.filter(set => set.id === scope.slice(4)) : synonymGroups
  }

  function available(mode: QuizMode, scope: string) {
    return mode === 'synonym' ? setsInScope(scope).length : wordsInScope(scope).length
  }

  function draw({ mode, scope, count }: RoundConfig, excluded?: RoundHistory): Question[] {
    const limit = (size: number) => Math.min(Number(count) || size, size)
    if (mode === 'synonym') {
      const blocked = new Set(excluded?.sets)
      const pool = setsInScope(scope).filter(set => !blocked.has(set.id))
      return pickScheduled(pool, set => set.wordIds.map(id => state.stats[id]), limit(pool.length))
        .map(set => synonymQuestion(state, set)).filter(q => q !== null)
    }
    const blocked = new Set(excluded?.words)
    const pool = wordsInScope(scope).filter(word => !blocked.has(word.id))
    const picked = pickScheduled(pool, word => [state.stats[word.id]], limit(pool.length))
    if (mode === 'progressive') {
      const warmUp = picked.map((word, i) => {
        const q = wordQuestion(allWords, word, i % 2 === 0 ? 'zh2en' : 'en2zh')
        if (q.mode !== 'spell') q.credit = 'wrong-only'
        return q
      })
      return [...warmUp, ...shuffle(picked).map(word => wordQuestion(allWords, word, 'spell'))]
    }
    const modes: WordMode[] = mode === 'mixed' ? ['zh2en', 'en2zh', 'spell'] : [mode]
    return picked.map((word, i) => wordQuestion(allWords, word, modes[i % modes.length]))
  }

  function retry(records: AnswerRec[]) {
    const questions: Question[] = []
    for (const { q } of records) {
      if (q.mode === 'synonym') {
        const set = q.setId && state.synonymSets[q.setId]
        const next = set && synonymQuestion(state, set)
        if (next) questions.push(next)
      } else if (q.wordId && state.words[q.wordId]) {
        questions.push(wordQuestion(allWords, state.words[q.wordId], q.mode))
      }
    }
    return questions
  }
  return { totalWords: allWords.length, confusableGroups, synonymGroups, available, draw, retry }
}

/** Feedback can say correct even when a hint or warm-up suppresses credit. */
export function masteryResults({ q, correct, skipped, synonym, hintUsed = 0 }: AnswerRec): ReviewResult[] {
  if (skipped) return []
  if (synonym) return synonymWordResults(synonym)
  if (!q.wordId || (correct && q.credit === 'wrong-only')) return []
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
    if (q.setId) sets.push(q.setId)
    else if (q.wordId) words.push(q.wordId)
  }
  return {
    retries: [...retries.values()],
    words: [...mergeExcluded(previous.words, words)],
    sets: [...mergeExcluded(previous.sets, sets)],
  }
}
