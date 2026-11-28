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
