/**
 * Orthographic + phonetic similarity for confusable-word clustering.
 *
 * score ∈ [0, 1]; homophones (identical IPA) always score 1.
 */

export const SHAPE_THRESHOLD = Object.freeze({ min: .5, max: .95, step: .01, initial: .7 })

// Historical traces can contain other values. Only current settings use these bounds.
export function isShapeThreshold(value: unknown): value is number {
  return typeof value === 'number' && value >= SHAPE_THRESHOLD.min && value <= SHAPE_THRESHOLD.max
}

/** Damerau–Levenshtein distance (optimal string alignment). */
export function editDistance(a: string, b: string): number {
  const m = a.length
  const n = b.length
  if (m === 0) return n
  if (n === 0) return m
  // Optimal string alignment only reads the two preceding rows.
  if (n > m) return editDistance(b, a)
  let older = new Uint32Array(n + 1)
  let previous = new Uint32Array(n + 1)
  for (let j = 1; j <= n; j++) previous[j] = j
  let current = new Uint32Array(n + 1)
  for (let i = 1; i <= m; i++) {
    current[0] = i
    const unit = a.charCodeAt(i - 1)
    for (let j = 1; j <= n; j++) {
      const cost = unit === b.charCodeAt(j - 1) ? 0 : 1
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost)
      if (i > 1 && j > 1 && unit === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === b.charCodeAt(j - 1)) {
        current[j] = Math.min(current[j], older[j - 2] + 1)
      }
    }
    const reusable = older
    older = previous
    previous = current
    current = reusable
  }
  return previous[n]
}

function longestCommonSubstring(a: string, b: string): number {
  const m = a.length
  const n = b.length
  if (m === 0 || n === 0) return 0
  if (n > m) return longestCommonSubstring(b, a)
  const lengths = new Uint32Array(n + 1)
  let best = 0
  for (let i = 1; i <= m; i++) {
    const unit = a.charCodeAt(i - 1)
    for (let j = n; j >= 1; j--) {
      lengths[j] = unit === b.charCodeAt(j - 1) ? lengths[j - 1] + 1 : 0
      if (lengths[j] > best) best = lengths[j]
    }
  }
  return best
}

function commonPrefix(a: string, b: string, offsetA = 0, offsetB = 0): number {
  let length = 0
  while (offsetA + length < a.length && offsetB + length < b.length &&
         a[offsetA + length] === b[offsetB + length]) length++
  return length
}

function commonSuffix(a: string, b: string): number {
  let i = 0
  while (
    i < a.length &&
    i < b.length &&
    a[a.length - 1 - i] === b[b.length - 1 - i]
  )
    i++
  return i
}

/** Strip stress marks / length marks / separators so homophones compare equal. */
function normalizePhonetic(p?: string): string {
  if (!p) return ''
  return p
    .normalize('NFD')
    .replace(/\p{M}/gu, '') // combining diacritics (e.g. ̯ under aʊ̯)
    .replace(/[ˈˌː.\s\-/[\]()‿]/g, '')
    .replace(/r$/g, '') // rhotic vs non-rhotic tail tolerance
    .toLowerCase()
}

// Old imports can contain much longer strings. Automatic grouping has always skipped
// their quadratic comparison, while still allowing identical spellings and homophones.
const AUTOMATIC_LENGTH_LIMIT = 256

export function prepareSpelling({ text, phonetic }: { text: string; phonetic?: string }) {
  return {
    text, pronunciation: normalizePhonetic(phonetic),
    // Use UTF-16 units, as in editDistance, including punctuation and repeated letters.
    ordered: text.length <= AUTOMATIC_LENGTH_LIMIT ? text.split('').sort().join('') : undefined,
  }
}

type Spelling = ReturnType<typeof prepareSpelling>

function equalSpellingOrSound(a: Spelling, b: Spelling) {
  return a.text === b.text || (a.pronunciation !== '' && a.pronunciation === b.pronunciation)
}

function prefixBoost(base: number, sharedStart: number, length: number) {
  return sharedStart >= 4 && sharedStart * 2 >= length
    ? base + (1 - base) * (sharedStart / length) * 0.6
    : base
}

// Either sorted suffix can run out of units needed to reach the floor.
function commonUnits(a: string, b: string, required: number) {
  let i = 0, j = 0, count = 0
  while (i < a.length && j < b.length) {
    const left = a.charCodeAt(i), right = b.charCodeAt(j)
    if (left === right) { i++; j++; count++ }
    else if (left < right) {
      i++
      if (count + a.length - i < required) return 0
    } else {
      j++
      if (count + b.length - j < required) return 0
    }
  }
  return count
}

/** Exact for all scores at or above the requested floor. Smaller scores return zero. */
export function similarityScore(left: Spelling, right: Spelling, minimum = 0): number {
  if (equalSpellingOrSound(left, right)) return 1
  const a = left.text, b = right.text
  const maxLen = Math.max(a.length, b.length)
  const prefix = commonPrefix(a, b)
  // Compare substantial shared beginnings, allowing a single extra letter
  // after the first two characters (e.g. leth- and leath-).
  const sharedStart = prefix < 2 ? prefix : prefix + Math.max(
    commonPrefix(a, b, prefix + 1, prefix),
    commonPrefix(a, b, prefix, prefix + 1),
  )
  if (minimum > 0) {
    // Every matching run and each edge fit inside the common multiset. Each edit can
    // supply at most one absent unit. Apply the same prefix boost to this upper bound.
    const shorter = Math.min(a.length, b.length)
    if (prefixBoost(shorter / maxLen, sharedStart, maxLen) + Number.EPSILON < minimum) return 0
    if (left.ordered !== undefined && right.ordered !== undefined) {
      // Without a shared start no boost is possible. Leave room for rounding
      // both the original score and the conversion from ratio to units.
      const required = sharedStart ? 0 : (minimum - 2 * Number.EPSILON) * maxLen
      const common = commonUnits(left.ordered, right.ordered, required)
      if (prefixBoost(common / maxLen, sharedStart, maxLen) + Number.EPSILON < minimum) return 0
    }
  }
  const levSim = 1 - editDistance(a, b) / maxLen
  const lcsRatio = longestCommonSubstring(a, b) / maxLen
  const edge = (prefix + commonSuffix(a, b)) / (2 * maxLen)

  // Edit similarity sets the floor ("one letter off" in a 5-letter word is
  // already 0.8); shared runs & shared edges push look-alikes higher.
  const blend = 0.62 * levSim + 0.23 * lcsRatio + 0.15 * edge
  const score = Math.max(prefixBoost(levSim, sharedStart, maxLen), blend)
  return score >= minimum ? score : 0
}

/** The same eligibility and threshold apply to automatic entry, drag suggestions and reclustering. */
export function shapeScore(a: Spelling, b: Spelling, threshold: number) {
  if (a.ordered === undefined || b.ordered === undefined) return equalSpellingOrSound(a, b) ? 1 : 0
  return similarityScore(a, b, threshold)
}

/* ---------------- clustering ---------------- */

interface ClusterInput {
  id: string
  text: string
  phonetic?: string
}

export interface ReclusterRequest {
  words: ClusterInput[]
  threshold: number
  locked: readonly (readonly string[])[]
}

// Both the learner and the reclustering worker need transitive components.
// Their policies for curated groups remain different.
export function wordPartition(size: number) {
  const parent = Int32Array.from({ length: size }, (_, i) => i)
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]]
      x = parent[x]
    }
    return x
  }
  const union = (x: number, y: number) => {
    const rx = find(x)
    const ry = find(y)
    if (rx !== ry) parent[ry] = rx
  }
  return { find, union }
}

/**
 * Union-find clustering of words by pairwise similarity.
 * `lockedSets` are groups that must stay united (manual groups).
 */
export function clusterWords(
  words: ClusterInput[],
  threshold: number,
  lockedSets: readonly (readonly string[])[] = [],
): string[][] {
  const index = new Map(words.map((w, i) => [w.id, i]))
  const { find, union } = wordPartition(words.length)

  // locked (manual) sets first
  for (const set of lockedSets) {
    const ids = set
      .map((id) => index.get(id))
      .filter((i): i is number => i !== undefined)
    for (let i = 1; i < ids.length; i++) union(ids[0], ids[i])
  }

  // Explicitly curated groups retain their members and order.
  const locked = new Set(lockedSets.flat())
  const candidates = words.flatMap((word, index) =>
    locked.has(word.id) ? [] : [{ index, spelling: prepareSpelling(word) }],
  )
  for (let i = 0; i < candidates.length; i++) {
    const left = candidates[i]
    for (let j = i + 1; j < candidates.length; j++) {
      const right = candidates[j]
      if (find(left.index) === find(right.index)) continue
      if (shapeScore(left.spelling, right.spelling, threshold)) union(left.index, right.index)
    }
  }

  const buckets = new Map<number, string[]>()
  words.forEach((w, i) => {
    const r = find(i)
    if (!buckets.has(r)) buckets.set(r, [])
    buckets.get(r)!.push(w.id)
  })
  const ordered = new Map(lockedSets.filter(ids => ids.length && index.has(ids[0]))
    .map(ids => [find(index.get(ids[0])!), ids.filter(id => index.has(id))]))
  return [...buckets].map(([root, ids]) => ordered.get(root) ?? ids)
}
