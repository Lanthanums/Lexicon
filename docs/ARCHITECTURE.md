# Architecture and ownership

Lexicon is a local-first English vocabulary workspace. One React renderer handles daily learning, word entry, overlapping groups, quizzes, settings and the interactive guide. Chromium can run it with browser storage alone. Electron adds profile files, native appearance, a local protocol and a restricted dictionary transport. There is no account server or background cloud synchronisation.

This is the current contract map. [Governance](GOVERNANCE.md) records the baseline, decisions, migrations, evidence, open work and product questions. The older v3.0.6 migration evidence is preserved in Git at `f1a502d:docs/ARCHITECTURE.md`.

## Dependencies

Arrows show calls or messages. For the exact import graph run `npm run check:architecture -- --report`. For machine-readable entry points, dependencies, external packages and failures run `node scripts/check-architecture.mjs --json`. The checker includes literal lazy imports, worker URLs, style imports, both Electron entry points and shared JSON. Type dependencies count towards cycles. The checker traverses application entry points before build tools and tests. A test import cannot keep an unused production file alive.

`dependencies` maps application files to direct imports. `development.dependencies` maps tests, tooling and root configuration the same way. `packageImports` lists the direct consumers of each imported package or Node module. Use both maps to find callers before retiring an interface. A read through the filesystem, a URL in an asset or a Playwright interaction is outside the static import graph. Check the change boundaries below for those contracts.

```mermaid
flowchart TD
  boot["main.tsx and App"] --> load["platform/librarySnapshots"]
  boot --> shell["Home and navigation"]
  boot --> provider["LibraryProvider"]
  shell --> screens["Welcome, Management, Quiz, Settings, GuidedTour"]
  screens --> ui["Shared controls, hooks and styles"]
  screens --> context["useLibrary"]
  provider --> context
  provider -->|actions and getPendingSuggestion| session["createLibrarySession"]
  provider --> load
  provider --> dict["createDictionary"]
  screens --> lexical["Daily article and synonym evidence"]
  dict --> transport["fetchLexical"]
  lexical --> transport
  transport --> proxy["Direct request, Vite or Electron /fwd"]
  screens --> jobs["platform/libraryWorkers"]
  provider --> jobs
  load --> jobs
  jobs --> tasks["snapshot, threshold and recluster workers"]
  tasks --> rules["lib rules and types"]
  session --> rules
  screens --> rules
  load --> desktop["platform/desktop"]
  desktop --> bridge["preload and trusted IPC"]
  bridge --> main["electron/main"]
  main --> disk["Per-profile snapshot store"]
  main --> forwarding["Desktop dictionary proxy"]
```

The shell assembles dependencies. Pages own navigation and sections own feature interactions. Components and hooks sit below sections. Platform modules implement browser, worker, file-bridge and network effects. Domain code in `src/lib` depends on data definitions in `src/types`. The library session depends only on those two layers. React injects recovery and feedback capabilities. The desktop host and renderer share a byte limit through `shared/snapshot-limits.json` and supported appearance modes through `shared/appearance.json`. The latter also defines native fallback colors. They communicate only through the protocol and preload bridge.

## Technology choices

`package.json` declares the supported tools and direct dependencies. `package-lock.json` fixes the installed versions. Keep one implementation of each responsibility within its runtime.

| Responsibility | Implementation | Boundary |
| --- | --- | --- |
| Rendering and interaction | React, Radix, Sonner, Reicon, Recharts | Reuse `components/ui` for controls, notifications and icon sizing. `sections` owns feature interactions. Chart data and scheduling rules live outside React. |
| Styles | Tailwind, PostCSS, CSS custom properties | Compose variants through `components/ui/button-variants.ts` and merge classes through `components/ui/classNames.ts`. Change theme values in `index.css`. The shared appearance contract covers native window startup. |
| Local computation | TypeScript and browser workers | Call the same domain functions from tests, synchronous paths and workers. Send only the records needed by each job. |
| Dictionary services | Fetch, per-provider adapters and prebuilt WordNet shards | The renderer owns cancellation and response parsing. Baidu and Youdao request signing stay inside `platform/dictionary/translation.ts`. Forwarding hosts do not own credentials or translate provider responses. |
| Distribution | Vite, Electron, Electron Builder | Vite bundles the renderer and license notices. The sandboxed preload exposes the desktop capabilities. The Builder file list controls the ASAR boundary. |
| Tests and enforcement | TypeScript, ESLint, Node tests via tsx, Playwright | AST and CSS rules cover static boundaries. Run browser and desktop tests for lifecycle, persistence, layout, keyboard and drag behavior. |

## State ownership

| State | Authoritative owner | Lifetime and write path |
| --- | --- | --- |
| Persisted schema and defaults | `src/types/index.ts`, `lib/libraryDefaults.ts` | `emptyLibrary()` gives each profile, reset and guide its own tables and provider records. `lib/state.ts` validates and migrates imported or restored JSON. Use `decodeLibrary` on text and `normalizeState` on borrowed objects. Only private data may pass through in-place `repairRelations`. |
| Live library | `store/librarySession.ts` | `getCurrentState()` observes synchronous publishes. `store/library.tsx` subscribes with `useSyncExternalStore` and injects the public actions through `store/libraryContext.ts`. Published JSON is deeply frozen. The UI never receives a transaction callback that can edit arbitrary tables. Read a `LibrarySnapshot` or `WordSnapshot` directly and write through session actions. Use `copyLibrary` for private mutable copies. Only domain transactions receive a mutable draft. Components call `saveEntryBatch`, `replaceDefinition`, `saveDraft`, `mergeGroups`, `removeGroupMember`, `deleteManaged` or `recluster` for edits. Copy any data the caller will keep editing before inserting it. |
| Edits and undo | `lib/libraryEdits.ts` | Management changes come from `lib/managementEdits.ts`. Reconcile memberships once in `editLibrary` after group and word edits. Manual group changes assign fresh singleton IDs, while removal keeps the legacy naming rule. Validate a private draft before publishing. Undo through the returned transaction compares with the latest state. A conflicting deletion may recover an independent word. Open drafts block replacement. Notice dismissal releases retained undo actions. |
| Replacement and cancellation | `createLibrarySession` | Clear, import and restore replace the library identity. A separate dictionary signal also changes with the provider configuration. Work tied to the old identity cannot publish to the new one, even when IDs repeat. Pass the dictionary signal captured at lookup start to `replaceDefinition`. Library-specific forms and pending imports are scoped to `librarySignal`. |
| Automatic saves and recovery | `platform/librarySnapshots.ts`, `electron/snapshot.cjs` | Browser mirror `lexicon-state-v1` and desktop `backups/latest.json`. The newest valid `snapshotAt` wins and the mirror wins ties. If storage cannot be read, preserve both copies until a user edit. A missing file is a fresh start only if there is no mirror. `watchLibrarySaves` tracks unsaved versions and retries on exit. Desktop writes coalesce per profile. The desktop waits for queued writes on normal exit. A failed final write can still leave a version unsaved. |
| Practice and navigation | `pages/Home.tsx`, `sections/navigation.ts`, `sections/tutorial.ts` | Home mounts at the root URL and keeps visited learning, management and quiz screens mounted. Tabs do not add browser history entries. Settings mounts on entry. A provider accepts either a personal bootstrap or a practice library. Each guide exercise mounts a private practice provider with the real controls and no persistence. Replaying replaces that provider. |
| Form and review work | `sections/entrySession.ts`, `UnifiedEntry.tsx`, `ManagementEditor.tsx`, `Quiz.tsx` | One active entry batch per workspace. Each review accepts one answer. Closing a batch aborts its work, settles an unanswered prompt and frees the workspace. Hiding the entry surface closes the batch in the same commit and keeps the input. Inputs, editor drafts, search and the current quiz stay local. The picker retains the query while the user inspects a member. A change to the selected words, group kind, threshold or library invalidates the ranking. Closing the picker releases it. |
| Question and attempt | `sections/QuizQuestion.tsx` | One mounted question accepts the first valid submission. It publishes all word results together, then advances automatically or on confirmation. Only the active response owns its input. Pausing an unsent question preserves drafts and hints for undo. Advancing and retrying start clean. |
| Learning suggestion | `store/librarySession.ts` | `getPendingSuggestion()` supplies the current job to the provider. `thresholdRequest` reuses a job only if the threshold and the ordered sample of spellings, phonetics and group IDs still match. Cancellation belongs to the effect that owns the worker. Only the current job can record a suggestion. |
| Learning time | `App.tsx` workspace clock, `hooks/useLearningTime.ts` | The home calendar, daily selection, activity range, due count and quiz forecast share one display time. Refresh at 30-second intervals, on focus and on visibility changes. Entry and grading still record the actual event time. |
| Preferences and dated content | `platform/preferences.ts`, `platform/dailyWord.ts` | Appearance and guide completion use separate browser keys. Dated articles and completed definitions survive reloads. `sections/useDailyWord.ts` owns user requests and cancellation. `lib/dailySelection.ts` chooses a local fallback. |
| Lexical caches | `platform/dictionary.ts`, `platform/synonyms.ts` | Each bound dictionary keeps detached successful results for one day, up to 500. Manual definition retries bypass the ordinary cache and primary source. Read-only WordNet shards are page-wide. Optional online verification and failures are scoped to one batch. |

## Change boundaries and verification

Paths in the table are relative to `src/` unless stated otherwise. For parallel work, assign an area with its tests. Coordinate changes to the shared interfaces called out here before changing consumers. Keep fixtures synthetic and isolate writable worktrees and artifact directories.

| Area | Change here | Keep stable and verify |
| --- | --- | --- |
| Entry | `lib/entryText.ts` parses and indexes entries. `entryLookup.ts` schedules bounded lookups. `entryPlan.ts` ranks and prefetches candidates through injected evidence. `batchEntry.ts` stages, reviews and commits the same plan. | Preserve input order, explicit skip and manual actions, independent relation decisions and the batch limit. Run the entry tests and `node tests/beta2.e2e.cjs`. |
| Membership and labels | `lib/relations.ts` resolves tables and repairs links. `grouping.ts` plans and applies moves. `groupNames.ts` owns stored and displayed names. `managementView.ts` owns the relation index and binds `previewDrop` to it. `createManagementSearch` shares titles across linked words. `createMemberSearch` ranks possible additions, keeping the full result for narrower queries before limiting the visible list. `hooks/useRelationView.ts` memoizes both the index and the quiz pool by their four input tables. Pass current review statistics at draw time. | A word has one backing shape group, even alone. Synonym groups may overlap. Custom membership is exclusive within its kind. Keep ordered member lists and `Word.groupId` consistent. See [drag contracts](DRAG_GROUPING.md). |
| Management UI | `sections/Management.tsx` connects list and card interactions. `useManagementDrag.ts` owns drag targets, preview and scrolling. `useManagementPage.ts` owns page selection and locating a member in a filtered result. `ManagementEditor.tsx` owns the draft, `hooks/useMemberOrder.ts` handles ordering, `WordFields.tsx` edits meanings, `MemberActions.tsx` handles mastery and destructive menus, and `GroupMemberPicker.tsx` owns candidate input and navigation. | Keep drop targets tied to the original library, skip stale plans and preserve unrelated edits on undo. Run `node tests/editor.e2e.mjs`, `node tests/v2.e2e.cjs` and `npm run test:guide`. |
| Similarity and learning | `lib/similarity.ts` owns shape threshold bounds, spelling and pronunciation matching and clustering. `lib/learn.ts` owns sampling, cadence, threshold scoring, suggestions and trace retention. `platform/libraryWorkers.ts` dispatches typed jobs and releases workers. | Preserve manual groups. Learning suggestions belong to a live addition cycle. Failed or cancelled previews are never committed. Run the similarity, learning and session tests plus desktop backup. |
| Recall and practice | `lib/memorySchedule.ts` owns due dates, mastery and answer updates. `localCalendar.ts` supplies local keys and day boundaries. `studyHistory.ts` derives due counts, legacy calendar marks and actual activity totals. `reviewForecast.ts` simulates upcoming reviews. `sections/ReviewCharts.tsx` consumes the plan while the quiz is visible. `quizRound.ts` chooses questions and records retry history. `quizRules.ts` grades spelling and synonym answers and supplies hints. `sections/ChoiceResponse.tsx` owns option shortcuts, `sections/SpellingResponse.tsx` the spelling draft and hints, and `sections/SynonymResponse.tsx` the unordered inputs and early submission dialog. | Preserve new, due and early priority, local dates, group grading and scope. [Scheduling](MEMORY_SCHEDULING.md) documents the heuristic. Run `node tests/quiz.e2e.mjs` and schedule, forecast and quiz tests. |
| Dictionary and evidence | `lib/dictionaryProviders.ts` owns defaults, presets, credentials and edits. `dictionarySettings` gives each imported row a local key, including repeated service IDs. Never persist the row key or replace a service ID with it. `platform/dictionary.ts` binds the ordered providers. Provider adapters decode responses. `platform/lexicalTransport.ts` owns routing and deadlines through body reads. `lib/wordnet.ts` owns lemma identity and edition. | A missing chain and an empty chain have different meanings. Preserve misses, network failures, retry and cancellation as distinct outcomes. Run provider, evidence and generator tests plus `node tests/recovery.e2e.mjs`. |
| Design and navigation | `index.css` owns tokens and common layout. `workspace.css` covers the workspace and responsive controls. Scoped styles live with the editor and guide. `components/ui` owns Radix controls, icon framing, hints and notices. | Exercise both themes, narrow and wide windows, keyboard, pointer and reduced motion. Run `npm run test:wide`, `npm run test:motion` and desktop appearance and menu suites. |
| Recovery and desktop | `platform/desktop.ts` accesses the sandboxed bridge. `desktop.d.ts` describes it. At the project root, `electron/preload.cjs` exposes individual capabilities and `electron/main.cjs` validates their callers. | Check old JSON, conflicts, out-of-space and restart with `node tests/backup.e2e.cjs` and `npm run test:extreme`. Run these against the unpacked app when changing the host or package. |

## Compatibility and failure handling

- Entry identity uses NFKC and punctuation normalization. Lemmas, dictionary headwords and quiz answers have different matching rules. Shape comparison permits adjacent swaps. Mistake attribution uses ordinary Levenshtein distance. Combining them would change accepted answers or grouping.
- The fast primary provider retries once on network failure. A verified miss, an unverified definition and explicit cancellation follow separate paths. A daily article can remain useful without a translation. Vite development forwarding and the desktop proxy have different privileges and error handling.
- A dissolved group can retain metadata in the archive. Current records use the full record for equality. Untyped historical records use the ID, notes and ordered member IDs. Migrating an old singleton skips any previously archived ID.
- A valid import must fit, save a recovery copy and still match the unchanged session. The optional `finishBeforeImport` acknowledgement lets a current desktop roll back a superseded recovery write. The seven existing bridge methods and channels remain covered by `tests/desktopBridge.test.ts`. An unavailable recovery file can be retried. Missing and malformed files have distinct outcomes. A forced process exit between promotion and acknowledgement can lose the in-memory rollback ticket.
- The renderer has no Node integration. Context isolation, sandboxing, denied permission requests, guarded IPC and the desktop navigation policy live in the host. Dictionary credentials may be present in backups. Exclude personal data, backup contents, raw request URLs and credentials from fixtures and logs.
- Configuration lives in `package.json`, the TypeScript project files, Vite and the checked-in lockfile. Vite embeds the package version. Electron Builder uses it for the Windows binary and installer. `LEXICON_PROFILE=1` or `/?profile=1` enables local startup timings. See [startup and desktop checks](STARTUP.md). `LEXICON_TEST_DATA` selects an isolated profile. `LEXICON_EXE`, `LEXICON_ARTIFACT_DIR` and `LEXICON_TEST_BROWSER` select a packaged executable, separate results directory and Chromium binary respectively.

## Engineering gates

`npm run verify` runs the dependency checker, ESLint, typed tests and Vite production build. The graph rejects unreachable modules, cycles, upward imports and unauthorized worker, icon and host entry points. Lint grants direct fetch to `platform/lexicalTransport.ts`, worker construction to `platform/libraryWorkers.ts` and local storage to the preferences, daily word and snapshot adapters. Other renderer modules must call their owners. Only `platform/desktop.ts` reads the preload capability. `eslint.config.js` assigns library mutation imports to the provider, session and draft owners. Use named imports for protected modules. The same rules guard relation repair and construction of drag previews. Tests pin public bridge names, verify packaged files and require renderer exports to have a TypeScript consumer or an explicit named contract test. A script-only export needs a contract test too.

The Windows workflow in `.github/workflows/verify.yml` adds `npm run test:browser`, `npm run test:wide`, `npm run test:e2e` and `npm run test:extreme`. Browser fixtures serve static output without the Vite development configuration. They restrict requests to the preview origin and reject dictionary forwarding paths. Desktop fixtures own disposable profiles across restarts and block remote requests and the two dictionary forwarding routes. Each suite collects renderer errors across its launches. On Windows, frame-sensitive tests and hover scenarios move the live test window to the left of all displays to avoid interference from physical pointer movements. Only the frame-sensitive tests disable background throttling. Appearance tests keep the window on screen. Stub provider responses in the renderer. Exercise host forwarding independently with the mocked transport in `tests/dictionaryProxy.test.ts`. Compatibility aliases `desktop`, `unified` and `synonyms` invoke the same v2 management suite. An inventory test checks that each source scenario runs once. CI also packs the Windows directory with publication disabled and runs `npm run test:release -- --check-package` on that executable. The check compares ASAR paths and bytes with the local build. The rewritten manifest is checked by version and entry point. Builder removes `build.appId` from that manifest, so an AST test pins the native Windows registration to the source package configuration. For optional 10,000-word measurements, run `node tests/library-performance.mjs` after building. Keep machine-specific timings separate from correctness assertions.
