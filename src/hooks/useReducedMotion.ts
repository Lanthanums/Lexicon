import { useSyncExternalStore } from 'react'

const media = window.matchMedia('(prefers-reduced-motion: reduce)')
const snapshot = () => media.matches

function subscribe(listener: () => void) {
  media.addEventListener('change', listener)
  return () => media.removeEventListener('change', listener)
}

export function useReducedMotion() {
  return useSyncExternalStore(subscribe, snapshot, () => true)
}

/** Read at the actual scroll, including delayed positioning after a layout change. */
export function preferredScrollBehavior(): ScrollBehavior {
  return snapshot() ? 'instant' : 'smooth'
}
