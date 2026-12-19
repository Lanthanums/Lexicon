# Architecture and ownership

Lexicon is a local-first vocabulary application. The Windows desktop build runs the Vite renderer in a sandboxed Electron window. The same renderer works in a browser with local storage. Users enter words individually or in batches, organize them into overlapping relations, review recall, and transfer their library with JSON backups.

## Dependency map

```mermaid
flowchart TD
  main["Electron app and lexicon://app protocol"] --> preload["Sandboxed preload / window.lexicon"]
  main --> fs["Profile files and serialized snapshot writer"]
  shell["Renderer bootstrap / App / Home"] --> features["Today, Management, Quiz, Settings and guide"]
  shell --> snapshots["Renderer librarySnapshots"]
  shell --> state["LibraryProvider"]
  features --> ui["Shared controls and design tokens"]
  features --> state
  features --> rules["Entry, grouping, scheduling and quiz rules"]
  state --> rules
  state --> snapshots
  snapshots --> preload
  rules --> types["Library and relation types"]
  features --> dict["Dictionary and WordNet services"]
  dict --> proxy["Dictionary transport via Electron protocol or Vite"]
  proxy --> main
  dict --> offline["Pinned, read-only WordNet shards"]
  state --> worker["Threshold worker"]
  features --> recluster["Reclustering worker"]
  worker --> rules
  recluster --> rules
```

Run `npm run check:architecture -- --report` for the file-level renderer graph, including literal lazy imports and worker entry points. The check rejects unreachable source files, import cycles and upward edges across the renderer layers it covers. Domain modules also reject platform globals, UI packages and stylesheets. Callers use the renderer desktop adapter for IPC. A contract test checks declared bridge methods, registered channels, argument counts and the host caller check. It pins the v3.0.6 bridge methods and channels. CSS selectors are verified through the UI suites.

## State and contract owners

| Concern | Owner and contract |
| --- | --- |
| Word records and relation representations | `src/types/index.ts` defines the persisted shape. Shape membership is represented by both `Word.groupId` and the shape group's ordered member list. A standalone word retains a one-member backing group. Synonym memberships may overlap. A word has at most one custom membership, which can overlap with other relation kinds. |
| Live library and commits | `src/store/librarySession.ts` owns the current state, synchronous actions and replacement lifetime. `src/store/library.tsx` connects the session to React, persistence and external services. Entry and management use one synchronous transaction API with a typed result and conflict-aware undo. Each lesson mounts its own library provider with persistence disabled. GuidedTour mounts the real management controls inside one modal and receives completion events from the exercise. Replaying an exercise replaces its provider. The personal workspace remains mounted throughout. |
| Relations, entry and undo | `entryText.ts` owns entry identity and parsing. `batchEntry.ts` and `entryPlan.ts` stage and plan entry. `grouping.ts` handles group operations and drag planning. `managementEdits.ts` applies the editor’s typed word, relation and mastery draft as one save. `relations.ts` owns relation table resolution, membership repair for drafts and reads, the dissolved-group archive and undo. |
| Import and persistence | `lib/state.ts` validates historical data, migrates it and decodes JSON for all readers. It selects the newest valid snapshot and prefers the first argument on ties. The browser mirror uses `lexicon-state-v1`. `platform/librarySnapshots.ts` owns renderer reads, writes and recovery files. It supplies the browser copy first. The session receives only the capacity check, recovery read and protected write operations. `electron/snapshot.cjs` coordinates file replacement and serializes writes. `shared/snapshot-limits.json` defines the byte cap used by the renderer preflight and desktop validation. Import first saves a recovery copy. Keep legacy IDs and timestamps and preserve unreadable originals. |
| Daily word | `sections/useDailyWord.ts` owns selection intent and cancellation. `platform/dailyWord.ts` validates and caches the dated article and resolves optional dictionary definitions. `lib/dailySelection.ts` owns deterministic local selection. |
| Learning | `memorySchedule.ts` owns recall weighting, intervals, resolution of stored plans and mastery limits. `localCalendar.ts` owns activity and forecast date keys. `quizRules.ts` owns grading and retry selection rules. `reviewForecast.ts` simulates future sessions. `learn.ts` produces threshold suggestions without requiring the UI. |
| Dictionary and synonyms | `platform/dictionary.ts` owns provider order, the lookup cache and the definition fallback. Provider adapters in `platform/dictionary/` own their response formats. `platform/lexicalTransport.ts` owns the shared forwarding route and the dictionary request timeout. `platform/synonyms.ts` owns the WordNet shard cache and batch-scoped Datamuse verification. The entry planner uses an injected evidence contract. Its prefetch and planning paths share candidate eligibility. Offline lookup requires no provider key. Vite's development proxy and Electron's transport serve different runtimes. |
| Configuration | `package.json` owns the version and build entry points. `libraryDefaults.ts` owns library defaults. `similarity.ts` owns shape threshold bounds. `dictionaryProviders.ts` owns built-in provider identity, configuration and labels. Appearance lives in the platform adapter and publishes the same effective theme to the app and toast UI. The tutorial owns its completion preference and examples. `LEXICON_TEST_DATA`, `LEXICON_EXE` and `LEXICON_ARTIFACT_DIR` support isolated desktop tests. `LEXICON_TEST_BROWSER` can select a local Chromium executable for browser testing. |
| UI and accessibility | `index.css`, Tailwind and the shared components hold design tokens and reusable controls. Each screen owns its temporary input, dialogs and focus. Relation kinds and labels come from `types/index.ts` and `groupNames.ts`. Management cards and the editor share badge styles and the same derived membership index. Home owns navigation and the guide lifecycle. The entry session scopes in-flight work and result notices to the personal or practice library; each entry control owns its form draft and cancellation signal. |
| Privilege, errors and diagnostics | No application accounts or server-side authorization. Electron owns caller validation, OS access and desktop dictionary transport. Renderer access to the sandboxed bridge is centralized in `platform/desktop.ts`. Import and restore share typed outcomes and feedback for validation, competing edits, capacity and recovery writes. Tests collect page errors and failure artifacts. |
| Development and release | Vite and TypeScript build the web bundle. Electron Builder packages Windows binaries. The Windows verification workflow runs architecture, lint, unit, build, browser and Electron checks. Tests use synthetic libraries and disposable profiles. The three older E2E entry points remain aliases as documented in the READMEs. |

## Decisions

| Decision | Reason and verification |
| --- | --- |
| Retire unreachable UI and store actions | The current navigation uses one entry workflow and one management UI. Keeping historical implementations makes edition-specific behavior look live. The AST graph tracks actual entry points and prevents the same drift. Git history preserves the retired code. |
| Preserve backup and IPC compatibility | Browser storage keys, profile filenames and current restore inputs are observable contracts. A change needs fixtures covering recovery and restart as well as ordinary writes. |
| Keep vocabulary semantics distinct | Word entry normalization, WordNet lemmas, quiz answers and dictionary headword comparison accept different inputs. Orthographic similarity counts adjacent swaps while quiz feedback uses ordinary Levenshtein distance. Merge only rules with equivalent behavior. |

## Progress and task pool

| Status | Batch or decision | Evidence and next verification |
| --- | --- | --- |
| Baseline | v3.0.6 source at `dded4d7` | 83 unit tests and Vite build passed. Renderer graph found 40 unreachable modules and no dependency cycles. Full lint had 14 errors and one warning. |
| Verified | Remove replaced UI, store operations, component scaffolding and unused direct dependencies | Reachability guard includes both workers. Keep the shipped routes and E2E aliases. 83 unit tests, build and all seven isolated desktop suites passed. |
| Verified | Give library loading, decoding and mirror/disk choice a common owner | 89 unit tests, build, old JSON import, recovery and guide isolation passed. Covers corrupt and missing inputs, timestamp ties, mirror fallback, and edits in flight during import. |
| Verified | Unify review plan resolution, mastery limits and local-calendar keys | 91 unit tests, build and beta2 desktop regression passed. Plans without practice history remain forecastable and keep the new-word quiz priority. |
| Verified | Share one relation repair algorithm across edits, reads and undo | 92 units, build, seven desktop suites and a read-only review. Entry identity is shared with undo; drag uses supplied synonym evidence without owning the WordNet cache. |
| Verified by unit tests | Commit final relation, typed meanings and mastery through a single editor save | Removed temporary relation conversions and JSON string staging in React. Unit tests cover grouped words that must keep an unrelated custom membership. |
| Verified locally | Make full lint and branch verification executable | Fresh locked install, architecture guard and zero-error lint passed. All seven isolated Electron suites passed after making two timing-sensitive assertions deterministic. GitHub Actions execution is pending a push. |
| Verified | Normalize provider metadata and shape threshold configuration | Shared defaults, implicit lookup, fallback injection and UI labels preserve the existing behavior. The learner, slider and import validate against the same bounds. Independent review confirmed defaults. |
| Verified by unit tests and packaging | Share the desktop snapshot capacity contract | Both runtimes use one packaged JSON contract. The renderer checks UTF-8 bytes and reserves capacity for its timestamp. |
| Verified by unit tests | Separate dictionary transports from relation planning | Dictionary and WordNet integrations live in the platform layer. The domain cannot call fetch. A unit test drives the planner and prefetch with a shared evidence source. |
| Verified by unit tests | Isolate daily card selection, I/O and cancellation | Valid cache entries are reused, corrupt entries refresh, and explicit definition retries reuse the current English article. Superseded requests leave the cache alone. |
| Verified by packaged E2E | Distinguish import and recovery outcomes | Import and restore share one reason mapping. The recovery suite injects lost backup writes and checks that a valid import cannot overwrite the library. |
| Verified by unit tests and independent review | Decouple provider-specific formats from dictionary orchestration | Youdao web, the Wiktionary chain, credential providers and custom endpoints have independent adapters. The configured custom request and nested gloss contract are covered by a mock. |
| Design decision pending | Align desktop and Vite proxy policy | The two environments have distinct serving, authorization and failure behavior. Preserve custom provider support and specify compatible behavior before replacing either adapter. |
| Verified by unit tests and build | Stabilize worker message contracts and shrink the learning payload | Shared request types protect both sender and receiver. Threshold learning sends only spelling, pronunciation and shape membership for sampled words. |
| Verified by unit tests and build | Share relation labels, badge tokens and editor membership projection | Management derives the membership index once. The editor consumes it without scanning all three relation tables on each candidate row. |
| Verified by unit tests | Scope entry arbitration and cancellation to the owning library | Removed module-wide ownership and notice state. A regression test checks personal and practice sessions and claim ownership. |
| Verified by contracts and build | Put framework and host capabilities behind accountable boundaries | Domain cannot import UI packages or platform globals. Shared Dialog uses an interaction policy independent of the tutorial. One adapter owns renderer bridge access. |
| Verified by reference scan and type checks | Trim obsolete control exports and styles | Removed unused Radix wrappers and kept active portal and overlay internals private. Retired selectors and animation rules had no renderer or test callers. |
| Verified locally | Add a browser-only regression gate | Tests built assets with external traffic blocked and a disposable browser context. Covers startup without IPC, legacy import and rendering after reload, theme persistence and retention of an unreadable mirror. |
| Product decision if proposed | Replace the profile schema, merge grouping semantics or change dictionary provider policy | Requires confirmed product behavior and backward-compatible migration. Continue independent batches first. |

## Verification evidence

| Acceptance criterion | Local evidence |
| --- | --- |
| Reachable modules and enforceable dependencies | `npm run check:architecture -- --report` checked 85 renderer modules and one shared contract, with zero unreachable modules and zero cycles. The guard runs before the build in CI. |
| Clear owners and behavior within boundaries | The ownership map lists the persistence, relation, entry, review, appearance, provider and host interfaces. `npm run lint` and `npm test` passed, including 104 tests for rules, adapters, the published bridge and recovery contracts. |
| Retained web compatibility | `npm run build` and `npm run test:browser` passed from the locked install. Browser tests run with desktop IPC absent and external network requests blocked. |
| Retained desktop behavior and data compatibility | The Windows package built from `2bfd104` passed all seven native E2E suites and the extreme suite. Reports record 57 checks, including restoring a previous copy after reloading a 10,000-word library with an 18,290,181-byte snapshot. |
| Independent review | Read-only reviews covered rule consolidation, platform boundaries, provider and recovery changes, UI deletion and the v3.0.6 bridge baseline. |

## Parallel change boundaries

| Work area | Shared interface to review | Focused verification |
| --- | --- | --- |
| Entry, group editing and recall rules | Domain inputs and results in `src/lib/` and persisted fields in `src/types/` | Entry, relation, grouping, grading and scheduling unit tests |
| Management, quiz, tutorial and settings UI | Stateful feature boundaries in `src/sections/`, library context and shared controls | Management, guide, motion, quiz and appearance desktop regressions |
| Profile recovery and desktop host | Snapshot adapter, shared byte contract, IPC surface and release packaging | Legacy import, disk recovery, large-library regression, IPC contract and packaged startup |
| Providers and dated content | Platform sources, lookup evidence contract and cache keys | Dictionary, synonym and daily-cache tests plus entry and home workflows |

Changes that touch the persisted library shape, snapshot format, privilege boundary or shared design tokens need joint review across the affected owners.
