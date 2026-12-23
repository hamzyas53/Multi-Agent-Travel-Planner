# Project instructions

- Read the active phase brief and [architecture](docs/architecture.md) before changing application code. Preserve [Phase 0 evidence](docs/phase-0-report.md) and keep its experiments isolated in `phase-0/`.
- Apply the installed Ponytail skill in full mode. Keep deterministic logic and data boundaries independent of React and inference providers.
- Use strict TypeScript, Zod at trust boundaries and synthetic fixtures in ordinary tests. Keep credentials, private trip data, raw prompts and raw traces out of source, logs and browser bundles.
- Use the pinned Node/npm versions and root lockfile. Run lint, formatting, types, tests and build before handoff.
- For `/graphify`, read the installed Graphify skill first. Use local code-only extraction with automatic skill refresh and model naming disabled. Keep graph outputs ignored and record the source revision and refresh time at handoff.
