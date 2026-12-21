export type Appearance = keyof typeof import('../../shared/appearance.json')

export type SaveFailure = 'backup-failed' | 'storage-failed'
export type InterruptedImport = 'kept' | 'restored' | 'changed' | 'pending' | 'blocked'

// Declare the host only in this module. Other renderer code sees an ordinary Window.
interface DesktopWindow extends Window {
  readonly lexicon?: {
    monitorClose?(check: (() => Promise<boolean>) | null): Promise<void>
    resolveSaveFailure?(reason: SaveFailure): Promise<'retry' | 'export' | 'cancel' | 'leave'>
    saveBeforeImport(raw: string): Promise<void | false>
    resumeBeforeImport?(mirror?: string | null): Promise<InterruptedImport | 'inspect' | null>
    finishBeforeImport?(keep: boolean): Promise<void>
    preserveSnapshots?(originals: { mirror: string | null; disk: string | null }): Promise<void>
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
