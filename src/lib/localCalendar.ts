/** YYYY-MM-DD in the user's local calendar, where a learning day starts at midnight. */
export function dayKey(date = new Date()): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

/** A date-only ISO string parses as UTC. Local noon also avoids most midnight clock changes. */
export function localNoon(day: string) {
  return new Date(day + 'T12:00:00')
}

/** Use calendar offsets across daylight saving transitions. Review intervals still use elapsed time. */
export function localDayStart(timestamp: number, offset = 0) {
  const date = new Date(timestamp)
  if (offset) date.setDate(date.getDate() + offset)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}
