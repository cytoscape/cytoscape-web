# Cytoscape Web - Playwright Test Suite

This directory contains comprehensive Playwright end-to-end tests for Cytoscape Web, generated from the test plan in `comprehensive-test-plan.md`.

## Generating and designing tests

- Playwright prompts live in `docs/prompts/`
- Use `docs/prompts/playwright-test-planner.md` and
  `docs/prompts/playwright-test-generator.md` to plan and generate tests
- Use `docs/prompts/playwright-test-healer.md` to fix broken tests

## Component Testability: Using `data-testid` Attributes

To make components in `src/` easier to select and interact with in Playwright tests, UI elements are consistently annotated with `data-testid` attributes. This approach allows tests to reliably locate elements regardless of DOM structure or styling changes.

### Guidelines

- **Every interactive or dynamic element (buttons, panels, dialogs, form fields, menus, etc.) in the app should be given a unique `data-testid`.**
- The `data-testid` should be stable and descriptive, reflecting the element's purpose or function.
- Use the following pattern in your React components:

  ```jsx
  <button data-testid="main-save-button">Save</button>
  <input data-testid="network-search-input" />
  <div data-testid="sidebar-panel" />
  ```

- Avoid using dynamically generated or index-based `data-testid` values unless there are no alternatives.

### Benefits for Playwright Testing

- **Robust targeting:** Playwright selectors like `[data-testid="..."]` are not affected by class name or structural changes.
- **Readability:** Test code stays more readable and maintainable because selectors reflect UI intent.
- **Reduced flakiness:** Tests remain stable even as underlying implementation details or CSS evolve.

### Example Playwright Selector

```ts
await page.getByTestId('main-save-button').click()
// or, using CSS selector:
await page.locator('[data-testid="main-save-button"]').click()
```

> **Note:** If you add new UI elements, especially those with user interactions, always include a descriptive `data-testid` for seamless E2E testing.

## Test Files

Generated from the `test.describe` titles — keep this list in sync when adding
or removing a spec.

- **`annotation-canvas-lifecycle.spec.ts`** — Annotation canvas lifecycle (2 tests)
- **`app-api-active-network-view.spec.ts`** — App API network changes move the active view (#927) (1 test)
- **`app-api-switch-network-load.spec.ts`** — App API switchCurrentNetwork loads the network (#1050) (3 tests)
- **`cookie-consent.spec.ts`** — Cookie Consent (3 tests)
- **`core-apps.spec.ts`** — core apps from the deployment catalog: on at start, kept off once turned off, failures reported; install links update an older version in place and keep a newer one; an install link adds an app this Cytoscape Web cannot run turned off, with the reason and no switch; catalog Refresh keeps a running app's switch and makes an app available once a compatible version arrives; a failed core app can be turned off, an incompatible one is not started, and a fixed version loads after a reload (11 tests)
- **`cross-tab-sync.spec.ts`** — cross-tab synchronization (4 tests)
- **`cywebapi-ready.spec.ts`** — window.CyWebApi public surface (1 test)
- **`hierarchy-cell-view.spec.ts`** — Cell View availability for hierarchies (#630) (2 tests)
- **`host-descriptor.spec.ts`** — host descriptor contract (1 test)
- **`llm-query-options.spec.ts`** — LLM Query Options Dialog, including options and API key across a reload, a provider switch and the manual tab (#849) (11 tests)
- **`local-file-import.spec.ts`** — Local Network File Import (1 test)
- **`network-download.spec.ts`** — Network Download (1 test)
- **`network-property-menu.spec.ts`** — Network summary overflow menu (10 tests)
- **`new-empty-network.spec.ts`** — New Network > Empty (3 tests)
- **`onboarding-flow.spec.ts`** — first-run onboarding (3 tests)
- **`onboarding-tour-anchors.spec.ts`** — onboarding tour anchors (2 tests)
- **`remote-app-load.spec.ts`** — host loads a real federated remote (3 tests)
- **`self-loop-creation.spec.ts`** — Self-loop creation (1 test)
- **`smoke.spec.ts`** — App Shell (3 tests)
- **`table-browser-column-menu.spec.ts`** — Table Browser column menu, and deleting several columns from the toolbar (8 tests)
- **`table-browser-empty-rows.spec.ts`** — Table Browser has no rows without an element (#1169) (2 tests)
- **`table-browser-header-tooltip.spec.ts`** — Table Browser header tooltip (2 tests)
- **`table-browser-tabs.spec.ts`** — TableBrowser Tab Navigation (5 tests)
- **`table-browser.spec.ts`** — Table Browser (4 tests)
- **`toolbar-menu.spec.ts`** — Toolbar Menus (5 tests)
- **`undo-redo.spec.ts`** — Undo and Redo (1 test)
- **`url-import.spec.ts`** — URL Network Import (1 test)
- **`webgl-renderer.spec.ts`** — WebGL renderer: load, hover, select and PNG export with `webglMinElements` lowered to 1; Chromium only (1 test)
- **`workspace-filters.spec.ts`** — filters saved with Save Workspace come back with Open Workspace from NDEx (#1162), with the NDEx login mocked (1 test)
- **`workspace-persistence.spec.ts`** — Workspace Persistence (1 test)

## Running Tests

### Prerequisites

None. Playwright starts what it needs: it builds the app and serves it with
`vite preview` on `http://localhost:5500`, and serves the Module Federation
fixture remote on `http://localhost:4191`. The fixture is built twice (by
`npm run build:test-remote`, which the e2e scripts run first): version 1 at
`/remoteEntry.js` and version 2 at `/v2/remoteEntry.js`, whose marker says
`fixture v2`. `core-apps.spec.ts` uses version 2 to check that an update runs
the new code.

Because of that, **port 5500 must be free**: if you have a dev server running
there, the run fails with "already used" rather than silently testing whatever
that server happens to be serving.

**Unset `VITE_DISABLE_KEYCLOAK` before a run.** The build reads it from the
shell and from `.env` files, so a value exported for a second local instance
builds an app with sign-in off. See
`docs/specifications/STARTUP_SPECIFICATION.md` §2.4.1.

To run against the dev server instead of a build — HMR, unminified code, readable
stack traces, and a server on 5500 reused as-is — set `E2E_DEV`:

```bash
E2E_DEV=1 npx playwright test --project=chromium
```

Note that the dev server makes the suite noticeably flakier: the app is served
as thousands of unbundled modules, and parallel workers all cold-booting it at
once can push the app past the first assertion's timeout.

### Quiet output

Every test script has a `:quiet` variant (`npm run test:e2e:quiet`,
`npm run test:e2e:chromium:quiet`) that prints failures and a final summary only
— no per-test lines, no test stdio, and no `debug`-logger noise. It pairs
Playwright's `--quiet` with the custom reporter in `quiet-reporter.ts`; add both
flags when invoking `npx playwright test` directly:

```bash
npm run e2e:spec -- <spec>   # chromium, quiet, fixture remote built for you
```

The same thing spelled out, if you need other flags:

```bash
npx playwright test <spec> --project=chromium --quiet --reporter=test/playwright/quiet-reporter.ts
```

**AI agents must always use the quiet form, and must not run the whole suite
locally** — full-suite runs are flaky under worker contention, so CI owns them
and `.claude/settings.json` denies `npm test`, `npm run test:e2e[:chromium]`,
their `:quiet` variants, the `e2e:run` scripts, and a bare `npx playwright test`.
`scripts/run-playwright.mjs` enforces the same rule for every other caller:
a local run that names no spec, `--grep`, or `--shard` is refused unless
`CYWEB_FULL_E2E=1` is set. Running the one or few specs covering the change in
hand is encouraged.

### Run All Tests

```bash
npx playwright test test/playwright
```

### Run Specific Test File

```bash
npx playwright test test/playwright/application-initialization.spec.ts
```

### Run Tests in UI Mode

```bash
npx playwright test test/playwright --ui
```

### Run Tests in Debug Mode

```bash
npx playwright test test/playwright --debug
```

## Test Structure

Each test file follows this structure:

```typescript
import { test, expect } from './fixtures'

test.describe('Feature Name', () => {
  test.beforeEach(async ({ page }) => {
    // Common setup
  })

  test('Test Scenario Name', async ({ page }) => {
    // Test steps with comments from test plan
  })
})
```

## Test Plan Reference

All tests are based on scenarios defined in `comprehensive-test-plan.md`. Each test includes:

- Step-by-step instructions from the test plan
- Expected results verification
- Comments referencing the original test plan section

## Test Data

Test fixtures are available in `test/fixtures/`:

- Valid CX2 files: `test/fixtures/cx2/valid/`
- Invalid CX2 files: `test/fixtures/cx2/invalid/`
- Table files: `test/fixtures/tables/`
- NDEx networks: `test/fixtures/ndex/`

## Notes

- Tests assume fresh browser state unless otherwise specified
- Cookie consent is handled automatically in beforeEach hooks
- Some tests may require network connectivity for NDEx operations
- A test that needs a signed-in user can mock the login page: see `mockLogin` in `workspace-filters.spec.ts`. No account is used
- File upload tests may need adjustment based on file picker implementation

## Future Enhancements

Additional test scenarios that may require special setup:

- File import workflows with all supported formats
- Complete authentication flow with mock Keycloak
- Service apps integration testing
- Hierarchical/cell view features
- Visual regression testing
- Performance testing with large networks
- Cross-browser testing
