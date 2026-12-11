# Environment Reference

> Detail split out of `AGENTS.md` §5 so the always-loaded file stays small.
> Build system, runtime configuration files, and repo scripts.

### Build System

Vite 8 with the Module Federation Vite plugin provides the microfrontend build:

- Module Federation exposed modules are defined in `src/app-api/federation/federationExposes.ts` and wired into `vite.config.ts`.
- Shared singletons: react, react-dom, @mui/material
- Vite's `define` option injects git commit hash and timestamps at build time
- Production builds strip direct `console.*()` calls through Vite's Oxc minifier configuration

### Important Files & Configuration

| File                      | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/assets/config.json`  | Runtime configuration: NDEx server URL, thresholds (`maxNetworkElementsThreshold: 26000`, `maxEdgeCountThreshold: 20000`, `maxNetworkFileSize: 500MB`, `maxUrlImportFileSize: 10MB` for `?import=<url>` links), `webglMinElements: 10000` (networks this large draw with WebGL; 0 or unset never does, `CyjsRenderer_docs/CyjsRenderer.md`), Keycloak auth (optional: without a complete `keycloakConfig`, or with `VITE_DISABLE_KEYCLOAK=1`, the app boots signed out; see `docs/specifications/STARTUP_SPECIFICATION.md` §2.4.1), Google Analytics ID. Named analytics events go through `trackEvent` (`src/data/analytics/trackEvent.ts`) |
| `src/assets/apps.json`    | The deployment's core apps, on by default: an `AppCatalogEntry[]` served at `<base>apps.json`. `[]` in the repository; a deployment's build script swaps in its own list. See `src/data/task/README.md` § Asset Files                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `src/debug.ts`            | Structured logging system (debug package)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `src/AppConfigContext.ts` | React context for runtime app configuration                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `src/custom.d.ts`         | Global TypeScript type declarations                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `src/boot/`               | The entire startup path — boot shell, phase orchestrator, instrumentation. See `src/boot/boot_docs/boot.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `src/boot/bootstrap.tsx`  | Boot entry (calls `enableMapSet()`, sets up logging, renders)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

**Environment variables:** The committed `.env` file is empty. The one variable read is `VITE_DISABLE_KEYCLOAK` (shell or `.env*` files; see `STARTUP_SPECIFICATION.md` §2.4.1). Build-time metadata is injected through Vite's `define` option.

### Scripts

| Script                                       | Purpose                                                                                                           |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `scripts/generate-test-fixtures/`            | Generate CX2, SIF, table, and URL test fixtures                                                                   |
| `scripts/generate-model-diagram/`            | Generate Mermaid diagrams of model dependencies                                                                   |
| `scripts/generate-state-diagram/`            | Generate state structure diagrams                                                                                 |
| `scripts/download-ndex-networks.ts`          | Download networks from NDEx for testing                                                                           |
| `scripts/manual-database-snapshot-export.js` | Export IndexedDB snapshots                                                                                        |
| `scripts/check-manual-drift.mjs`             | List manual pages a branch's changes may make stale (CI job **Manual Drift**)                                     |
| `scripts/capture-manual-screenshots.mjs`     | Capture the in-app manual's screenshots from their recipes (workflow **Manual Screenshots** for committed images) |
| `scripts/batch-renaming/`                    | CSV-based batch file renaming with git-mv                                                                         |
| `scripts/bench-embed.mjs`                    | Measure load and draw times of the `/embed` route against the standalone embed prototype (#871)                   |
| `scripts/bench-full-app.mjs`                 | Measure the full app's load and draw times; results go in `CyjsRenderer_docs/performance.md`                      |
| `scripts/render-parity/diff-png.mjs`         | Aligned image diff of two PNG renders: SSIM, pixel diff, ink IoU, heatmap. See its `README.md`                    |
| `scripts/render-parity/check-parity.mjs`     | Check Web renders against the committed Desktop baselines and `thresholds.json`; needs no Cytoscape Desktop       |

---
