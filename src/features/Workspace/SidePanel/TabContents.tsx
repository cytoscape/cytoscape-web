import { lazy, Suspense, useEffect } from 'react'

import { useAppResourceStore } from '../../../data/hooks/stores/AppResourceStore'
import { useAppStore } from '../../../data/hooks/stores/AppStore'
import { useExploreSettingsStore } from '../../../data/hooks/stores/ExploreSettingsStore'
import { useNetworkSummaryStore } from '../../../data/hooks/stores/NetworkSummaryStore'
import { useWorkspaceStore } from '../../../data/hooks/stores/WorkspaceStore'
import { CyApp } from '../../../models/AppModel'
import {
  BUILTIN_EXPLORE_RESOURCE_ID,
  BUILTIN_SUB_NETWORK_RESOURCE_ID,
  listRightPanelAppTabs,
} from '../../../models/UiModel/impl/panelTabs'
import { AppIdProvider } from '../.././../app-api/AppIdContext'
import { buildPerAppApis } from '../../../app-api/core/perAppApis'
import { PluginErrorBoundary } from '../../AppManager/PluginErrorBoundary'
import { isHCX } from '../../HierarchyViewer/utils/hierarchyUtil'
// Lazy, directly from MainPanel (not the barrel): the hierarchy viewer pulls
// d3-hierarchy/-selection/-zoom and react-query, which would otherwise ship
// with the eager workspace chunk.
const ViewerPanel = lazy(() =>
  import('@/features/HierarchyViewer/components/MainPanel').then((m) => ({
    default: m.MainPanel,
  })),
)
// Lazy for the same reason: Explore pulls the OpenUI runtime and the charts.
const ExplorePanel = lazy(() =>
  import('@/features/Explore/components/ExplorePanel').then((m) => ({
    default: m.ExplorePanel,
  })),
)
import { TabPanel } from './TabPanel'

// ── Panel entry ──────────────────────────────────────────────────

export interface PanelEntry {
  resourceId: string
  label: string
  component: React.ComponentType<any>
  appId?: string
  errorFallback?: unknown
}

/**
 * Build an ordered, visibility-filtered array of panel entries from the
 * 'right-panel' resources in AppResourceStore.
 *
 * Returns entries ready for rendering, with the built-in Sub Network Viewer
 * at the front while the current network is a hierarchy. Other networks have
 * nothing to show in it, so it is left out rather than taking the first slot
 * (#877).
 */
export function usePanelEntries(): PanelEntry[] {
  const apps: Record<string, CyApp> = useAppStore((state) => state.apps)
  const runtimeResources = useAppResourceStore((state) => state.resources)
  const currentNetworkId = useWorkspaceStore(
    (state) => state.workspace.currentNetworkId,
  )
  const isHierarchy = useNetworkSummaryStore((state) =>
    isHCX(state.summaries[currentNetworkId]),
  )
  const exploreEnabled = useExploreSettingsStore((state) => state.enabled)
  const hydrateExplore = useExploreSettingsStore((state) => state.hydrate)

  // The saved on/off choice is read once per page; the workspace calls this
  // hook at mount, so the tab is back after a reload.
  useEffect(() => {
    void hydrateExplore()
  }, [hydrateExplore])

  // Identity, visibility and order come from the model, which the App API's
  // `panel.open` shares — so the tab it selects is one this strip shows.
  const appPanels: PanelEntry[] = listRightPanelAppTabs(
    apps,
    runtimeResources,
    currentNetworkId,
  ).map(
    ({ resource, resourceId, appId }): PanelEntry => ({
      resourceId,
      label: resource.title ?? resource.id,
      component: resource.component as React.ComponentType<any>,
      appId,
      errorFallback: resource.errorFallback,
    }),
  )

  // Same rule as panelApi's listing: on, and a network to explore.
  const hasExplore = exploreEnabled && currentNetworkId !== ''

  // Built-ins first, in the order listRightPanelTabs uses.
  const builtIns: PanelEntry[] = []
  if (isHierarchy) {
    builtIns.push({
      resourceId: BUILTIN_SUB_NETWORK_RESOURCE_ID,
      label: 'Sub Network Viewer',
      component: ViewerPanel,
    })
  }
  if (hasExplore) {
    builtIns.push({
      resourceId: BUILTIN_EXPLORE_RESOURCE_ID,
      label: 'Explore',
      component: ExplorePanel,
    })
  }
  return builtIns.length === 0 ? appPanels : [...builtIns, ...appPanels]
}

/**
 * Render the panel entries as TabPanel elements.
 */
export function renderPanelContents(
  entries: PanelEntry[],
  selectedIndex: number,
): JSX.Element[] {
  return entries.map((entry, index) => {
    const PanelComponent = entry.component
    const content = entry.appId ? (
      <AppIdProvider
        value={{ appId: entry.appId, apis: buildPerAppApis(entry.appId) }}
      >
        <PluginErrorBoundary
          appId={entry.appId}
          slot="right-panel"
          customFallback={entry.errorFallback as any}
        >
          <Suspense>
            <PanelComponent />
          </Suspense>
        </PluginErrorBoundary>
      </AppIdProvider>
    ) : (
      // Built-in panel (no AppIdProvider needed)
      <Suspense>
        <PanelComponent />
      </Suspense>
    )

    return (
      <TabPanel
        label={entry.label}
        key={entry.resourceId}
        index={index}
        value={selectedIndex}
      >
        {content}
      </TabPanel>
    )
  })
}
