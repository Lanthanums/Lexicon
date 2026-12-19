interface Window {
  lexicon?: {
    saveBeforeImport(raw: string): Promise<void>
    finishBeforeImport?(keep: boolean): Promise<void>
    saveSnapshot(raw: string): Promise<void>
    hasBeforeImport(): Promise<boolean>
    loadBeforeImport(): Promise<string | null>
    loadSnapshot(): Promise<string | null>
    setTheme(theme: import('./platform/preferences').Appearance): Promise<void>
    openDataFolder(): Promise<string>
  }
}
