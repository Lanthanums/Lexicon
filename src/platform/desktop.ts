export type Appearance = keyof typeof import('../../shared/appearance.json')

// Declare the host only in this module. Other renderer code sees an ordinary Window.
interface DesktopWindow extends Window {
  readonly lexicon?: {
    saveBeforeImport(raw: string): Promise<void>
    finishBeforeImport?(keep: boolean): Promise<void>
    saveSnapshot(raw: string): Promise<void>
    hasBeforeImport(): Promise<boolean>
    loadBeforeImport(): Promise<string | null>
    loadSnapshot(): Promise<string | null>
    setTheme(theme: Appearance): Promise<void>
    openDataFolder(): Promise<string>
  }
}
declare const window: DesktopWindow

/** Electron capabilities live behind this adapter; the browser has no IPC bridge. */
export function getDesktopBridge() {
  return window.lexicon
}

export function isDesktop() {
  return Boolean(getDesktopBridge())
}

export async function openDesktopDataFolder(): Promise<boolean> {
  const desktop = getDesktopBridge()
  if (!desktop) return false
  try {
    return !(await desktop.openDataFolder())
  } catch {
    return false
  }
}
