# Working on Lexicon

Start with the [architecture and ownership map](docs/ARCHITECTURE.md#change-boundaries-and-verification).
Pick the area that owns the behavior and include its tests in the same change. Check the
[decision log and open questions](docs/GOVERNANCE.md) before changing a historical data contract.

- For parallel changes, use separate writable worktrees. Coordinate edits to a shared interface with
  its callers. Each worktree needs its own dependencies and build output. Use a separate
  `LEXICON_ARTIFACT_DIR` for concurrent suites and finish a build before testing its `dist/`.
- Run `npm run check:architecture -- --report` and search for the module path to see direct imports
  and consumers. For tooling, use `node scripts/check-architecture.mjs --json`. Check IPC, workers,
  stored JSON, CSS selectors and package assets separately when relevant.
- Reproduce the existing behavior with synthetic data. Move all callers to the owning implementation,
  retire the replaced path and cover the contract with a regression test. Document any compatibility
  path that still has a caller.
- Follow the [setup](README.md#build-and-run) and [verification](README.md#verification) instructions.
  Run `npm run verify` and the suites listed for the affected area. Use `tests/browserFixture.mjs`
  and `tests/desktopFixture.cjs` for isolated scenarios. Launching the desktop app directly can open a
  real profile. Keep personal backups, credentials and live dictionary traffic out of tests.
- In a handoff, name the commit, the checks that actually ran, and any remaining decisions or limits.
  Update the ownership map when the public boundary moves.
