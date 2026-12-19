# Startup and desktop UI verification

## Trace a local build

Run the following in PowerShell in the project root. The example creates a fresh, isolated Electron profile. To benchmark a populated library, place a **copy** of a valid snapshot in the new profile at `backups/latest.json` before launch. Finish or dismiss the guide once before collecting repeated timings.

```powershell
npm run build
$env:LEXICON_TEST_DATA = Join-Path $env:TEMP ("lexicon-profile-" + [guid]::NewGuid())
$env:LEXICON_PROFILE = '1'
try {
    npm run desktop
} finally {
    Remove-Item Env:LEXICON_PROFILE, Env:LEXICON_TEST_DATA
}
```

The main process logs entry, Electron readiness, native window construction and first frame. The renderer logs the initial modules, shell, snapshot read, worker decode, app, Today mount, second animation frame and Chromium paint timings. A failed boot emits a `failed` mark. Parallel work can finish after that mark. Each log includes the wall-clock timestamp and milliseconds relative to the process or document origin. Only the startup profilers log in production code. Keep the trace limited to stage names and numeric timings. There is no remote telemetry. Compare across processes using the timestamp. For Vite, open `/?profile=1` and use the developer console. The marks are accessible under `performance.getEntriesByType('mark')`. A second animation frame can precede OS presentation. Use the browser's first-contentful-paint entry to measure first content.

The non-editable HTML shell and native dark surface precede React. Fetching the app overlaps snapshot restoration. If a startup module fails to load, the shell offers a manual reload. No library provider or autosave starts on this failure path. The worker shares the normal validation and migration code. On worker failure or after 30 seconds without a reply, the renderer terminates it and runs the same decoder locally. The deadline only covers worker decoding. It never discards a copy or starts an empty library on its own. The provider only mounts after mirror and disk selection. The newer valid timestamp wins, with the browser winning ties. The history chart loads at idle and management search waits for a settled query or a keyboard request.

Loading a section uses `lazySection` with an accessible, local failure view. A rejected page, chart or practice import keeps the other mounted views and any drafts alive. React caches a rejected import for the page lifetime. Save changes and reopen the application to retry. Rendering errors remain visible to diagnostics.

## Regression checks

- Run `npm run build`, `npm run test:browser` and `npm run test:wide` with Playwright Chromium installed. The wide suite exercises twelve sizes from 320 to 2560 pixels, checks overflow and overlaps, and samples animation-frame intervals on a synthetic library. Frame timing is diagnostic.
- Run `npm run desktop:dist`, set `$env:LEXICON_EXE = (Resolve-Path release/win-unpacked/Lexicon.exe).Path`, then run `npm run test:e2e` and `npm run test:extreme`. These suites create disposable profiles. Never commit their contents.
- Regenerate `assets/icon.png`, `assets/lexicon.ico` and `public/favicon.ico` with `npm run icons` after editing `assets/icon.svg`. The application and installer share the seven-size Windows ICO.
