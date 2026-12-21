# Lexicon

**Give every word a place.** A Windows desktop vocabulary app for collecting words, connecting related meanings and practising recall.

[简体中文](README_zh.md) · [Downloads](https://github.com/Lanthanums/Lexicon/releases) · [Release guide](docs/RELEASE_NOTES.md)

The current version is **v5.0** (`5.0.0`). The interface is in Chinese, with light, dark and system appearance modes. Windows downloads and checksums for published versions are listed on [GitHub Releases](https://github.com/Lanthanums/Lexicon/releases).

## Your word space

| Area | What you can do |
| --- | --- |
| Today | See a daily word, calendar and actual learning activity over the past 14 or 30 days, then start reviewing. |
| Input & Management | Look up definitions, add words in batches, organise spelling, synonym and custom groups, or keep words on their own. |
| Quiz | Practise with multiple choice, spelling, progressive hints and synonym recall; consolidate mistakes afterwards. |
| Settings & Backup | Change appearance and dictionary preferences, configure synonym matching, and export, import or recover your library. |

## Get started

For a packaged Windows build, download the version you want from [Releases](https://github.com/Lanthanums/Lexicon/releases). Use the installer, or fully extract the portable archive and run `Lexicon.exe` inside its application folder. Close older instances first.

1. Open **词库** and enter a word. To add several, separate them with semicolons, for example `effluent;affluent;effulgent`. Chinese semicolons and pasted lines also work. Each query handles up to 100 words and leaves the rest in the input field. Case, fullwidth characters and curly apostrophes are normalised for duplicate detection.
2. Review missing definitions or ambiguous grouping choices together, then save the batch. If a reviewed grouping candidate changes, the app asks you to choose again. Cancelling keeps your input and adds nothing.
3. Organise your words, then open **综合抽查** to practise. Export a JSON backup from **设置** when you want a portable copy of your library.

The first-run guide introduces all four areas. Choose a lesson to practice grouping words, merging groups, reordering members or adjusting mastery. Each lesson uses the actual controls and a temporary library. Preview a gesture, retry it or skip it. Press Escape to return to your page. Reopen the lesson directory from Settings or the top-right menu.

## Organise words and relationships

Neutral text labels identify spelling, synonym and custom groups. A word can belong to many synonym and custom groups and at most one spelling group. Custom groups keep independent order and share one learning record per word. When you add a word, Lexicon joins the matching synonym groups automatically and shows the result in a notification. You can adjust memberships in the group editor.

Hover or focus a card to edit or retry a lookup. Cards show words, phonetics, expandable definitions and five mastery dots. The pencil opens a unified editor for names, notes, type, members, order and word details. Expand a member to edit definitions, phonetics, usage and examples. The list view shows each word once with its memberships and sorting controls. Both views paginate large libraries. Search by spelling, definition or group name and jump to the result. The input and toolbar stay visible in a compact layout while you scroll.

| Less obvious interaction | Result |
| --- | --- |
| Drag a word onto another card | Release in the spelling, synonym or custom zone to join or create a group. |
| Drag a card from outside its word areas | Take the whole group and choose the result type on the destination card. |
| Hold the three-line grip in the editor, then drag | Reorder members. Focus the grip and use the up/down keys as an alternative. |
| Click the five mastery dots in the editor | Open a 0–5 slider. Changes take effect when you save; manual adjustments do not add practice counts. |

The preview shows which groups will be kept or replaced. Changes save on release. Use Undo to restore them, or open the pencil editor to change a group's type. See the [drag-and-drop rules](docs/DRAG_GROUPING.md). Recalculating automatic spelling groups runs in the background and preserves manually curated groups.

The editor distinguishes **removing from a group**, **deleting a word everywhere** and **dissolving a group**. Removing or dissolving preserves the words and their learning history; deleting a word removes its relationships and history. Named or annotated groups that dissolve are recorded in the exportable relation archive. Confirmations and undo help you review these actions, and closing an editor with unsaved changes asks before discarding them.

## Practise and review

The quiz setup offers six modes in three rows, with scope and question count beside them on wide windows. Review prioritises due words, then new words, with advance practice available afterwards. Intervals respond to elapsed recall and mistakes; an incorrect answer is scheduled to return after about five minutes. Immediate repetitions do not keep inflating the interval.

Spelling hints reveal the first letter, phonetics and then the full word. Assisted answers do not increase mastery. Synonym recall accepts answers in any order: groups of up to three require all members, while larger groups require at least 80%, rounded up. Missed members remain available for consolidation even when the group passes. Retry queues carry across additional rounds until completed or reset.

Scheduling uses a transparent heuristic exponential model. It is not trained FSRS and does not provide a calibrated personal retention estimate. The seven-day forecast assumes all scheduled reviews are answered correctly and no words are added. See [Memory scheduling](docs/MEMORY_SCHEDULING.md) for the rules and limits.

## Local data, dictionaries and backups

Your library stays on your device. Desktop snapshots and pre-import recovery copies can use disk storage when browser storage runs out. JSON imports require confirmation, and desktop snapshots support up to 32 MiB. An existing installation can open its library after upgrading.

- Export a backup before switching versions. JSON includes word IDs, definitions, learning history, custom groups and member order. Export relation history in Settings or find it in the backup’s `relationArchive` field.
- A failed read opens a read-only preview. Retry, search readable words or export a copy. Restore access to inaccessible files before continuing. On validation errors, confirm preservation before editing. The desktop stores verified originals under `backups/protected-*`.
- On normal desktop exit the app checks the latest save. If writing to disk failed, it tells you whether the browser copy succeeded. Retry, export a standard backup, stay in the app or confirm exit. Forced termination can lose unsaved changes.
- After an interrupted import, startup checks the recovery copies. You can defer a decision about an uncertain result. Further imports and restores pause until you resolve it. Your main library stays separate.
- Standard exports omit dictionary services, custom URLs and API keys. Imports keep the current device’s service settings by default. For private transfers, opt in during both export and import. Private files and local recovery copies may contain credentials in plain text. Check notes and definitions before sharing any file.
- Offline synonym candidates use the bundled **Open English WordNet 2025** index, including direct links between related adjective senses. Optional API verification uses Datamuse; it is requested only when the library already holds an offline candidate, runs in parallel for a batch, and skips the rest of the batch once the service fails. Definition lookups use the configured dictionary services. These requests need a network connection. No on-device model is installed or trained.
- Public dictionary data is separate from your personal library. Dataset and dependency licences remain in [Third-party notices](docs/THIRD_PARTY_NOTICES.md).

## Build and run

Use Node.js 22.12+ or 24 and npm. Windows is the supported packaging target.

```sh
git clone https://github.com/Lanthanums/Lexicon.git
cd Lexicon
npm ci
npm run setup:electron
npm run build
npm run desktop
```

For browser-based UI development, run `npm run dev`. Desktop snapshot and native appearance integration require Electron.

```sh
# Windows application folder
npm run desktop:pack

# Windows installer
npm run desktop:dist
```

Generated packages are written to `release/`. The source checkout contains no personal profiles, API credentials or installed dependencies.

## Verification

`npm run verify` runs the architecture check, lint, typed unit tests and production build. Use `npm test` for the typed unit suite alone.

```sh
npm run verify
npm run test:e2e
npm run test:extreme
```

For the browser-only suite, run `npm exec -- playwright install chromium` after building, then run `npm run test:browser`. The suite uses a temporary browser context and checks legacy import, appearance persistence and damaged snapshot recovery.

Tests use synthetic libraries and isolated profiles. Coverage includes word and card drags, a 103-entry paste, a 10,000-word library, snapshot recovery after browser storage runs out, and light and dark layouts at desktop and narrow widths.

Set `LEXICON_EXE` to test a packaged executable and `LEXICON_ARTIFACT_DIR` to choose a report directory. `npm run test:guide` and `npm run test:motion` run the focused suites. The desktop/unified/synonyms compatibility entry points all run the management suite in `tests/v2.e2e.cjs`. For batch entry and synonym review, run `node tests/beta2.e2e.cjs`. Both suites are included in `npm run test:e2e`.

For a byte-for-byte check of this checkout, run `npm run desktop:pack -- --publish never`, set `LEXICON_EXE` to the generated `release/win-unpacked/Lexicon.exe` and run `npm run test:release -- --check-package`. This also compares the running ASAR file list, entry point and version against the build.

The Windows installer is unsigned.

## Repository layout

`src/` contains the application, `electron/` the desktop host, `public/wordnet/` the offline index, `scripts/` the build/data tools, `docs/` the technical notes and licences, and `tests/` the regression suites. Generated packages and personal profiles are excluded from Git. See [Repository structure](docs/STRUCTURE.md), [architecture and ownership](docs/ARCHITECTURE.md) and [migration decisions](docs/GOVERNANCE.md).

## Licence

Lexicon is released under the [MIT License](LICENSE), by **Lanthanums**. Bundled datasets and dependencies retain their respective licences and attribution.
