import backgrounds from '../../shared/appearance.json'
import { getDesktopBridge, type Appearance } from './desktop'

// Optional view preferences use the existing browser keys, independently of library backups.
const GUIDE_KEY = 'lexicon-guide-v3'

export function tourDone() {
  try { return !!localStorage.getItem(GUIDE_KEY) } catch { return true }
}

export function markTourDone(completed: boolean) {
  try { localStorage.setItem(GUIDE_KEY, completed ? 'complete' : 'dismissed') } catch { /* optional preference */ }
}

export const APPEARANCES = Object.freeze(Object.keys(backgrounds) as Appearance[])
const APPEARANCE_KEY = 'lexicon-appearance'
const EVENT = 'lexicon-appearance-change'
const media = window.matchMedia('(prefers-color-scheme: dark)')

// Selection drives the controls. A change in system colors can affect the theme alone.
export function getAppearance(): Appearance {
  try {
    const value = localStorage.getItem(APPEARANCE_KEY)
    return APPEARANCES.find(mode => mode === value) ?? 'system'
  } catch { /* System appearance is also available without storage. */ }
  return 'system'
}

// A media query can already report the next scheme before its change event.
// Render notifications with the scheme applied to the rest of the page.
export function getAppliedTheme() {
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light'
}

function applyAppearance() {
  const appearance = getAppearance()
  const dark = appearance === 'system' ? media.matches : appearance === 'dark'
  document.documentElement.classList.toggle('dark', dark)
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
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
  try { localStorage.setItem(APPEARANCE_KEY, value) } catch { return false }
  window.dispatchEvent(new Event(EVENT))
  return true
}
