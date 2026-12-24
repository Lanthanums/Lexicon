# Architecture and ownership

Lexicon is a local-first English vocabulary workspace. One React renderer handles daily learning, word entry, overlapping groups, quizzes, settings and the interactive guide. Chromium can run it with browser storage alone. Electron adds profile files, native appearance, a local protocol and a restricted dictionary transport. There is no account server or background cloud synchronisation.

This is the current contract map. [Governance](GOVERNANCE.md) records the baseline, decisions, migrations, evidence, open work and product questions. Link each numbered decision to its topics there. The guide tests check the index against the log. The older v3.0.6 migration evidence is preserved in Git at `f1a502d:docs/ARCHITECTURE.md`.

[Change boundaries and verification](#change-boundaries-and-verification) · [State ownership](#state-ownership) · [Engineering gates](#engineering-gates)

[Dependencies](#dependencies) · [Technology choices](#technology-choices) · [Compatibility and failure handling](#compatibility-and-failure-handling)

## Dependencies

Arrows show calls or messages. For the exact import graph run `npm run check:architecture -- --report`. For machine-readable entry points, dependencies, external packages and failures run [`node scripts/check-architecture.mjs --json`](../scripts/check-architecture.mjs). The checker includes literal lazy imports, worker URLs, style imports, both Electron entry points, Node-only shared modules and shared JSON. Type dependencies count towards cycles. The checker traverses application entry points before build tools and tests. A test import cannot keep an unused production file alive.

`dependencies` maps application files to direct imports. `development.dependencies` maps tests, tooling and root configuration the same way. `packageImports` lists the direct consumers of each imported package or Node module. Use both maps to find callers before retiring an interface. A read through the filesystem, a URL in an asset or a Playwright interaction is outside the static import graph. Check the change boundaries below for those contracts.

```mermaid
flowchart TD
  boot["main.tsx and App"] --> load["platform/librarySnapshots"]
  boot -->|on failed read or validation| preview["ReadOnlyLibrary"]
  preview -->|verify and retain originals| load
  boot -->|writable input only| opener["store/openLibrary"]
  boot --> shell["Home and navigation"]
  boot --> provider["LibraryProvider"]
  shell --> screens["Welcome, Management, Quiz, Settings, GuidedTour"]
  screens --> ui["Shared controls, hooks and styles"]
  screens --> context["useLibrary"]
  provider --> context
  provider -->|practice only| opener
  opener -->|construct| session["createLibrarySession"]
  opener -->|recovery and save subscription| load
  provider -->|actions and getPendingSuggestion| session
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
  main --> close["Close guard and native save choices"]
  close -->|check the current version| bridge
  main --> disk["Per-profile snapshot store"]
  disk --> journal["Serialized pre-import recovery and restart journal"]
  main --> forwarding["Shared dictionary proxy"]
  vite["Vite development host"] --> forwarding
```

The shell assembles dependencies. Pages own navigation and sections own feature interactions. Components and hooks sit below sections.

Platform modules implement browser, worker, file-bridge and network effects. Domain code in `src/lib` depends on data definitions in `src/types`. The library session depends only on those two layers.

[`store/openLibrary.ts`](../src/store/openLibrary.ts) injects feedback and, for a personal workspace, recovery. Startup and the backup panel use the read-only snapshot interface.

Only `openLibrary` imports the recovery functions and builds the save subscription. The provider starts that subscription on mount and disposes it on unmount. The live save function stays private to storage.

The desktop host and renderer share a byte limit through [`shared/snapshot-limits.json`](../shared/snapshot-limits.json) and supported appearance modes through [`shared/appearance.json`](../shared/appearance.json). The latter also defines native fallback colors. They communicate only through the protocol and preload bridge.

## Technology choices

[`package.json`](../package.json) declares the supported tools and direct dependencies. [`package-lock.json`](../package-lock.json) fixes the installed versions. Keep one implementation of each responsibility within its runtime.

| Responsibility | Implementation |
| --- | --- |
| [Rendering and interaction](#rendering-and-interaction) | React, Radix, Sonner, Reicon, Recharts |
| [Styles](#styles) | Tailwind, PostCSS, CSS custom properties |
| [Local computation](#local-computation) | TypeScript and browser workers |
| [Dictionary services](#dictionary-services) | Fetch, per-provider adapters and prebuilt WordNet shards |
| [Distribution](#distribution) | Vite, Electron, Electron Builder |
| [Tests and enforcement](#tests-and-enforcement) | TypeScript, ESLint, Node tests via tsx, Playwright |

### Rendering and interaction

Use Radix primitives only inside `components/ui`. Reuse the shared controls, notifications and icon sizing. `sections` owns feature interactions. Chart data and scheduling rules live outside React.

### Styles

- Use native buttons with variants and defaults from [`components/ui/button-variants.ts`](../src/components/ui/button-variants.ts) and merge classes through `cn` in [`components/ui/classNames.ts`](../src/components/ui/classNames.ts). Only this module imports clsx and tailwind-merge.
- Change theme values in [`index.css`](../src/index.css). [`components.json`](../components.json) points template generation to [`tailwind.config.js`](../tailwind.config.js) and this stylesheet.
- Its Lucide setting identifies template icons only. Adapt those to the shared icon frame in [`components/ui/icons.tsx`](../src/components/ui/icons.tsx) before use. The shared appearance contract covers native window startup.

### Local computation

Call the same domain functions from tests, synchronous paths and workers. Send only the records needed by each job.

### Dictionary services

The renderer owns cancellation and response parsing. Baidu and Youdao request signing stay inside [`platform/dictionary/translation.ts`](../src/platform/dictionary/translation.ts). Forwarding hosts do not own credentials or translate provider responses.

### Distribution

Vite bundles the renderer and license notices. The sandboxed preload exposes the desktop capabilities. The Builder file list controls the ASAR boundary.

### Tests and enforcement

AST and CSS rules cover static boundaries. Run browser and desktop tests for lifecycle, persistence, layout, keyboard and drag behavior.

## State ownership

| State | Authoritative owner |
| --- | --- |
| [Persisted schema and defaults](#persisted-schema-and-defaults) | [`src/types/index.ts`](../src/types/index.ts), [`lib/libraryDefaults.ts`](../src/lib/libraryDefaults.ts) |
| [Startup and lifetime](#startup-and-lifetime) | [`main.tsx`](../src/main.tsx), [`store/openLibrary.ts`](../src/store/openLibrary.ts) |
| [Live library](#live-library) | [`store/librarySession.ts`](../src/store/librarySession.ts) |
| [Edits and undo](#edits-and-undo) | [`lib/libraryEdits.ts`](../src/lib/libraryEdits.ts) |
| [Editor draft](#editor-draft) | [`lib/managementEdits.ts`](../src/lib/managementEdits.ts), [`hooks/useMemberDraft.ts`](../src/hooks/useMemberDraft.ts) |
| [Replacement and cancellation](#replacement-and-cancellation) | `createLibrarySession` |
| [Automatic saves](#automatic-saves) | [`platform/librarySnapshots.ts`](../src/platform/librarySnapshots.ts), [`electron/snapshot.cjs`](../electron/snapshot.cjs) |
| [Import and restore](#import-and-restore) | `createLibrarySession` actions, `libraryRecovery` and the desktop snapshot store |
| [Practice and navigation](#practice-and-navigation) | [`pages/Home.tsx`](../src/pages/Home.tsx), [`sections/navigation.ts`](../src/sections/navigation.ts), [`sections/tutorial.ts`](../src/sections/tutorial.ts) |
| [Form and review work](#form-and-review-work) | [`sections/entrySession.ts`](../src/sections/entrySession.ts), [`UnifiedEntry.tsx`](../src/sections/UnifiedEntry.tsx), [`ManagementEditor.tsx`](../src/sections/ManagementEditor.tsx), [`Quiz.tsx`](../src/sections/Quiz.tsx) |
| [Question and attempt](#question-and-attempt) | [`sections/QuizQuestion.tsx`](../src/sections/QuizQuestion.tsx) |
| [Learning suggestion](#learning-suggestion) | [`store/librarySession.ts`](../src/store/librarySession.ts) |
| [Learning time](#learning-time) | [`App.tsx`](../src/App.tsx) workspace clock, [`hooks/useLearningTime.ts`](../src/hooks/useLearningTime.ts) |
| [Preferences and dated content](#preferences-and-dated-content) | [`platform/preferences.ts`](../src/platform/preferences.ts), [`platform/dailyWord.ts`](../src/platform/dailyWord.ts) |
| [Lexical caches](#lexical-caches) | [`platform/dictionary.ts`](../src/platform/dictionary.ts), [`platform/synonyms.ts`](../src/platform/synonyms.ts) |

### Persisted schema and defaults

- `emptyLibrary()` gives each profile, reset and guide its own tables and provider records. [`lib/state.ts`](../src/lib/state.ts) validates and migrates imported or restored JSON.
- Use `decodeLibrary` on text and `normalizeState` on borrowed objects. Only private data may pass through in-place `repairRelations`. `libraryDocument` owns the file format. Unversioned inputs and schema 1 pass through the same validation and whole-level mastery migration. Unknown formats are rejected.
- `RELATION_KINDS` orders the drop zones and filters. `RELATION_LABELS` supplies their text. `SYNONYM_MODES` and `SHAPE_THRESHOLD` constrain both live settings and imports.

### Startup and lifetime

- Load the shell, session factory and snapshot in parallel.
- Only [`platform/libraryWorkers.ts`](../src/platform/libraryWorkers.ts) can accept prevalidated tables through `isDecodedSnapshot` in `state.ts`. It checks both counters, the alternative when present, table shapes, normalized settings and learning records without scanning word or group rows again. A completed unreadable result is explicit. Incomplete or invalid replies, failures and timeouts send both original inputs to the same local decoder.
- Startup hands the private decoded graph to `createLibrarySession({ owned: state }, …)` before mounting. Borrowed inputs such as practice data are copied.
- The mounted root holds the session and its optional subscription. Only save metadata travels to the save watcher.
- Keep long-lived handlers free of old snapshots. Test failed loads, reloads and release on replacement with [`node tests/loading.e2e.mjs`](../tests/loading.e2e.mjs).

### Live library

- `getCurrentState()` observes synchronous publishes. [`store/library.tsx`](../src/store/library.tsx) subscribes with `useSyncExternalStore` and injects the public actions through [`store/libraryContext.ts`](../src/store/libraryContext.ts).
- Published JSON is deeply frozen. When an answer shallow-copies the statistics and activity tables, the session skips unchanged rows only by identity with the previous snapshot.
- The UI never receives a transaction callback that can edit arbitrary tables. Read a `LibrarySnapshot` or `WordSnapshot` directly and write through session actions. Use `copyLibrary` for private mutable copies.
- Only domain transactions receive a mutable draft. Components call `saveEntryBatch`, `replaceDefinition`, `saveDraft`, `mergeGroups`, `removeGroupMember`, `deleteManaged` or `recluster` for edits. Copy any data the caller will keep editing before inserting it.

### Edits and undo

- Management changes come from [`lib/managementEdits.ts`](../src/lib/managementEdits.ts). `editLibrary` owns synchronous changes.
- The `ManagedTables` input limits commands to the word, shape, synonym, custom and review tables restored by undo. `GroupDraft` permits writes to the three group tables and reads words without changing them. `EntryDraft` can insert words, change shape and synonym memberships, update activity and increment the learning count.
- Settings, learning controls and traces stay with the session. It shares `finalizeLibraryDraft` with staged entry so both reconcile memberships, archive dissolved groups and validate once.
- `relations.groupIdSequence` allocates IDs within the destination relation kind. `freshGroupId` reserves old IDs during regrouping. `availableSingletonId` keeps the legacy prefix for standalone entries and removal. Recovery and batch synonym sets keep their own prefixes.
- Undo through the returned transaction compares with the latest state. A conflicting deletion may recover an independent word.
- Open drafts block replacement. Notice dismissal releases retained undo actions.

### Editor draft

- `editDraftWord` records only fields the user changed. `refreshManagementDraft` follows restored members and untouched group fields. Each edited meanings list and ordered membership keeps its own baseline. A persisted detachment advances that baseline immediately. An untouched order continues to follow later undo. A `DraftConflict` interrupts the transaction before any change. `resolveDraftConflict` acknowledges the displayed revision only. Save always rechecks.
- Validate every edited definition on save, including words removed from the group.
- Use [`sections/EditorText.tsx`](../src/sections/EditorText.tsx) for names, group notes, phonetics and parts of speech. Single-line controls drop line breaks found in legacy fields. Preserve those with a textarea for the entire edit.

### Replacement and cancellation

- Clear, import and restore replace the library identity. A separate dictionary signal also changes with the provider configuration.
- Work tied to the old identity cannot publish to the new one, even when IDs repeat. Pass the dictionary signal captured at lookup start to `replaceDefinition`. Library-specific forms and pending imports are scoped to `librarySignal`.

### Automatic saves

- Browser mirror `lexicon-state-v1` and desktop `backups/latest.json` share the same bytes. Compare positive `snapshotRevision` counters when both are present. A legacy copy uses `snapshotAt`, with a revisioned copy winning an equal timestamp. Equal revisions or tied legacy times with different decoded contents require explicit selection in the read-only preview. Preserve both originals first.
- Autosave advances each counter from its own high-water mark up to `Number.MAX_SAFE_INTEGER`. Only the timestamp also observes the system clock. Both counters stay local to autosave. The import limit measures a UTF-8 save with the largest possible metadata.
- Only an absent mirror and absent file mean a fresh profile. [`ReadOnlyLibrary`](../src/sections/ReadOnlyLibrary.tsx) runs before any session or subscription on failed reads or damaged copies. Access errors require a retry. After explicit confirmation, compare the originals again and verify their retained copies before releasing a writable bootstrap. The desktop retains disk bytes and mirror text in exclusive `backups/protected-*` files. Browser-only preservation verifies a separate local key and keeps earlier originals.
- Desktop writes coalesce per profile. Reloading waits for earlier saves of the main snapshot to settle before reading it. Browser exit events retry unsaved versions.
- On normal desktop close, [the window guard](../electron/close.cjs) asks the existing save subscription to check the current version. The preload owns the request ID. Retry, export and stay, cancel or explicitly leave on failure. A later edit needs fresh approval. Closing still runs the editor’s unsaved draft check. A forced exit can bypass both checks.

### Import and restore

- The session reads both pre-import copies on demand. [`decodeRecovery`](../src/lib/state.ts) validates them independently. A single valid copy is sufficient. Different valid states require a selection in [`LibraryCopies`](../src/components/LibraryCopies.tsx) before any write. Closing the chooser releases the session lock.
- Stage the previous desktop copy first. The session validates the live draft and library again, then commits recovery and publishes in one synchronous step.
- If the live session changes before commit, roll back the staged file and leave the earlier browser copy in place. On an interrupted desktop promotion, startup first checks for the recovery journal. A missing browser copy alone cannot prove the operation failed.
- [`electron/recovery.cjs`](../electron/recovery.cjs) serializes recovery reads, presence checks, staging and decisions in arrival order. Normal exit waits for the latest save and the recovery queue.

### Practice and navigation

- Home mounts at the root URL and keeps visited learning, management and quiz screens mounted. Tabs do not add browser history entries. Settings mounts on entry.
- A provider accepts either an opened personal session or a practice library. Each guide exercise mounts a private practice provider with the real controls and no persistence. Replaying replaces that provider.

### Form and review work

- One active entry batch per workspace. Each review accepts one answer.
- Closing a batch aborts its work, settles an unanswered prompt and frees the workspace. Hiding the entry surface closes the batch in the same commit and keeps the input.
- Inputs, editor drafts, search and the current quiz stay local.
- `useScopeMenu` in [`Quiz.tsx`](../src/sections/Quiz.tsx) requests the selected item and prepares the complete menu on focus or open. A hidden quiz keeps its active question but releases read-only review cards.
- The picker focuses its search field on entry before the next paint, then retains the query while the user inspects a member. A change to the selected words, group kind, threshold or library invalidates the ranking. Closing the picker releases it.

### Question and attempt

- One mounted question accepts the first valid submission. It publishes all word results together, then advances automatically or on confirmation. Only the active response owns its input.
- Pausing an unsent question preserves drafts and hints for undo. Advancing and retrying start clean.

### Learning suggestion

- `getPendingSuggestion()` supplies the current job to the provider. `thresholdRequest` reuses a job only if the threshold and the ordered sample of spellings, phonetics and group IDs still match.
- Cancellation belongs to the effect that owns the worker. Only the current job can record a suggestion.
- An imported trace ID can repeat. Acknowledge, apply or remove the current row by identity. Historical suggestions outside the supported threshold range remain visible and removable.

### Learning time

- The home calendar, daily selection, activity range, due count and quiz forecast share one display time. Refresh at 30-second intervals, on focus and on visibility changes.
- Entry and grading still record the actual event time.
- The hidden home tab keeps the selected history range. It rebuilds the calendar and activity chart with the latest data on return.

### Preferences and dated content

- Appearance and guide completion use separate browser keys. Controls and the desktop host use the selected preference. The preference adapter applies the light or dark scheme before the shell mounts. Only the code applying that scheme reads the system color query. Notifications use `getAppliedTheme` to follow the page even when a system change event is still pending.
- Dated articles and completed definitions survive reloads. Only a definition with the same normalized entry spelling may accompany the article. A mismatch keeps the article and offers another lookup.
- [`sections/useDailyWord.ts`](../src/sections/useDailyWord.ts) owns user requests and cancellation. Keep the selection and requests across tab switches. Resolve the displayed word and scan for an existing entry only when home is visible. Hiding the card cancels an unfinished add.
- [`lib/dailySelection.ts`](../src/lib/dailySelection.ts) chooses a local fallback and combines meanings in `dailyDefinitions`. Keep the article and verified lookup together. Prefer its local ID, then an exact article spelling.
- An add action also checks equivalent legacy spellings.
- In [`Welcome.tsx`](../src/sections/Welcome.tsx), `DailyCard` measures clipping using only the node and its state setter. `DailySenses` avoids rebuilding the visible definitions when the card is measured or expanded.

### Lexical caches

- `createDictionary` captures the enabled provider rows at construction and keeps detached successful results for one day, up to 500. Manual definition retries bypass the ordinary cache and primary source.
- A hard Wiktionary failure skips its definition and pronunciation routes in this dictionary only. Cancelling or failing to decode one response leaves later requests enabled.
- WordNet shards are page-wide. Published senses and member lists are frozen on access.
- `createEntryEvidence` reads the current settings. Online results and failures belong to one batch and verification key. `verificationKey` distinguishes offline mode from anonymous verification.
- Recheck before accepting a delayed response. Cancelling one planner releases only that waiter.

## Change boundaries and verification

For parallel work, assign an area with its tests. Coordinate changes to the shared interfaces called out here before changing consumers. Keep fixtures synthetic and isolate writable worktrees and artifact directories.

| Change area | Related state and lifetime |
| --- | --- |
| [Entry](#entry) | [Form and review work](#form-and-review-work) · [Edits and undo](#edits-and-undo) · [Lexical caches](#lexical-caches) |
| [Membership and labels](#membership-and-labels) | [Persisted schema and defaults](#persisted-schema-and-defaults) · [Edits and undo](#edits-and-undo) · [Editor draft](#editor-draft) |
| [Library UI](#management-ui) | [Editor draft](#editor-draft) · [Replacement and cancellation](#replacement-and-cancellation) · [Practice and navigation](#practice-and-navigation) |
| [Similarity and learning](#similarity-and-learning) | [Learning suggestion](#learning-suggestion) · [Live library](#live-library) |
| [Recall and practice](#recall-and-practice) | [Question and attempt](#question-and-attempt) · [Learning time](#learning-time) · [Form and review work](#form-and-review-work) |
| [Dictionary and evidence](#dictionary-and-evidence) | [Lexical caches](#lexical-caches) · [Preferences and dated content](#preferences-and-dated-content) · [Replacement and cancellation](#replacement-and-cancellation) |
| [Design and navigation](#design-and-navigation) | [Practice and navigation](#practice-and-navigation) · [Preferences and dated content](#preferences-and-dated-content) |
| [Recovery and desktop](#recovery-and-desktop) | [Startup and lifetime](#startup-and-lifetime) · [Automatic saves](#automatic-saves) · [Import and restore](#import-and-restore) |

### Entry

- [`lib/entryText.ts`](../src/lib/entryText.ts) parses and indexes entries. `findEntryWord` resolves a single spelling with the same first match as the batch index.
- [`entryLookup.ts`](../src/lib/entryLookup.ts) schedules bounded lookups. Fresh and daily definitions use the same admission rule. Blank glosses and word echoes go to manual review before insertion.
- [`entryPlan.ts`](../src/lib/entryPlan.ts) ranks and prefetches candidates through injected evidence. Its private synonym index owns group matching, deduplication and updates for earlier entries in the same batch. `include` returns a copy of the new word’s group IDs in library order.
- [`batchEntry.ts`](../src/lib/batchEntry.ts) allocates a draft on the first insertion and commits the reviewed plan. It checks word and group identities before writing. A reused word ID cannot replace a different spelling.
- The entry report reads the joined groups from the published library. If a synchronous listener replaced the synonym table, it checks the latest memberships across that table.
- Replan on relevant table or settings changes. `commitIfCurrent` replays over concurrent learning and activity changes without inserting another wait before publication.
- `selectShape` reuses a manual decision only for the same visible candidates. An explicit standalone choice prevents later automatic joins in this batch.
- `UnifiedEntry` owns both typed input and the daily definition action. An open review may remain on screen while planning resumes. A null progress label means idle or waiting for an answer. An empty label means processing has already started.
- [`EntryReview.tsx`](../src/sections/EntryReview.tsx) presents missing definitions and relation choices to the active batch. [`keyboard.ts`](../src/components/ui/keyboard.ts) checks composition before keyboard submission.

Preserve input order, explicit skip and manual actions, independent relation decisions and the batch limit. Run the entry tests and [`node tests/beta2.e2e.cjs`](../tests/beta2.e2e.cjs).

### Membership and labels

- [`lib/relations.ts`](../src/lib/relations.ts) resolves tables and repairs links. Only the transaction layer calls `repairRelations` on a draft.
- During import, the decoder verifies exact shape coverage, reverse links and member order before calling `restoreValidatedRelations`. Both paths prune short sets in `reconcileSets` and deduplicate membership within each set.
- Only [`libraryEdits.ts`](../src/lib/libraryEdits.ts) may call `validateLibraryTables` on a repaired draft. This preserves its distinct member arrays through final validation and undo. Ordinary snapshot validation still deduplicates in input order.
- [`grouping.ts`](../src/lib/grouping.ts) plans and applies moves. [`groupNames.ts`](../src/lib/groupNames.ts) owns stored and displayed names. `storedGroupName` returns the text and its origin together. An omitted edit inherits the stored name and its origin, even if unknown. An empty edit restores automatic naming. A supplied name is manual. Never guess the origin of an imported title from its resemblance to a list of words.
- [`managementView.ts`](../src/lib/managementView.ts) owns the relation index and binds `previewDrop` to it. The preview shares a single selection across all three zones. Only choices and a recommendation leave the planner. Commit validates the operation on a live draft.
- Build links from groups with at least two live members. A management view appends isolated cards in word order on the first `cards` read and reuses that array for subsequent reads.
- `managementWords` filters the unique word table through its membership index. Only when both the list key and distinct word IDs compare equal does it consult sorted cards for their first occurrence. List and search ordering use full locale sensitivity.
- `createManagementSearch` uses the first matching membership for navigation. [`sections/searchText.ts`](../src/sections/searchText.ts) maps highlights back to the original text and keeps excerpt boundaries between graphemes.
- `SelectedMembers` measures only enough chips to fill the preview. The complete draft order stays available in `MemberList`. `createMemberSearch` ranks possible additions, keeping the full result for narrower queries before limiting the visible list.
- [`hooks/useRelationView.ts`](../src/hooks/useRelationView.ts) memoizes both the index and the quiz pool by their four input tables. Pass current review statistics at draw time.
- [`LibrarySearch.tsx`](../src/sections/LibrarySearch.tsx) owns search input and paging. [`PageControls.tsx`](../src/sections/PageControls.tsx) also serves the main list. [`RelationTag.tsx`](../src/sections/RelationTag.tsx) labels membership in the list and member editor.

A word has one backing shape group, even alone. Both synonym and custom groups may overlap. Only a spelling-group change can displace a word from a third group. Keep ordered member lists and `Word.groupId` consistent. See [drag contracts](DRAG_GROUPING.md).

### Management UI

- [`sections/Management.tsx`](../src/sections/Management.tsx) owns the personal workspace, focus, search and editor selection. Its `ManagementResults` owns drop commands, retry progress, edit buttons and undo feedback. Pointer movement must not rebuild the toolbar or reread unrelated glosses.
- The toolbar holds its expanded height while pinned. A smaller resting height needs one full paint without a resize. Check the header and reservation with `checkManagementToolbar` in [`tests/pageFixture.cjs`](../tests/pageFixture.cjs).
- [`ManagementItem.tsx`](../src/sections/ManagementItem.tsx) renders cards and list rows. `WordSummary` reads the word, level and tags. `GroupLinks` owns the list buttons so navigation can change without rereading glosses or retaining the first word table through a long-lived callback.
- [`GuidePractice.tsx`](../src/sections/GuidePractice.tsx) provides lesson rules to the same cards and drag handlers without mounting the personal workspace. [`useManagementDrag.ts`](../src/sections/useManagementDrag.ts) owns drag targets, preview and scrolling. The drag session keeps its source and hover separate from the current card index.
- [`useManagementPage.ts`](../src/sections/useManagementPage.ts) owns order, filters, ordered rows, page selection and one-shot locations. The toolbar requests an order, a filter, a drop reveal or a member location. Only the paging hook sets the page request.
- [`hooks/useMemberDraft.ts`](../src/hooks/useMemberDraft.ts) stages changes, [`hooks/useMemberOrder.ts`](../src/hooks/useMemberOrder.ts) handles ordering and [`MemberList.tsx`](../src/sections/MemberList.tsx) renders the shared rows. Only [`ManagementEditor.tsx`](../src/sections/ManagementEditor.tsx) commits personal edits.
- Saves and destructive confirmations share `useManagementConfirmation`. Each opening accepts one successful submission. A failed change keeps the editor open for retry.
- [`WordFields.tsx`](../src/sections/WordFields.tsx) edits meanings, [`MemberActions.tsx`](../src/sections/MemberActions.tsx) combines mastery and destructive menus, and [`GroupMemberPicker.tsx`](../src/sections/GroupMemberPicker.tsx) owns candidate input and navigation.
- [`MasonryCards.tsx`](../src/sections/MasonryCards.tsx) lays out cards. [`DropZoneOverlay.tsx`](../src/sections/DropZoneOverlay.tsx) displays the available targets. [`CollapsibleGloss.tsx`](../src/sections/CollapsibleGloss.tsx) measures overflow and retains expanded text.
- [`ConfirmManagement.tsx`](../src/sections/ConfirmManagement.tsx) and [`managementFeedback.ts`](../src/sections/managementFeedback.ts) coordinate confirmations and undo. [`actionNotice.ts`](../src/components/ui/actionNotice.ts) controls the lifetime of notice actions.
- [`MasteryControl.tsx`](../src/sections/MasteryControl.tsx) displays levels in a row and edits a level in the draft. The guide uses the same control.

Keep drop targets tied to the original library, skip stale plans and preserve unrelated edits on undo. Run [`node tests/editor.e2e.mjs`](../tests/editor.e2e.mjs), [`node tests/v2.e2e.cjs`](../tests/v2.e2e.cjs) and `npm run test:guide`.

### Similarity and learning

- [`lib/similarity.ts`](../src/lib/similarity.ts) owns shape threshold bounds, spelling and pronunciation matching and clustering. `similarityScore` prunes only scores below its floor using the shared prefix and remaining UTF-16 units. `spellingMetrics` computes optimal string alignment distance and the longest contiguous match in one pass. Keep synonym answer grading separate because it counts adjacent swaps as two edits. Automatic clustering filters locked words before comparing spellings and maps matches to the original indices.
- [`lib/learn.ts`](../src/lib/learn.ts) owns sampling, cadence, threshold scoring, suggestions and trace retention.
- `readThresholdSuggestion` checks a worker result before it can create a trace. An explicit null records a completed sample without a recommendation. An invalid reply follows the failure path.
- [`platform/libraryWorkers.ts`](../src/platform/libraryWorkers.ts) owns worker cancellation and release. A raw reply is `unknown` until its job checks it.
- [`Settings.tsx`](../src/sections/Settings.tsx) presents regrouping previews. The worker entry points are [`recluster.worker.ts`](../src/platform/recluster.worker.ts) for grouping and [`threshold.worker.ts`](../src/platform/threshold.worker.ts) for suggestions. [`LearningNotice.tsx`](../src/sections/LearningNotice.tsx) presents the pending recommendation.
- `libraryEdits.inspectClusters` checks that each word appears exactly once and every locked group remains intact. `ClusterSource` identifies the inputs. Settings gets a verified `ClusterPreview` with counts or keeps the failed inputs.
- A commit requires the clusters and checks the result again against live inputs before drafting. Failed or cancelled previews are never committed.

Preserve manual groups. Learning suggestions belong to a live addition cycle. Run the similarity, learning and session tests plus desktop backup.

### Recall and practice

- [`lib/memorySchedule.ts`](../src/lib/memorySchedule.ts) owns due dates, mastery, answer updates and the limits for reading historical plans through `isMemoryPlan`. [`localCalendar.ts`](../src/lib/localCalendar.ts) supplies local keys, noon anchors and day boundaries.
- [`studyHistory.ts`](../src/lib/studyHistory.ts) derives due counts and activity totals. Its `studyMonth` builds the Monday-first calendar. Before history is ready it shows additions only. A legacy review can mark a date without increasing the activity totals.
- [`reviewForecast.ts`](../src/lib/reviewForecast.ts) simulates upcoming reviews. [`sections/ReviewCharts.tsx`](../src/sections/ReviewCharts.tsx) consumes the plan while the quiz is visible.
- [`quizRound.ts`](../src/lib/quizRound.ts) chooses questions and records retry history. `quizPool.scopeChoices` resolves a specific value with the same eligibility rules and labels as the full menu.
- The scope trigger keeps its keyboard prefix across tab switches. While hidden, `useScopeMenu` validates an explicit group without preparing the full menu or counting the default pool. A removed group resets setup even if an undo restores it before return.
- Before a continuation, check the original selection directly. A missing shape scope can still mean all words to the low-level draw.
- `scoreRound` counts attempts once per answer list for both progress and summary. A hinted or partial pass can count as correct while remaining eligible for retry. Skips never enter the denominator. A round without scored attempts has no grade or percentage in the summary. Earlier retries survive.
- Draws fix the random order and option positions. A choice with missing distractors ranks other groups on its first `options` read. That read caches the options and releases the ranking closure. Equal integer review weights use the same ticket boundaries as a sequential draw.
- [`quizRules.ts`](../src/lib/quizRules.ts) grades spelling and synonym answers. Each spelling hint defines its button and display together. The final step reveals the answer and sets the limit used for review credit. [`sections/quizModes.ts`](../src/sections/quizModes.ts) requires an accessible instruction for each concrete question type.
- `QuizQuestion` schedules one automatic advance for a correct single word and offers manual advance for every other answer. Only the waiting answer sets the deadline. Read the current callback when it fires so setup does not retain an old question pool.
- [`sections/QuizResponse.tsx`](../src/sections/QuizResponse.tsx) supplies the instruction, feedback layout, focused button and last-question label. [`sections/ChoiceResponse.tsx`](../src/sections/ChoiceResponse.tsx) owns option shortcuts, [`sections/SpellingResponse.tsx`](../src/sections/SpellingResponse.tsx) the spelling draft and selected hint level, and [`sections/SynonymResponse.tsx`](../src/sections/SynonymResponse.tsx) the unordered inputs and early submission dialog.
- [`ActivityChart.tsx`](../src/sections/ActivityChart.tsx) shows recorded activity. It shares [`chartAxes.ts`](../src/components/ui/chartAxes.ts) with the forecast.
- [`glossSenses.ts`](../src/lib/glossSenses.ts) groups senses for [`QuizGloss.tsx`](../src/sections/QuizGloss.tsx). [`QuizSummary.tsx`](../src/sections/QuizSummary.tsx) shares [`SynonymBreakdown.tsx`](../src/sections/SynonymBreakdown.tsx) with the group response.

Preserve new, due and early priority, local dates, group grading and scope. [Scheduling](MEMORY_SCHEDULING.md) documents the heuristic. Run [`node tests/quiz.e2e.mjs`](../tests/quiz.e2e.mjs) and schedule, forecast and quiz tests.

### Dictionary and evidence

- [`lib/dictionaryProviders.ts`](../src/lib/dictionaryProviders.ts) owns defaults, presets, credentials and edits. `isStoredProvider` checks the saved row shape. The empty form and optional text fields follow `DictProviderConfig`. An existing template need not meet the requirements for adding a new one.
- `dictionarySettings` gives each imported row a local key, including repeated service IDs. Never persist the row key or replace a service ID with it. Submit `changeDictionary` with the `dictionarySignal` from the list that supplied the key. The session rejects stale actions after any change to that list.
- `changeProviders` rejects invalid actions with `undefined`, keeps the list for accepted resubmissions and returns a new list only for a persisted change. A promotion across identical imported rows leaves the current request scope intact.
- [`sections/DictionarySettings.tsx`](../src/sections/DictionarySettings.tsx) owns each dialog draft. `ProviderField` pairs the visible labels with their controls.
- [`platform/dictionary/translation.ts`](../src/platform/dictionary/translation.ts) checks the signed services’ response fields before caching. Their result lists must be arrays. A malformed optional phonetic does not replace a valid translation. Custom endpoints keep their independent string and field-path rules.
- In [`platform/dictionary/wiktionary.ts`](../src/platform/dictionary/wiktionary.ts), `englishMeanings` reads up to two definitions per group before filtering blanks, preserves unknown labels and caps display at four senses. Wiktionary can stop at that limit. Dictionary API validates the remaining groups before supplying its phonetic.
- [`lib/definitionQuality.ts`](../src/lib/definitionQuality.ts) builds a single untyped meaning for plain translations and manual glosses. It distinguishes retries for suspect stored entries from the stronger evidence required to replace them.
- [`sections/useDefinitionRetry.tsx`](../src/sections/useDefinitionRetry.tsx) shares one request and busy state per word across cards and rows. The dictionary abort listener owns pending controllers without retaining a view or undo callback.
- [`platform/dictionary.ts`](../src/platform/dictionary.ts) binds the ordered providers. UI code uses the current library's lookup actions. Only platform code and tests can reach the underlying adapters.
- [`platform/lexicalTransport.ts`](../src/platform/lexicalTransport.ts) owns routing and deadlines through body reads. [`lib/wordnet.ts`](../src/lib/wordnet.ts) owns lemma identity and edition.
- [`youdao.ts`](../src/platform/dictionary/youdao.ts) checks primary results against the requested spelling. [`custom.ts`](../src/platform/dictionary/custom.ts) interprets custom responses. [`SynonymSettings.tsx`](../src/sections/SynonymSettings.tsx) edits verification preferences.

A missing chain and an empty chain have different meanings. Preserve misses, network failures, retry and cancellation as distinct outcomes. Run provider, evidence and generator tests plus [`node tests/recovery.e2e.mjs`](../tests/recovery.e2e.mjs).

### Design and navigation

- [`index.css`](../src/index.css) owns tokens and common layout. [`workspace.css`](../src/workspace.css) covers the workspace and responsive controls. Scoped styles live with the editor and guide.
- `components/ui` owns Radix controls, icon framing, hints and notices. Reuse the non-rendering Radix roots directly. Keep `data-slot` on rendered elements. Put the accessible name and formatted value on the slider thumb.
- `dialog-frame` and `dialog-backdrop` in `index.css` supply the base layout. Keep regular and alert dialog focus, dismissal and sizing rules with their respective controls.
- `--menu-row-height` and `--menu-padding` set menu geometry. The quick menu supplies a branch index. CSS aligns the submenu and fits up to eight rows, including scroll controls, in a select.
- [`QuickMenu.tsx`](../src/sections/QuickMenu.tsx) belongs to the navigation shell. [`Appearance.tsx`](../src/sections/Appearance.tsx) exposes the appearance preference. Use [`useReducedMotion.ts`](../src/hooks/useReducedMotion.ts) for motion preferences and [`lazySection.ts`](../src/components/ui/lazySection.ts) for feature loading failures.
- [`GuidedTour.tsx`](../src/sections/GuidedTour.tsx) selects lessons. [`GuideBook.tsx`](../src/sections/GuideBook.tsx) draws the book on the introduction and completion pages, [`GuideTerms.tsx`](../src/sections/GuideTerms.tsx) formats lesson text and [`GuideGesture.tsx`](../src/sections/GuideGesture.tsx) illustrates gestures.
- Keep shared overlays and notices in [`surfaces.css`](../src/components/ui/surfaces.css) and [`notifications.css`](../src/components/ui/notifications.css). Use [`guided-tour.css`](../src/sections/guided-tour.css) and [`management-editor.css`](../src/sections/management-editor.css) for feature styles.

Exercise both themes, narrow and wide windows, keyboard, pointer and reduced motion. Run `npm run test:wide`, `npm run test:motion` and desktop appearance and menu suites.

| Interaction | Shared controls |
| --- | --- |
| Actions and text entry | [`button.tsx`](../src/components/ui/button.tsx) · [`label.tsx`](../src/components/ui/label.tsx) · [`input.tsx`](../src/components/ui/input.tsx) · [`textarea.tsx`](../src/components/ui/textarea.tsx) |
| Selection | [`RadioGroup.tsx`](../src/components/ui/RadioGroup.tsx) · [`select.tsx`](../src/components/ui/select.tsx) · [`slider.tsx`](../src/components/ui/slider.tsx) · [`switch.tsx`](../src/components/ui/switch.tsx) |
| Dialogs and menus | [`dialog.tsx`](../src/components/ui/dialog.tsx) · [`alert-dialog.tsx`](../src/components/ui/alert-dialog.tsx) · [`dropdown-menu.tsx`](../src/components/ui/dropdown-menu.tsx) · [`popover.tsx`](../src/components/ui/popover.tsx) |
| Hints and feedback | [`HintLayer.tsx`](../src/components/ui/HintLayer.tsx) · [`progress.tsx`](../src/components/ui/progress.tsx) · [`sonner.tsx`](../src/components/ui/sonner.tsx) |
| Layout | [`separator.tsx`](../src/components/ui/separator.tsx) |

### Recovery and desktop

- [`platform/desktop.ts`](../src/platform/desktop.ts) declares the optional sandboxed bridge locally. Only preferences and snapshot storage may access the bridge through `getDesktopBridge`. UI code can check for the host and ask it to open the data folder.
- At the project root, [`electron/preload.cjs`](../electron/preload.cjs) exposes individual capabilities and [`electron/main.cjs`](../electron/main.cjs) validates their callers.
- [`DataTransfer.tsx`](../src/sections/DataTransfer.tsx) handles import, export and restore actions. The reset prompt shares the word count that Settings computes for regrouping. Exports read the current snapshot at confirmation. Portable files allow only the grouping threshold from settings. Private exports and restoring service settings during import require independent opt-ins. Internal snapshots and pre-import recovery keep the full configuration. [`snapshot.worker.ts`](../src/platform/snapshot.worker.ts) decodes a snapshot.
- The two hosts use [`shared/dictionaryProxy.cjs`](../shared/dictionaryProxy.cjs) for `/fwd` and `/youdao/`. Shared Node modules can use built-ins and data contracts. They cannot load Electron or enter the renderer.
- [`lib/version.ts`](../src/lib/version.ts) formats the embedded version. [`platform/startup.ts`](../src/platform/startup.ts) records opt-in startup timings.

Check old JSON, conflicts, out-of-space and restart with [`node tests/backup.e2e.cjs`](../tests/backup.e2e.cjs), [`node tests/exit.e2e.cjs`](../tests/exit.e2e.cjs) and `npm run test:extreme`. Run these against the unpacked app when changing the host or package.

## Compatibility and failure handling

- Entry identity uses NFKC and punctuation normalization. Lemmas, dictionary headwords and quiz answers have different matching rules. Shape comparison permits adjacent swaps. Mistake attribution uses ordinary Levenshtein distance. Combining them would change accepted answers or grouping.
- The fast primary provider retries once on network failure. A verified miss, an unverified definition and explicit cancellation follow separate paths. A daily article can remain useful without a translation. Vite development forwarding and the desktop protocol adapt the same response. The proxy checks each redirect under one deadline. Its response reader counts actual bytes, accepts 8 MiB and cancels larger responses.
- A dissolved group can retain metadata in the archive. Current records use the full record for equality. Untyped historical records use the ID, notes and ordered member IDs. Migrating an old singleton skips any previously archived ID. Commands edit live tables only. Finalization appends unique archive rows. Undo takes just that suffix from the committed snapshot, then matches the full records wherever they appear in the live archive.
- A valid import must fit, save a recovery copy and still match the unchanged session. The optional `finishBeforeImport` acknowledgement lets a current desktop roll back a superseded recovery write. The seven original methods, newer recovery and close capabilities, private close ticket and sender guards are covered by [`tests/desktopBridge.test.ts`](../tests/desktopBridge.test.ts). An unavailable recovery file can be retried. Missing and malformed files have distinct outcomes. Only a pending operation reads the recovery mirror at startup. `before-import-pending.json` holds the previous bytes and checksums for the previous and dated copies until acknowledgement. Treat it as private library data. A matching mirror can confirm or reverse an interrupted promotion. An uncertain result keeps the files available for a decision. A changed head stays in place. Missing or corrupt evidence blocks further imports until resolved.
- Keep downgrade copies paired with their application versions. Earlier releases may drop overlapping custom memberships or rewrite unmarked names on first use. Test upgrades against an isolated copy, compare both live stores and recheck after a normal exit and restart.
- The renderer has no Node integration. Context isolation, sandboxing, denied permission requests, guarded IPC and the desktop navigation policy live in the host. Dictionary credentials may be present in backups. Exclude personal data, backup contents, raw request URLs and credentials from fixtures and logs.
- Configuration lives in [`package.json`](../package.json), the TypeScript project files, Vite and the checked-in lockfile. Vite embeds the package version. Electron Builder uses it for the Windows binary and installer. `LEXICON_PROFILE=1` or `/?profile=1` enables local startup timings. See [startup and desktop checks](STARTUP.md). `LEXICON_TEST_DATA` selects an isolated profile. `LEXICON_EXE`, `LEXICON_ARTIFACT_DIR` and `LEXICON_TEST_BROWSER` select a packaged executable, separate results directory and Chromium binary respectively.

## Engineering gates

`npm run verify` runs the dependency checker, ESLint with zero warnings allowed, typed tests and the Vite production build. The Windows workflow in [`.github/workflows/verify.yml`](../.github/workflows/verify.yml) adds `npm run test:browser`, `npm run test:wide`, `npm run test:e2e` and `npm run test:extreme`.

### Source checks

- In the renderer, desktop, scripts and build configuration, ESLint limits nesting to four blocks and modified cyclomatic complexity to 20 per function. The modified rule counts a switch once and includes short-circuit expressions and default arguments. Keep one decision with its owner. Prefer a table or removing a redundant branch when that fits the behavior.
- The graph rejects unreachable modules, cycles, upward imports and unauthorized worker, icon, primitive control and host entry points. UI packages need a reachable renderer consumer.
- Register non-UI runtime packages with their owning adapter in [`scripts/check-architecture.mjs`](../scripts/check-architecture.mjs) (`adapterPackages`). Only the translation adapter imports js-md5. A build dependency does not automatically become available to the renderer. The report retains rejected imports for diagnosis.
- Lint grants direct fetch to [`platform/lexicalTransport.ts`](../src/platform/lexicalTransport.ts), worker construction to [`platform/libraryWorkers.ts`](../src/platform/libraryWorkers.ts) and local storage to the preferences, daily word and snapshot adapters. Other renderer modules must call their owners. Only [`platform/desktop.ts`](../src/platform/desktop.ts) reads the preload capability.
- [`eslint.config.js`](../eslint.config.js) assigns session creation, recovery and the save watcher to [`store/openLibrary.ts`](../src/store/openLibrary.ts). It limits mutation imports to the session and draft owners. Use named imports for protected modules. The same rules guard relation repair and construction of drag previews.
- Tests pin public bridge names, verify packaged files and require renderer exports to have a TypeScript consumer or an explicit named contract test. A script-only export needs a contract test too.

### Browser tests

- Browser fixtures serve static output without the Vite development configuration. [`tests/browserFixture.mjs`](../tests/browserFixture.mjs) verifies the loopback binding and uses the port Vite actually acquired, so parallel tests can use different ports. They restrict requests to the preview origin and reject dictionary forwarding paths.
- Use `openSeededLibrary` for a synthetic library or raw mirror. It removes the initializer after navigation, including on failure, so a reload reads the actual save. Keep network and worker mocks separate from library setup.

### Saved revisions

- Use `editAndWaitForMirror` in [`tests/pageFixture.cjs`](../tests/pageFixture.cjs) for one edit. Assert against the matched publication and check each side of an undo. At the revision limit only a content change can establish progress. Use `checkMirrorUnchanged` for effects that must leave no pending save.
- For startup, workers or multiple writes, use `waitForSnapshot` with a mirror or disk predicate. Compare its matched state or raw text without reading again. Reserve direct storage reads for raw fault probes that must observe several values together.

### Desktop tests

- Use `openQuickMenuForKeyboard` in [`tests/pageFixture.cjs`](../tests/pageFixture.cjs) before sending keys to the quick menu. Wait for the first item to receive focus from the app. Pointer tests can still open the menu directly.
- Desktop fixtures own disposable profiles across restarts and block remote requests and the two dictionary forwarding routes. Each suite collects renderer errors across its launches, including buffered errors from before the first window was bound.
- On Windows, frame-sensitive tests and hover scenarios move the live test window to the left of all displays to avoid interference from physical pointer movements. Only the frame-sensitive tests disable background throttling.
- [`tests/motion.e2e.cjs`](../tests/motion.e2e.cjs) samples each surface from before the click through visible completion or unmount. It saves the samples before checking placement and requires visible frames in the requested state. Appearance tests keep the window on screen.
- Stub provider responses in the renderer. Exercise host forwarding independently with the mocked transport in [`tests/dictionaryProxy.test.ts`](../tests/dictionaryProxy.test.ts).
- Compatibility aliases `desktop`, `unified` and `synonyms` invoke the same v2 management suite. An inventory test checks that each source scenario runs once.

### Package and measurements

- CI also packs the Windows directory with publication disabled and runs `npm run test:release -- --check-package` on that executable. The check compares ASAR paths and bytes with the local build. The rewritten manifest is checked by version and entry point. Builder removes `build.appId` from that manifest, so an AST test pins the native Windows registration to the source package configuration.
- For optional 10,000-word measurements, run [`node tests/library-performance.mjs`](../tests/library-performance.mjs) after building. Keep machine-specific timings separate from correctness assertions.
