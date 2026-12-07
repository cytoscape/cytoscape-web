import '../styles/index.css'

import { enableMapSet } from 'immer'
import React from 'react'
import * as ReactDOM from 'react-dom/client'

import { AppConfigContext } from '../AppConfigContext'
import { publishHostDescriptor } from '../app-api/federation/hostDescriptor'
import appConfig from '../assets/config.json'
import { currentDbScope } from '../data/db/dbScope'
import { rememberNdexAccessKeyFromUrl } from '../data/external-api/ndex/accessKeys'
import { initializeDebug, logStartup } from '../debug'
import ErrorBoundary from '../features/ErrorBoundary'
import { AppBootstrap } from './AppBootstrap'
import { BENCH_LIMITS_PROPERTY, withBenchLimits } from './benchLimits'
import { installDatabaseResetListener } from './databaseResetListener'
import { BootPhase } from './bootPhases'
import { getBootState } from './bootState'
import { initializeGoogleAnalytics } from './googleAnalytics'
import { initializeKeycloak, KeycloakContext } from './keycloak'
import { markBoot } from './metrics/bootMarks'
import { openDatabasePhase } from './openDatabasePhase'
import { isBootAborted, runPhase } from './runBoot'
import { repaintBootShell } from './shell/showBootShell'
import { resolveBootAuthentication } from './startAuthentication'
import { initializeTabManager } from './tabManager'
import { runOnIdle } from '@/utils/idlePrefetch'

// Boot entry point. Deliberately thin: it wires phases together and renders.
// The phases themselves live in their own modules, and runPhase gives each one
// timing and error handling — see boot_docs/boot.md for the full sequence.

// The embed (/embed/*) runs inside a third-party iframe, read-only and signed
// out. It skips every step that reaches outside the frame: the App API on
// window, the federation descriptor, window.name, Keycloak's SSO iframe and
// analytics (EMBED_MODE_SPECIFICATION.md).
const isEmbed = currentDbScope() === 'embed'

// Publish the host descriptor a federated app's Module Federation runtime reads
// to find this host's remoteEntry.js. Assigned SYNCHRONOUSLY at boot-chunk
// evaluation: a remote's beforeInit hook is synchronous and must never lose a
// race with this. Deliberately NOT part of window.CyWebApi below — that object
// arrives from an async import() and its consumers are gated behind
// cywebapi:ready, which is far too late and the wrong shape for a sync hook.
if (!isEmbed) {
  publishHostDescriptor(window, import.meta.env.BASE_URL, window.location.href)
}

// Assign CyWebApi to window for external consumers (browser extensions, LLM
// agents). Loaded asynchronously — it pulls in the store/data layer, which
// must not block the boot chunk. Consumers already have to wait for the
// cywebapi:ready event (fired in AppShell after stores hydrate) before use.
if (!isEmbed) {
  void import('../app-api/core').then(({ CyWebApi }) => {
    ;(window as any).CyWebApi = CyWebApi
  })
}

// scripts/bench-full-app.mjs raises the size limits for one scenario through
// a window property; every other page load gets config.json as it is.
const providedConfig = withBenchLimits(
  appConfig,
  (window as any)[BENCH_LIMITS_PROPERTY],
)

const initializeApp = async (): Promise<void> => {
  markBoot('init-exec')

  const rootElement: HTMLElement | null = document.getElementById('root')
  if (rootElement === null) {
    // Nothing to render into and nowhere to show an error — index.html is
    // broken. Throwing is the only signal available.
    logStartup.error('[boot]: #root not found; cannot start Cytoscape Web')
    throw new Error('Root element not found')
  }

  const root = ReactDOM.createRoot(rootElement)

  await runPhase(BootPhase.RUNTIME, () => {
    enableMapSet() // lets immer work with Map and Set
    initializeDebug()
    // Before render: the editor fetches a deep-linked network in an effect
    // that fires before AppShell's boot, so the share-link key must be in
    // memory first (#807).
    rememberNdexAccessKeyFromUrl(
      window.location.pathname,
      window.location.search,
    )

    // Independently guarded rather than inlined above: it touches an API a
    // hardened browsing context can refuse — window.name — and it is not a
    // prerequisite for the app, so being blocked must not abort the phase.
    if (!isEmbed) {
      try {
        initializeTabManager()
      } catch (cause) {
        logStartup.warn('[boot]: tab identity unavailable', cause)
      }
    }

    // Before the database opens and before anything renders, so every screen
    // this tab can end up on, the startup failure screen included, hears
    // another tab's Clear Local Cache. Guarded like the tab manager: a context
    // without BroadcastChannel loses cross-tab resets, not the app.
    try {
      installDatabaseResetListener()
    } catch (cause) {
      logStartup.warn('[boot]: cross-tab reset listener unavailable', cause)
    }
  })

  const {
    enabled: keycloakEnabled,
    keycloak,
    handleVerify,
    handleCancel,
    checkUserVerification,
  } = initializeKeycloak()

  // Started before the database gate on purpose: the silent-SSO check is
  // network-bound while the database open is disk-bound, so the two overlap.
  // Not awaited — the app renders optimistically over the SSO check.
  // CredentialStore's auth gate — not ordering — is what keeps a logged-in
  // user's startup fetches from going out anonymously. The check runs in a
  // hidden iframe and never navigates the top-level page, so if the database
  // gate below aborts the boot, an in-flight check is harmless under the
  // error shell.
  //
  // The embed never signs in: a third-party frame cannot rely on Keycloak's
  // cookies. Its NDEx requests go out anonymously, with the share-link key.
  // An instance with Keycloak disabled (VITE_DISABLE_KEYCLOAK=1, or no
  // keycloakConfig) boots signed out the same way, so a second local server
  // on a port Keycloak does not accept starts cleanly.
  const authResolution = resolveBootAuthentication({
    isEmbed,
    keycloakEnabled,
    keycloak,
    checkUserVerification,
    urlBaseName: appConfig.urlBaseName,
  })

  // The gate. A dead database is the one failure the app cannot render over —
  // AppShell's first act is to read the workspace from it — so on failure the
  // boot shell (already painted, no React required) switches to error mode and
  // we stop here rather than mounting the app over it.
  await runPhase(BootPhase.DATABASE, openDatabasePhase)
  if (isBootAborted()) {
    repaintBootShell({ error: getBootState().error })
    return
  }

  root.render(
    <AppConfigContext.Provider value={providedConfig}>
      <React.StrictMode>
        <KeycloakContext.Provider value={keycloak}>
          <ErrorBoundary>
            <AppBootstrap
              authResolution={authResolution}
              onVerify={handleVerify}
              onCancel={handleCancel}
            />
          </ErrorBoundary>
        </KeycloakContext.Provider>
      </React.StrictMode>
    </AppConfigContext.Provider>,
  )

  markBoot('react-render')

  // Analytics is pure overhead for startup: deferred to idle time so the gtag
  // script never competes with the boot-critical chunks or the SSO iframe for
  // the connection. Guarded because analytics storage can be refused by a
  // hardened browsing context, and that must not take anything down with it.
  if (!isEmbed) {
    runOnIdle(() => {
      try {
        initializeGoogleAnalytics()
      } catch (cause) {
        logStartup.warn('[boot]: analytics initialization failed', cause)
      }
    })
  }
}

void initializeApp()
