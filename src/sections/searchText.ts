const graphemes = new Intl.Segmenter()

/** Search the same lowercased string as the index. Return offsets into the original display text. */
export function* searchMatches(text: string, needle: string) {
  if (!needle) return
  const lower = text.toLocaleLowerCase()
  let at = lower.indexOf(needle)
  if (at < 0) return
  if (lower.length === text.length) {
    while (at >= 0) {
      yield { start: at, end: at + needle.length }
      at = lower.indexOf(needle, at + needle.length)
    }
    return
  }

  // Casing can expand or contract a character, e.g. İ becomes i plus a combining dot.
  // Advance only to the last match. Never mark a fraction of an expanded character twice.
  let offset = 0
  let start: number | undefined
  for (const { segment, index } of graphemes.segment(text)) {
    offset += segment.toLocaleLowerCase().length
    if (at >= offset) continue
    start ??= index
    if (at + needle.length > offset) continue
    yield { start, end: index + segment.length }
    at = lower.indexOf(needle, offset)
    if (at < 0) return
    start = undefined
  }
}

export function searchExcerpt(text: string, needle: string) {
  const at = searchMatches(text, needle).next().value?.start ?? -1
  const centered = at > 80
  const end = centered ? at + 110 : 145
  if (!centered && end >= text.length) return text
  const segments = graphemes.segment(text)
  const from = centered ? segments.containing(at - 35)!.index : 0
  const last = segments.containing(end - 1)
  const to = last ? last.index + last.segment.length : text.length
  return (centered ? '…' : '') + text.slice(from, to) + (!centered && to < text.length ? '…' : '')
}
