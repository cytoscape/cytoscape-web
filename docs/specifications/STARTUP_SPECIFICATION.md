# Startup Specification

The contract for Cytoscape Web's boot path. Implementation lives in
`src/boot/`; see `src/boot/boot_docs/boot.md` for the directory map and the
reasoning behind it.

## 1. Phases

A phase is a named stage of startup declared in `src/boot/bootPhases.ts`. Every
phase **executed through `runPhase`** (`src/boot/runBoot.ts`) gets the following
without its author doing anything:

- a `performance.mark`/`measure` pair named `cyweb.boot.<phase>`
- the boot shell's status message, if the phase declares one
- error capture, classification and logging
- an abort decision

`auth` is the one declared phase that does **not** run through `runPhase`, and
it is the exception that motivates the rule. The app renders optimistically over
the SSO check (§2.4), so there is nothing to await and therefore nothing for the
runner to wrap. `startAuthentication.ts` emits the `cyweb.boot.auth` measure
itself and owns its own error handling: it never rejects, publishing
`UNAUTHENTICATED` instead, because an unhandled rejection during boot is the
failure mode being avoided. It has no status message and can never abort the
boot. Treat it as a separately measured startup activity rather than as a
counter-example to the contract above.

| Phase       | Runs in                                                         | Fatal   | Message                |
| ----------- | --------------------------------------------------------------- | ------- | ---------------------- |
| `runtime`   | `bootstrap.tsx`                                                 | no      | Loading application... |
| `database`  | `bootstrap.tsx`                                                 | **yes** | Loading application... |
| `auth`      | `startAuthentication.ts` (measured, not run through `runPhase`) | no      | —                      |
| `workspace` | `steps/loadWorkspaceState.ts`                                   | no      | Loading workspace...   |
| `deep-link` | `steps/resolveDeepLink.ts`                                      | no      | Loading workspace...   |
| `imports`   | `steps/runUrlImports.ts`                                        | no      | Importing network...   |
| `publish`   | `steps/publishWorkspace.ts`                                     | no      | Loading network...     |
| `intents`   | `steps/runInstallIntents.ts`                                    | no      | —                      |
| `route`     | `steps/runAppShellBoot.ts`                                      | no      | —                      |

The embed route (`/embed/*`) does not mount `AppShell`, so the last six
phases never run there. `runtime` skips the tab manager, `auth` is not
started (the frame stays signed out), analytics never loads, and
`database` opens an in-memory database. The embed then runs
`steps/runEmbedBoot.ts`: the NDEx summary, the size check, and a workspace
holding only that network (`EMBED_MODE_SPECIFICATION.md`).

Adding a stage means adding a row and a `runPhase` call — not following `auth`'s
example, which exists only because it is never awaited. Do not add bare `await`s
to the boot path: that is how the pre-existing pipeline became untimed and
unguarded.

## 2. Rules

### 2.1 A phase must not throw past its runner

`runPhase` returns `{ ok: true, value }` or `{ ok: false, error }`. It never
rejects. Callers must not re-throw a failed result; the point is that a caller
_cannot_ accidentally skip later phases.

### 2.2 Only `database` is fatal

A fatal phase aborts the boot: `bootState` switches to the error shell and no
further phase runs. Everything else degrades to a working, if less complete,
application:

| Failure     | Outcome                                                          |
| ----------- | ---------------------------------------------------------------- |
| `workspace` | Empty workspace plus an error message. App is usable.            |
| `deep-link` | Workspace without that network, plus a message.                  |
| `imports`   | Other imports still succeed; each failure is reported.           |
| `intents`   | App not installed; message. Boot continues.                      |
| `database`  | **Boot stops.** Error shell explains and does not mount the app. |

The `workspace` row is about the stored workspace itself. A failed NDEx request
for missing network summaries does not fail the phase: publishing an empty
workspace would store it next to the real one. `loadWorkspaceState` keeps the
workspace and the summaries stored in the browser, and reports how many networks
have none. It reports the same when NDEx answers without some of them, which is
how it treats networks the user cannot read, and suggests signing in if the user
is signed out.

`database` is fatal because AppShell's first act is to read the workspace from
IndexedDB — rendering over a dead database only relocates the failure.

**The one recoverable fatal case carries a button.** A `schema-too-new` failure
(this origin holds a database written by a newer build) is the only boot failure
with an action the reader can take, so its error shell offers
"Clear Cache and Reload Cytoscape" — the same wording and the same
`clearLocalCache()` function as the error page's button in
`src/features/Error.tsx` and Help › Developer › Clear Local Cache. The React
button cannot be reused directly because React never mounts on this path, so
`clearLocalCache()` imports no React, router or store code. The action writes
to a status line under the button: while another tab holds a database open it
names the database and asks the reader to close their other tabs (the clear
then finishes and loads the app root by itself, dropping the current path and
query), and a clear that fails shows its reason
there before throwing, which re-enables the button and keeps the reader on the
shell.

Two constraints on that button:

- **Arm, then confirm.** The first click swaps the label and reveals what will be
  destroyed; only the second click runs. Clearing the cache destroys every
  network, style, installed app and setting with no undo, and the shell is too early to have the app's
  `ConfirmationDialog` available.
- **Never offered for `unavailable`.** A blocked IndexedDB (private browsing) is
  not fixed by clearing data, and offering it there would send people to destroy
  data for no reason.

Recoveries are declared as data on `BootShellError.action` and dispatched by id
through `shell/bootShellActions.ts`, so the markup module stays dependency-free
and one delegated listener serves both renderers. See `src/boot/boot_docs/boot.md`.

### 2.3 `publish` and `route` always run

`publishWorkspace` is what unblocks `waitForWorkspaceHydration()` and makes the
app usable. `route` is what strips the consumed search params. Neither may be
skipped because an earlier phase failed — if `route` is skipped, a reload
replays the same failing URL. Covered by `steps/runAppShellBoot.test.ts`.

### 2.4 Auth never blocks rendering

The app renders optimistically over the SSO check. Safety comes from
`CredentialStore`'s auth gate, not from ordering. The check is started
**before** the `database` gate: silent SSO is network-bound while the database
open is disk-bound, so the two overlap instead of queueing. The check runs in a
hidden iframe and never navigates the top-level page, so an in-flight check is
harmless even when `database` aborts into the error shell. Therefore:

- **Every** terminal path in `startAuthentication` must call
  `completeAuthInitialization()`, exactly once. A path that does not will hang
  every `getToken()` caller for the life of the page.
- The gate opens when the SSO check settles, **before** the email-verification
  lookup that may follow. That lookup is a second network call and must not sit
  on the critical path.
- The outcome is a subscribable source, not a promise. The 4s watchdog can
  publish `UNAUTHENTICATED` before a merely-slow check returns, and a settled
  promise could not be corrected — which used to leave a signed-in user marked
  logged out for the whole session.
- No watchdog on `localhost`/`127.0.0.1`: a developer pointing at a local
  Keycloak should see it hang rather than have it silently downgrade.
- The SSO check runs on every deployed host and, locally, only on the dev
  server at exactly `http://localhost:5500` — the one local origin the NDEx
  Keycloak accepts as a redirect. Without it a login lasts only until the
  next reload. `127.0.0.1`, other ports (including a dev server started with
  an explicit `--port`, which `strictPort` does not prevent), and a production
  build served locally (`vite preview`, used by e2e) skip it: keycloak-js puts
  no timeout on the silent-check iframe, so a rejected redirect there would
  keep the token gate shut with no watchdog to open it.

### 2.4.1 Keycloak can be disabled

`isKeycloakEnabled()` (`src/boot/keycloak.ts`) returns false when either holds:

- `VITE_DISABLE_KEYCLOAK` is `1` or `true` (any case).
- `config.json` omits `keycloakConfig`, or it lacks `url`, `realm` or `clientId`.
  A present but incomplete `keycloakConfig` logs a `logStartup` warning that
  names the missing fields, since it is most likely a typo.

When it is false, `resolveBootAuthentication()` returns `signedOutResolution()`,
the same outcome as the embed:

- `keycloak.init` never runs, so no silent-check-sso iframe loads and no
  Keycloak error is logged.
- The token gate never closes. `getToken()` resolves at once with `''`.
- The `KeycloakContext` client is unconfigured and never initialized. Its
  `authenticated` is undefined, so the Data menu treats the user as signed out:
  - "Open Network(s) from NDEx..." still works. It searches and opens public
    networks anonymously; `LoadFromNdexDialog.tsx` sends a token only when
    signed in, and hides the "only mine" checkbox.
  - "Open Workspace from NDEx...", "Save Network to NDEx", "Save Copy to
    NDEx", "Save Workspace" and "Save Workspace As..." stay disabled.
- `LoginButton` does not call `login()`. Its tooltip reads "Sign-in is
  disabled for this instance".
- The built `index.html` has no preconnect to the Keycloak origin.
  `bootPreconnectOrigins()` (`src/boot/keycloakSettings.ts`) applies the same
  rule at build time.

Use it to run more than one local instance at once. The NDEx Keycloak accepts
only `http://localhost:5500`, so a second worktree serves on another port with
the flag set:

```bash
VITE_DISABLE_KEYCLOAK=1 npx vite --port 5501 --strictPort
```

A production build reads the flag at build time:
`VITE_DISABLE_KEYCLOAK=1 npm run build`, then `npx vite preview --port 5502`.

### 2.5 Only boot-critical work runs before render

Google Analytics initialization is scheduled for browser idle time after
`react-render` (`runOnIdle` in `src/utils/idlePrefetch.ts`): the gtag script is
pure overhead for startup and must not compete with boot-critical chunks or
the SSO iframe for the connection. It starts only when the visitor has
accepted cookies (`cytoscapeWebCookieConsent` is `"true"`); otherwise the
cookie banner's **Accept** starts it (#855).

`publish` additionally starts a **cache-only** read of the current network
(`src/data/prefetch/networkPrefetch.ts`) so the IndexedDB deserialization
overlaps the editor chunk's download and mount; `useLoadCyNetwork` consumes it
and falls back to a normal read on any miss. The prefetch never touches NDEx —
that path needs the auth token and must not race the SSO check.

### 2.6 The boot shell has exactly one markup source

`bootShellMarkup.ts` produces the HTML; `showBootShell()` and `BootShell.tsx`
both render it. Do not add markup to one renderer only — `bootShell.test.tsx`
asserts the two produce byte-equal DOM, which is what makes the plain-DOM to
React handoff flash-free.

The shell must stay dependency-free. It paints before react-dom and the shared
MUI chunk arrive; a single `@mui/material` import there puts that whole bundle
on the first-paint critical path.

### 2.7 URL params are a mount-time snapshot

The boot both reads the search params and, in `route`, strips them. Steps
receive the snapshot taken when AppShell mounted. Never re-read
`window.location.search` mid-boot — it will eventually see the boot's own
cleanup. Flags needed after `route` (e.g. `?bootReport`) must be captured at
first-chunk load; see `metrics/bootFlags.ts`.

## 3. Milestones and measurement

Point marks, recorded first-write-wins (StrictMode invokes effects twice):

| Milestone                  | Meaning                                           |
| -------------------------- | ------------------------------------------------- |
| `shell-painted`            | Boot shell is on screen. First paint.             |
| `init-exec`                | The bootstrap chunk started executing.            |
| `react-render`             | `root.render` returned.                           |
| `auth-settled`             | SSO check settled; the token gate is open.        |
| `app-shell-mounted`        | AppShell's boot effect fired.                     |
| `workspace-hydrated`       | Stores published; `cywebapi:ready` about to fire. |
| `workspace-editor-mounted` | The editor is on screen; no boot shell remains.   |

Milestones are named for what happened, not for what a reader might infer:
`workspace-editor-mounted` does not mean the canvas finished drawing.

`publishBootReport()` fires at the last milestone and folds in the browser's
own metrics (FCP, TTFB, transfer size) plus the build's version and commit.
Available via `window.debug.boot.report` in debug mode and as an overlay under
`?bootReport`.

**There is no CI budget on any of this.** A first-paint regression is visible
while developing but nothing fails a build over it. Playwright also runs only
against the dev server, so `bootShellPlugin` — which is build-only — has no
automated coverage; its injections must be checked against a real
`npm run build` (the plugin warns rather than failing, since a miss is
otherwise silent).

## 4. Reference measurements

Production build, 4 Mbps / 100ms latency, median of 5 cold loads. Recorded so a
future change has something to compare against; re-measure rather than trusting
these.

| Milestone                  | ms   |
| -------------------------- | ---- |
| first contentful paint     | 268  |
| `shell-painted`            | 252  |
| `init-exec`                | 1370 |
| `react-render`             | 1383 |
| `auth-settled`             | 1374 |
| `app-shell-mounted`        | 3233 |
| `workspace-hydrated`       | 3250 |
| `workspace-editor-mounted` | 3700 |

Recorded after the #603 load-performance series (empty workspace; the
cold-load JS transfer for the same scenario was 973 KB, down from 1292 KB
before the series, with cytoscape and the feature chunks off the pre-render
path and the table-loader form chunks no longer fetched at cold load).

One negative result worth keeping: injecting `modulepreload`/`prefetch`
hints for the App/AppShell/WorkspaceEditor chunk closures was measured and
rejected. Bandwidth, not discovery latency, binds this path — equal-priority
preloads starved the chunks that gate `init-exec`/`auth-settled` (both
regressed to ~2.8 s), and low-priority prefetch was slower everywhere.
Re-measure before reintroducing hints.

The gap from `shell-painted` to `init-exec` is the Module Federation shared
chunk downloading; that is the cost the boot shell exists to cover, not a
regression.

## 5. Related

- `src/boot/boot_docs/boot.md` — directory map and design reasoning
- `docs/specifications/ROUTING_SPECIFICATION.md` — search params and navigation
- `docs/specifications/DEBUG_GUIDE.md` — logging policy
