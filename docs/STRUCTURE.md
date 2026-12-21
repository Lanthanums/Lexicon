# Repository structure

| Directory or file | Purpose |
| --- | --- |
| `src/` | React application, shared controls, vocabulary state and learning rules. `sections/Management.tsx` and `ManagementEditor.tsx` provide the current management interface. |
| `electron/` | Sandboxed desktop window, preload bridge, exit checks, local snapshots and pre-import recovery. |
| `shared/` | Shared JSON for desktop and renderer code. Node-only dictionary forwarding for Vite and Electron. |
| `public/wordnet/` | Public offline lexical index, pinned-source manifest and original dataset licences. |
| `assets/` | Desktop application icon. `public/favicon.ico` serves the browser build. |
| `scripts/` | Architecture checker, icon and WordNet generators, pinned upstream hashes and production licence collector. |
| `docs/` | Architecture, decisions, progress, scheduling and grouping rules, release notes and upstream licences. |
| `tests/` | Typed unit tests, browser and Electron integration suites using synthetic libraries and isolated profiles. Older desktop/unified/synonyms entry points remain as compatibility aliases. |
| `README.md`, `README_zh.md` | English and Chinese product, usage and development guides. |
| `AGENTS.md` | Starting point for parallel work, verification and handoff. |
| `LICENSE` | MIT application licence. Third-party data retains its own terms. |
| `package.json`, `package-lock.json` | Application version, scripts and pinned dependency resolution. |

`package.json` provides the version for the app, About section and Windows packages. `tsconfig.base.json` defines shared compiler options. App, Node tools and typed tests have separate projects.

Generated folders (`node_modules/`, `dist/`, `release/`, `verification/`), user profiles, backups and credentials stay outside Git. `npm run build` generates `dist/`. Windows package commands generate `release/`.

Start with [architecture and ownership](ARCHITECTURE.md) for the entry points, state lifetimes and tests to run for each area. See [governance](GOVERNANCE.md) for decisions, migration evidence and pending work. Use `npm run check:architecture -- --report` for the file-level dependency graph.
