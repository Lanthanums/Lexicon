/**
 * Pure rules shared by the quiz UI and its tests.
 *
 * The UI never scores while the learner is typing: these helpers are called
 * once, when the learner submits a question.
 */

/** Groups of four or more need ceil(80%) correct words; groups of 1–3 need all. */
const SYNONYM_PASS_RATIO = 0.8

export type SynonymVerdict = 'correct' | 'missing' | 'wrong'

export interface SynonymMember {
  id: string
  text: string
}

interface SynonymEntry {
  wordId: string
  /** the member word as stored in the library */
  expected: string
  /** what the learner wrote, in the original casing/spacing */
  given: string
  verdict: SynonymVerdict
}

export interface SynonymEvaluation {
  /** one entry per member, in member order */
  entries: SynonymEntry[]
  /** number of distinct members written correctly */
  correct: number
  /** number of distinct members that were attempted but misspelled */
  wrong: number
  /** number of members left blank */
  missing: number
  /** number of non-empty input boxes (duplicates included) */
  filled: number
  /** correct words needed for this group to pass */
  required: number
  passed: boolean
  /** non-empty answers that repeated an already-correct member */
  duplicates: string[]
  /** answers that could not be attributed to any member */
  extraWrong: string[]
  total: number
}

/**
 * Canonical form for comparison only: trim, lowercase, normalise curly
 * apostrophes and collapse internal whitespace. The learner's raw input is
 * kept separately for the review screen, and is never rewritten in the box.
 */
export function normalizeAnswer(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\u2018\u2019`]/g, "'")
    .replace(/\s+/g, ' ')
}

/** Whether a single spelling attempt matches exactly (after normalisation). */
export function checkSpelling(given: string, expected: string): boolean {
  const normalized = normalizeAnswer(given)
  return normalized.length > 0 && normalized === normalizeAnswer(expected)
}

/** Correct words required for a group of `total` members to pass. */
export function requiredCorrect(total: number): number {
  if (!Number.isFinite(total) || total <= 0) return 0
  const n = Math.floor(total)
  if (n <= 3) return n
  return Math.ceil(n * SYNONYM_PASS_RATIO)
}

export function isPassingSynonymScore(correct: number, total: number): boolean {
  if (total <= 0) return false
  return correct >= requiredCorrect(total)
}

/** Compare already normalised answers for review. Unlike shape matching, a swap costs two edits. */
function misspellingDistance(left: string, right: string): number | undefined {
  if (left.length < right.length) return misspellingDistance(right, left)
  const limit = Math.max(2, Math.ceil(left.length * 0.4))
  if (left.length - right.length > limit) return

  // Common edges cannot change the ordinary Levenshtein distance.
  let start = 0
  while (start < right.length && left[start] === right[start]) start++
  let m = left.length
  let n = right.length
  while (n > start && left[m - 1] === right[n - 1]) {
    m--
    n--
  }
  if (n === start) return m - n

  let previous = new Array<number>(n - start + 1)
  let current = new Array<number>(n - start + 1)
  for (let j = 0; j <= n - start; j++) previous[j] = j
  for (let i = start; i < m; i++) {
    current[0] = i - start + 1
    let best = current[0]
    for (let j = 1; j <= n - start; j++) {
      const cost = left[i] === right[start + j - 1] ? 0 : 1
      current[j] = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + cost)
      best = Math.min(best, current[j])
    }
    if (best > limit) return
    const done = current
    current = previous
    previous = done
  }
  const distance = previous[n - start]
  return distance <= limit ? distance : undefined
}

interface PendingInput {
  raw: string
  normalized: string
  minimum: number
}

/** Find the first eligible slot at this distance, or remember when to try again. */
function matchAtDistance(
  input: PendingInput, distance: number, open: ReadonlySet<number>, expected: readonly string[],
): number | undefined {
  // The open set only shrinks. Its previous minimum remains a lower bound.
  if (input.minimum > distance) return
  input.minimum = Infinity
  for (const index of open) {
    const edits = misspellingDistance(input.normalized, expected[index])
    if (edits === undefined) continue
    if (edits === distance) return index
    input.minimum = Math.min(input.minimum, edits)
  }
}

/**
 * Score one synonym-group attempt.
 *
 * Every non-empty box may answer any member (the inputs are intentionally
 * unordered). Exact matches are assigned first, so a repeated word can never
 * create a second point. Remaining misspellings are paired with the closest
 * unfilled member *only for the review screen*; they never count as correct.
 */
export function evaluateSynonymAttempt(
  inputs: readonly string[],
  members: readonly SynonymMember[],
): SynonymEvaluation {
  const expected = members.map(member => normalizeAnswer(member.text))
  // Pop the earliest unclaimed slot, even if a legacy group has repeated spellings.
  const slots = new Map<string, number[]>()
  for (let i = expected.length - 1; i >= 0; i--) {
    const matches = slots.get(expected[i])
    if (matches) matches.push(i)
    else slots.set(expected[i], [i])
  }
  const assigned: Array<{ given: string; verdict: SynonymVerdict } | null> =
    expected.map(() => null)
  const unmatched = new Set<PendingInput>()
  const duplicates: string[] = []
  let filled = 0

  for (const raw of inputs) {
    const normalized = normalizeAnswer(raw)
    if (!normalized) continue
    filled++
    const matches = slots.get(normalized)
    const index = matches?.pop()
    if (index !== undefined) assigned[index] = { given: raw, verdict: 'correct' }
    else if (matches) duplicates.push(raw)
    else unmatched.add({ raw, normalized, minimum: 1 })
  }

  // Walk distances in ascending order, then input order and member order.
  // A matched member never reopens. Skip empty distance levels without storing
  // and sorting a potentially quadratic list of pairs.
  const open = new Set<number>()
  for (let i = 0; i < expected.length; i++) if (!assigned[i]) open.add(i)
  let distance = 1
  while (unmatched.size && open.size && Number.isFinite(distance)) {
    let next = Infinity
    for (const input of unmatched) {
      const index = matchAtDistance(input, distance, open, expected)
      if (index === undefined) {
        next = Math.min(next, input.minimum)
        continue
      }
      assigned[index] = { given: input.raw, verdict: 'wrong' }
      unmatched.delete(input)
      open.delete(index)
    }
    distance = next
  }
  const extraWrong = Array.from(unmatched, input => input.raw)

  const entries: SynonymEntry[] = members.map((member, index) => {
    const result = assigned[index]
    return {
      wordId: member.id,
      expected: member.text,
      given: result?.given ?? '',
      verdict: result?.verdict ?? 'missing',
    }
  })
  const correct = entries.filter((entry) => entry.verdict === 'correct').length
  const wrong = entries.filter((entry) => entry.verdict === 'wrong').length
  const missing = entries.filter((entry) => entry.verdict === 'missing').length
  const total = entries.length

  return {
    entries,
    correct,
    wrong,
    missing,
    filled,
    required: requiredCorrect(total),
    passed: isPassingSynonymScore(correct, total),
    duplicates,
    extraWrong,
    total,
  }
}

/** Per-word mastery delta for one synonym attempt, without touching the store. */
export function synonymWordResults(
  evaluation: SynonymEvaluation,
): Array<{ wordId: string; correct: boolean; verdict: SynonymVerdict }> {
  return evaluation.entries.map((entry) => ({
    wordId: entry.wordId,
    correct: entry.verdict === 'correct',
    verdict: entry.verdict,
  }))
}

/* ------------------------------------------------------------------ */
/* Spelling hints                                                      */
/* ------------------------------------------------------------------ */

export const SPELL_HINT_LIMIT = 3

interface SpellHintView {
  level: number
  /** false when the word has no phonetic entry (or it is whitespace) */
  phoneticAvailable: boolean
  /** honest explanation shown to the learner at this level */
  text: string | null
  /** whether the full answer is now visible */
  revealed: boolean
}

/**
 * Three escalating hints: first letter → phonetic → whole word.
 * A missing phonetic is reported honestly instead of being skipped silently.
 * The letter count is deliberately never exposed: that would turn the hint
 * into a length oracle.
 */
export function spellHintView(
  level: number,
  answer: string,
  phonetic?: string,
): SpellHintView {
  const step = Math.max(0, Math.min(SPELL_HINT_LIMIT, Math.floor(level)))
  const word = answer.trim()
  const first = word.slice(0, 1)
  const hasPhonetic = !!phonetic?.trim()

  if (step === 0) {
    return { level: 0, phoneticAvailable: hasPhonetic, text: null, revealed: false }
  }
  if (step === 1) {
    return {
      level: 1,
      phoneticAvailable: hasPhonetic,
      text: first ? `首字母是 “${first}”` : '这个词暂时没有可显示的首字母。',
      revealed: false,
    }
  }
  if (step === 2) {
    return {
      level: 2,
      phoneticAvailable: hasPhonetic,
      text: hasPhonetic
        ? `音标：${phonetic!.trim()}`
        : '这个词没有收录音标，无法提供音标提示。可以再点一次查看完整单词。',
      revealed: false,
    }
  }
  return {
    level: 3,
    phoneticAvailable: hasPhonetic,
    text: `完整单词：${word}`,
    revealed: true,
  }
}

export function nextSpellHint(level: number): number {
  return Math.min(SPELL_HINT_LIMIT, Math.max(0, Math.floor(level)) + 1)
}

/* ------------------------------------------------------------------ */
/* Small round helpers                                                 */
/* ------------------------------------------------------------------ */

/** Union the previous round's exclusions with this round's misses. */
export function mergeExcluded(
  previous: Iterable<string>,
  missed: Iterable<string>,
): Set<string> {
  const next = new Set(previous)
  for (const id of missed) if (id) next.add(id)
  return next
}
