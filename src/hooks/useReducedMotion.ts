import { useSyncExternalStore } from 'react'

const query = '(prefers-reduced-motion: reduce)'
const media = window.matchMedia(query)
const snapshot = () => media.matches

function subscribe(listener: () => void) {
  media.addEventListener('change', listener)
  return () => media.removeEventListener('change', listener)
}

export function useReducedMotion() {
  return useSyncExternalStore(subscribe, snapshot, () => true)
}
