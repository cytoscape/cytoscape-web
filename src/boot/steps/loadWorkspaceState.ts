import cloneDeep from 'lodash/cloneDeep'

import {
  getAllAppliedWorkspaceFiltersFromDb,
  getAllFilterConfigsFromDb,
  getAllWorkspaceFiltersFromDb,
  getNetworkSummariesFromDb,
  getUiStateFromDb,
  getWorkspaceFromDb,
} from '@/data/db'
import { useAppDataStore } from '@/data/hooks/stores/AppDataStore'
import { useCredentialStore } from '@/data/hooks/stores/CredentialStore'
import { useFilterStore } from '@/data/hooks/stores/FilterStore'
import { useSharedStyleStore } from '@/data/hooks/stores/SharedStyleStore'
import {
  DEFAULT_UI_STATE,
  useUiStateStore,
} from '@/data/hooks/stores/UiStateStore'
import {
  applyTabViewState,
  getTabViewState,
} from '@/data/tabState/tabViewState'
import { logStartup } from '@/debug'
import type { IdType } from '@/models/IdType'
import type { NetworkSummary } from '@/models/NetworkSummaryModel'
import type { Ui } from '@/models/UiModel'
import { Panel } from '@/models/UiModel/Panel'
import { PanelState } from '@/models/UiModel/PanelState'
import { isKeycloakEnabled } from '../keycloak'
import type { AppShellBootContext, WorkspaceDraft } from './appShellBootContext'

const PANEL_STATES = new Set<string>(Object.values(PanelState))

const isPanelState = (value: string): value is PanelState =>
  PANEL_STATES.has(value)

/**
 * Overlays this tab's remembered view state and then the URL's panel and
 * table-browser parameters on the persisted UI state, returning a fresh object.
 *
 * Panels and the active tab indices are per-tab view state, kept in this tab's
 * sessionStorage rather than in the shared `uiState` row, so opening a second
 * tab does not inherit the first tab's layout (see `tabViewState.ts`).
 * Precedence: URL search param > this tab's remembered state > default.
 *
 * Pure apart from the sessionStorage read, and exported so the shareable-URL
 * semantics can be tested directly. Never mutates `dbUiState` — the record from
 * IndexedDB is frozen.
 */
export const mergeUiStateWithSearchParams = (
  dbUiState: Ui | undefined,
  search: URLSearchParams,
): Ui => {
  const uiState = applyTabViewState(
    cloneDeep(dbUiState ?? { ...DEFAULT_UI_STATE }),
    getTabViewState(),
  )

  for (const panel of [Panel.LEFT, Panel.RIGHT, Panel.BOTTOM]) {
    // Validated, not cast: these come from ?left=/?right=/?bottom= and an
    // unrecognized value would otherwise be written straight into store state.
    const requested = search.get(panel)
    if (requested !== null && isPanelState(requested)) {
      uiState.panels[panel] = requested
    }
  }

  // Applied here only. It used to be set twice — once into uiState and again
  // through setActiveTableBrowserIndex during URL-state restore — which cost
  // two putUiStateToDb writes for one value.
  const activeTableBrowserTab = search.get('activeTableBrowserTab')
  if (activeTableBrowserTab !== null) {
    const index = Number(activeTableBrowserTab)
    if (!isNaN(index) && index >= 0) {
      uiState.tableUi.activeTabIndex = index
    }
  }

  return uiState
}

/** What to tell the user about networks that have no summary. */
const missingNetworksMessage = (
  missing: number,
  total: number,
  failure: string | undefined,
): string => {
  const what = `${missing} of the ${total} networks in this workspace could not be loaded from NDEx`
  if (failure !== undefined) {
    return `${what}: ${failure}. Reload the page to try again.`
  }
  const isSignedIn = useCredentialStore.getState().client.authenticated === true
  return !isSignedIn && isKeycloakEnabled()
    ? `${what}. If they are private, sign in to load them.`
    : `${what}. They may have been deleted, or you may not have access to them.`
}

/**
 * The summaries of the workspace's networks, with a message when some are
 * missing: the panel lists only networks that have one. NDEx leaves out of its
 * answer, without an error, each network the user cannot read.
 *
 * A failed request must not fail the phase. The boot would then publish an
 * empty workspace in place of the stored one, and save it.
 */
const loadSummaries = async (
  ctx: AppShellBootContext,
  networkIds: IdType[],
): Promise<Pick<WorkspaceDraft, 'summaries' | 'errors'>> => {
  let summaries: Record<IdType, NetworkSummary>
  let failure: string | undefined
  try {
    summaries = await ctx.loadNetworkSummaries(networkIds)
  } catch (cause) {
    logStartup.warn('[boot]: could not load the network summaries', cause)
    failure = cause instanceof Error ? cause.message : 'Unknown error'
    // One missing summary fails the whole call, so read the stored ones again
    const stored: (NetworkSummary | undefined)[] =
      await getNetworkSummariesFromDb(networkIds).catch(() => [])
    summaries = Object.fromEntries(
      stored
        .filter((summary): summary is NetworkSummary => summary !== undefined)
        .map((summary) => [summary.externalId, summary]),
    )
  }
  const missing = networkIds.filter((id) => summaries[id] === undefined).length
  return {
    summaries,
    errors:
      missing > 0
        ? [missingNetworksMessage(missing, networkIds.length, failure)]
        : [],
  }
}

/**
 * Reads the persisted workspace, its network summaries, and the UI state, then
 * applies any panel overrides from the URL.
 *
 * Cached summaries resolve straight from IndexedDB; the loader only waits on
 * the auth token if it actually has to fetch a missing one from NDEx, which is
 * why a returning user's workspace paints without waiting for the SSO check.
 */
export const loadWorkspaceState = async (
  ctx: AppShellBootContext,
): Promise<WorkspaceDraft> => {
  const { search } = ctx

  // These reads do not depend on each other, so they overlap rather than
  // adding round-trips to the boot path.
  // App data is hydrated here because `appData.get()` is synchronous: every
  // entry an app might ask for has to be in the store before the app API is
  // marked ready in publishWorkspace().
  // Saved filter configs are restored once the workspace is read, because
  // telling owned rows from orphans needs its network ids (#774). The FILTER
  // tab's filters belong to the workspace, not to a network, so all are kept.
  // The record of which one was last applied to each network is kept for the
  // networks still in the workspace.
  // Shared styles (#1060) are read here so every stored network's binding is
  // in memory before any network loads; hydrate() never rejects.
  const [
    workspace,
    dbUiState,
    ,
    filterConfigs,
    workspaceFilters,
    appliedWorkspaceFilters,
  ] = await Promise.all([
    getWorkspaceFromDb(),
    getUiStateFromDb(),
    useAppDataStore.getState().hydrate(),
    getAllFilterConfigsFromDb(),
    getAllWorkspaceFiltersFromDb(),
    getAllAppliedWorkspaceFiltersFromDb(),
    useSharedStyleStore.getState().hydrate(),
  ])
  useFilterStore.getState().hydrate(filterConfigs, workspace.networkIds)
  // Undefined when they could not be read: Save Workspace then tries again
  if (workspaceFilters !== undefined) {
    useFilterStore.getState().hydrateWorkspaceFilters(workspaceFilters)
  }
  useFilterStore
    .getState()
    .hydrateAppliedWorkspaceFilters(
      appliedWorkspaceFilters,
      workspace.networkIds,
    )
  const { summaries, errors } = await loadSummaries(ctx, workspace.networkIds)

  useUiStateStore
    .getState()
    .setUi(mergeUiStateWithSearchParams(dbUiState, search))

  return {
    workspace,
    // The steps after this one push to `networkIds` in place
    storedWorkspace: { ...workspace, networkIds: [...workspace.networkIds] },
    summaries,
    errors,
    deepLinkFailed: false,
  }
}
