import { getDesktopBridge } from './desktop'

export type Appearance = 'system' | 'light' | 'dark'
const KEY = 'lexicon-appearance'
const EVENT = 'lexicon-appearance-change'
const media = window.matchMedia('(prefers-color-scheme: dark)')
const selections = {
  light: { appearance: 'light', resolved: 'light' },
  dark: { appearance: 'dark', resolved: 'dark' },
  system: {
    light: { appearance: 'system', resolved: 'light' },
    dark: { appearance: 'system', resolved: 'dark' },
  },
} as const

function preference(): Appearance {
  try {
    const value = localStorage.getItem(KEY)
    if (value === 'light' || value === 'dark') return value
  } catch { /* System appearance is also available without storage. */ }
  return 'system'
}

export function getAppearance() {
  const selected = preference()
  return selected === 'system' ? selections.system[media.matches ? 'dark' : 'light'] : selections[selected]
}

function applyAppearance() {
  const { appearance, resolved } = getAppearance()
  document.documentElement.classList.toggle('dark', resolved === 'dark')
  document.documentElement.style.colorScheme = resolved
  void getDesktopBridge()?.setTheme(appearance).catch(() => { /* CSS remains usable. */ })
}

export function subscribeAppearance(listener: () => void) {
  media.addEventListener('change', listener)
  window.addEventListener('storage', listener)
  window.addEventListener(EVENT, listener)
  return () => {
    media.removeEventListener('change', listener)
    window.removeEventListener('storage', listener)
    window.removeEventListener(EVENT, listener)
  }
}

export function initializeAppearance() {
  applyAppearance()
  return subscribeAppearance(applyAppearance)
}

export function setAppearance(value: Appearance): boolean {
  try { localStorage.setItem(KEY, value) } catch { return false }
  window.dispatchEvent(new Event(EVENT))
  return true
}
