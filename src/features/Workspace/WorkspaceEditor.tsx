import ChevronRightIcon from '@mui/icons-material/ChevronRight'
import ExpandLessIcon from '@mui/icons-material/ExpandLess'
import { Box, Tooltip } from '@mui/material'
import { Allotment } from 'allotment'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Outlet, useParams } from 'react-router-dom'

import { useUiStateStore } from '../../data/hooks/stores/UiStateStore'
import { useWorkspaceStore } from '../../data/hooks/stores/WorkspaceStore'
import { useRemountKeyOnReveal } from '../../data/hooks/useRemountKeyOnReveal'
import { IdType } from '../../models/IdType'
import { Ui } from '../../models/UiModel'
import { Panel } from '../../models/UiModel/Panel'
import { PanelState } from '../../models/UiModel/PanelState'
import { useHierarchyViewerManager } from '../HierarchyViewer/store/useHierarchyViewerManager'
import { SnackbarMessageList } from '../Messages'
import { setTabNetworkId } from '@/data/tabState/tabNetwork'
import { activeViewAfterLoad } from './activeViewAfterLoad'
import { NetworkBrowserPanel } from './NetworkBrowserPanel/NetworkBrowserPanel'
import { OpenRightPanelButton } from './SidePanel/OpenRightPanelButton'
import { SidePanel } from './SidePanel/SidePanel'
import { usePanelEntries } from './SidePanel/TabContents'
import { toVerticalPaneSizes } from './splitPaneSizes'
import { useUrlFollowsNetworkLoadRequest } from './useUrlFollowsNetworkLoadRequest'
import { useUrlFollowsNetworkRemoval } from './useUrlFollowsNetworkRemoval'
import { useLoadNetworkIntoStores } from './useLoadNetworkIntoStores'
import { useUrlNetworkLoad } from './useUrlNetworkLoad'
// Lazy load heavy TableDataLoader forms
const CreateNetworkFromTableForm = lazy(() =>
  import(
    '../TableDataLoader/components/CreateNetworkFromTable/CreateNetworkFromTableForm'
  ).then((module) => ({ default: module.CreateNetworkFromTableForm })),
)
const JoinTableToNetworkForm = lazy(() =>
  import(
    '../TableDataLoader/components/JoinTableToNetwork/JoinTableToNetworkForm'
  ).then((module) => ({ default: module.JoinTableToNetworkForm })),
)
import { markBoot } from '../../boot/metrics/bootMarks'
import { publishBootReport } from '../../boot/metrics/bootReport'
import { logUi } from '../../debug'
import { useCreateNetworkFromTableStore } from '../TableDataLoader/store/createNetworkFromTableStore'
import { useJoinTableToNetworkStore } from '../TableDataLoader/store/joinTableToNetworkStore'

const NetworkPanel = lazy(() => import('../NetworkPanel/NetworkPanel'))
const TableBrowser = lazy(() => import('../TableBrowser/TableBrowser'))

/**
 * Main workspace editor component that provides the layout and network management interface
 *
 * Responsibilities:
 * - Manages workspace layout with resizable panels (left, right, bottom)
 * - Loads and displays networks from the workspace
 * - Handles network switching and loading
 * - Monitors network modifications (view model and visual style changes)
 * - Applies default layouts to networks without layouts
 * - Validates HCX networks
 * - Coordinates with multiple managers and stores
 *
 * Layout Structure:
 * - Left Panel: Network browser and layout tools (collapsible)
 * - Center: Network renderer (via Outlet and NetworkPanel)
 * - Bottom Panel: Table browser (resizable)
 * - Right Panel: Side panel with additional tools (collapsible)
 */
const WorkSpaceEditor = (): JSX.Element => {
  // Subscribers for optional features
  useHierarchyViewerManager()

  // Last boot milestone: the editor is on screen, so no part of the boot shell
  // remains. The canvas may still be drawing network data beyond this point.
  useEffect(() => {
    markBoot('workspace-editor-mounted')
    publishBootReport()
  }, [])

  // The network that failed to load, and why
  const [loadFailure, setLoadFailure] = useState<
    { networkId: IdType; message: string } | undefined
  >(undefined)
  const showTableJoinForm = useJoinTableToNetworkStore((state) => state.setShow)
  const showCreateNetworkFromTableForm = useCreateNetworkFromTableStore(
    (state) => state.setShow,
  )

  // The two table-loader forms are lazy, but mounting them unconditionally
  // made React.lazy fetch their chunks (the whole table-import wizard) on
  // every cold load. Mount only after the first open — latched via refs so
  // the dialog close animation still plays and reopening is instant. Ref
  // writes during render are safe here: the store flag flipping is itself
  // what triggers the re-render that reads them.
  const isJoinFormOpen = useJoinTableToNetworkStore((state) => state.show)
  const isCreateFormOpen = useCreateNetworkFromTableStore((state) => state.show)
  const hasOpenedJoinFormRef = useRef<boolean>(false)
  if (isJoinFormOpen) hasOpenedJoinFormRef.current = true
  const hasOpenedCreateFormRef = useRef<boolean>(false)
  if (isCreateFormOpen) hasOpenedCreateFormRef.current = true

  const currentNetworkId: IdType = useWorkspaceStore(
    (state) => state.workspace.currentNetworkId,
  )

  const ui: Ui = useUiStateStore((state) => state.ui)

  const setPanelState: (panel: Panel, panelState: PanelState) => void =
    useUiStateStore((state) => state.setPanelState)

  const setActiveNetworkView = useUiStateStore(
    (state) => state.setActiveNetworkView,
  )

  const { panels, activeNetworkView } = ui

  // The right pane is shown only while it has a tab: a non-hierarchy network
  // has no Sub Network Viewer, and with no app panels an open pane would be
  // empty (#877). The stored panel state is left alone, so the pane comes
  // back as it was once a tab does.
  const hasRightPanelTabs = usePanelEntries().length > 0

  const setCurrentNetworkId: (id: IdType) => void = useWorkspaceStore(
    (state) => state.setCurrentNetworkId,
  )

  // The networkModified flag is NOT watched for here.
  //
  // This component used to carry two store subscriptions that diffed the view
  // model and the visual style of `currentNetworkId` and flipped the flag.
  // They were registered in the component body rather than in an effect, so
  // every render added a listener and discarded its unsubscribe, and each
  // listener closed over a render-time `workspace`. They also selected on
  // `currentNetworkId` while every app API write names its own networkId, so
  // a write to a resident but off-screen network was never marked (#680).
  //
  // Both are replaced by `markNetworkModified` (`src/app-api/core/undo.ts`),
  // called from `useUndoStack.postEdit` and from `corePostEdit` in the app
  // API — one choke point, keyed on the network the edit actually mutated.

  // allotment's split-view bookkeeping does not survive a Suspense
  // hide/reveal of this subtree (an ancestor boundary re-suspending, e.g. on
  // a lazy app component): the reveal re-runs its layout effects, which
  // recreate the split view empty while its previous-children refs survive,
  // and the next conditional pane unmount then throws "Index out of bounds"
  // in removeView. Remount the whole pane layout on reveal instead — see
  // useRemountKeyOnReveal and its regression test.
  const allotmentRemountKey = useRemountKeyOnReveal()

  const [tableBrowserHeight, setTableBrowserHeight] = useState(100)
  const [allotmentDimensions, setAllotmentDimensions] = useState<
    [number, number]
  >([0, 0])

  const loadNetworkIntoStores = useLoadNetworkIntoStores()

  /**
   * Loads a network by ID and populates all related stores
   * Handles network data, visual styles, tables, views, validation, and layout
   * @param networkId - The ID of the network to load
   * @param isRemoved - True once the network has left the workspace during
   *   the load; its data is then discarded rather than put back in the stores
   * @returns true when the network loaded; false when it failed or was
   *   discarded. Failures are reported through `setLoadFailure` rather than
   *   thrown, so the caller has no other way to tell them apart.
   */
  const loadCurrentNetworkById = async (
    networkId: IdType,
    isRemoved: () => boolean,
  ): Promise<boolean> => {
    try {
      return await loadNetworkIntoStores(networkId, isRemoved)
    } catch (error) {
      logUi.error(
        `[${WorkSpaceEditor.name}]:[${loadCurrentNetworkById.name}]: Failed to load network: ${error}`,
      )
      if (isRemoved()) {
        return false
      }
      // Show the message but not raw internals: `String(error)` can surface
      // stack-ish text, internal URLs, or response bodies. The detail is logged
      // just above for anyone debugging.
      setLoadFailure({
        networkId,
        message:
          error instanceof Error && error.message !== ''
            ? error.message
            : 'Unknown error',
      })
      return false
    }
  }

  const params = useParams()

  // The swap effect below is the only thing that loads a network, and it
  // follows the URL. Removals that do not navigate (the App API's deletes)
  // must still move the URL off the removed network, and a network the App
  // API switched to before it loaded must still get the URL, to load.
  useUrlFollowsNetworkRemoval(params.networkId)
  const isSwitchedAway = useUrlFollowsNetworkLoadRequest(params.networkId)

  // Loads the network the URL names: an expensive operation that fills the
  // network data, styles, tables and views. The hook runs one load at a time
  // and discards a load that went stale while it ran.
  useUrlNetworkLoad(params.networkId, {
    load: (networkId, isRemoved) => {
      setLoadFailure(undefined)
      logUi.info(`[${WorkSpaceEditor.name}]: Loading network: ${networkId}`)
      return loadCurrentNetworkById(networkId, isRemoved)
    },
    onLoaded: (networkId, loaded) => {
      // An app switched to a loaded network while this one loaded. That
      // leaves the URL here, but the later switch wins.
      if (isSwitchedAway(networkId)) {
        return
      }
      // Handle the case where the back/forward button is pressed
      setCurrentNetworkId(networkId)
      if (!loaded) {
        // Only on success. This is the network a cross-tab reload restores,
        // and recording one that just failed to load makes the failure
        // survive the reload (CW-722).
        return
      }
      // Remember this tab's active network so a cross-tab reload restores it
      // even if the URL loses its network segment (CW-722).
      setTabNetworkId(networkId)
      // Synchronize activeNetworkView with currentNetworkId, but keep a
      // subnetwork view of this network that a shared link already restored
      // (#965). Read the store directly: the render-time value can be stale.
      setActiveNetworkView(
        activeViewAfterLoad(
          useUiStateStore.getState().ui.activeNetworkView,
          networkId,
        ),
      )
    },
  })

  // Return the main component including the network panel, network view, and the table browser
  return (
    <Box
      data-testid="workspace-editor"
      sx={{
        height: '100%',
        width: '100%',
        overflow: 'hidden',
      }}
    >
      {/* Allotment / Allotment.Pane only forward their declared props, so a
          data-testid put on them never reaches the DOM. Test ids live on the
          wrapper Boxes inside each pane instead. */}
      <Allotment key={allotmentRemountKey}>
        <Allotment
          vertical
          onChange={(sizes: number[]) => {
            // sizes[0] = height of top pane (network list, network renderer, vizmapper)
            // sizes[1] = height of bottom pane (table browser)
            const paneSizes = toVerticalPaneSizes(sizes)
            if (paneSizes === undefined) return
            const [topPaneHeight, bottomPaneHeight] = paneSizes
            setAllotmentDimensions([topPaneHeight, bottomPaneHeight])
            setTableBrowserHeight(bottomPaneHeight)
          }}
        >
          <Allotment>
            <Allotment.Pane
              maxSize={panels.left === PanelState.OPEN ? 450 : 30}
            >
              {panels.left === PanelState.CLOSED ? (
                <Tooltip title="Open network panel" arrow placement="right">
                  <Box
                    data-testid="workspace-editor-left-panel-closed"
                    onClick={() => setPanelState(Panel.LEFT, PanelState.OPEN)}
                    sx={{
                      height: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: (theme) =>
                        theme.palette.background.paper,
                      color: (theme) => theme.palette.text.secondary,
                      borderRight: (theme) =>
                        `2px solid ${theme.palette.divider}`,
                      cursor: 'pointer',
                      '&:hover': {
                        color: (theme) => theme.palette.text.primary,
                      },
                    }}
                  >
                    <ChevronRightIcon />
                  </Box>
                </Tooltip>
              ) : (
                <Box
                  data-testid="workspace-editor-left-panel-open"
                  sx={{
                    width: '100%',
                    height: '100%',
                    display: 'flex',
                    flexDirection: 'column',
                    overflow: 'hidden',
                    borderRight: (theme) =>
                      `4px solid ${theme.palette.divider}`,
                  }}
                >
                  <Box
                    sx={{
                      minHeight: '3em',
                      flexGrow: 1,
                      overflow: 'hidden',
                    }}
                  >
                    <NetworkBrowserPanel
                      allotmentDimensions={allotmentDimensions}
                    />
                  </Box>
                </Box>
              )}
            </Allotment.Pane>
            <Allotment.Pane>
              {/* Always mounted whether or not a network is loaded — the
                  onboarding tour anchors its canvas step here (see
                  tours/visibleSteps.ts). */}
              <Box
                data-testid="workspace-editor-center-pane"
                sx={{ height: '100%', width: '100%' }}
              >
                <Outlet />
                <NetworkPanel
                  networkId={currentNetworkId}
                  // An app can switch to a loaded network after a failed
                  // load without moving the URL: the message is not its own
                  failedToLoad={
                    loadFailure?.networkId === currentNetworkId
                      ? loadFailure.message
                      : ''
                  }
                />
              </Box>
            </Allotment.Pane>
          </Allotment>
          <Allotment.Pane
            minSize={28}
            preferredSize={'25%'} // percentage of the total height of the workspace
            maxSize={
              // Max size is determined by the window height
              panels.bottom === PanelState.OPEN ? window.innerHeight * 0.9 : 28
            }
          >
            <Box
              data-testid="workspace-editor-bottom-pane"
              sx={{ height: '100%', width: '100%' }}
            >
              {panels.bottom === PanelState.CLOSED ? (
                <Tooltip title="Open table panel" arrow placement="top">
                  <Box
                    data-testid="workspace-editor-bottom-panel-closed"
                    onClick={() => setPanelState(Panel.BOTTOM, PanelState.OPEN)}
                    sx={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: (theme) =>
                        theme.palette.background.paper,
                      color: (theme) => theme.palette.text.secondary,
                      borderTop: (theme) =>
                        `2px solid ${theme.palette.divider}`,
                      cursor: 'pointer',
                      '&:hover': {
                        color: (theme) => theme.palette.text.primary,
                      },
                    }}
                  >
                    <ExpandLessIcon />
                  </Box>
                </Tooltip>
              ) : (
                <Box
                  data-testid="workspace-editor-bottom-panel-open"
                  sx={{
                    height: '100%',
                    display: 'flex',
                    borderTop: (theme) => `4px solid ${theme.palette.divider}`,
                  }}
                >
                  <Suspense
                    fallback={
                      <div data-testid="workspace-editor-table-browser-loading">
                        {`Loading from NDEx`}
                      </div>
                    }
                    key={currentNetworkId}
                  >
                    <TableBrowser
                      setHeight={setTableBrowserHeight}
                      height={tableBrowserHeight}
                      currentNetworkId={
                        activeNetworkView === undefined ||
                        activeNetworkView === ''
                          ? currentNetworkId
                          : activeNetworkView
                      }
                    />
                  </Suspense>
                </Box>
              )}
            </Box>
          </Allotment.Pane>
        </Allotment>

        {hasRightPanelTabs && panels.right === PanelState.OPEN && (
          <Allotment.Pane>
            <Box
              data-testid="workspace-editor-right-pane"
              sx={{
                width: '100%',
                height: '100%',
                display: 'flex',
                flexDirection: 'column',
                minWidth: 0, // For shrink to hide
                borderLeft: (theme) => `4px solid ${theme.palette.divider}`,
              }}
            >
              <OpenRightPanelButton
                toOpen={false}
                title="Close panel"
                show={panels.right === PanelState.OPEN}
              />
              <Box
                sx={{
                  flexGrow: 1,
                  width: '100%',
                  minHeight: 0,
                  overflow: 'hidden',
                  backgroundColor: (theme) => theme.palette.background.paper,
                }}
              >
                <SidePanel />
              </Box>
            </Box>
          </Allotment.Pane>
        )}
      </Allotment>
      <SnackbarMessageList />
      <OpenRightPanelButton
        toOpen={true}
        title="Open panel"
        show={hasRightPanelTabs && panels.right === PanelState.CLOSED}
      />
      {/* Local Suspense on purpose: without it the first open would suspend
          up to the App-level boundary and flash the boot shell over the
          whole editor. */}
      {hasOpenedJoinFormRef.current && (
        <Suspense fallback={null}>
          <JoinTableToNetworkForm onClick={() => showTableJoinForm(false)} />
        </Suspense>
      )}
      {hasOpenedCreateFormRef.current && (
        <Suspense fallback={null}>
          <CreateNetworkFromTableForm
            onClick={() => showCreateNetworkFromTableForm(false)}
          />
        </Suspense>
      )}
    </Box>
  )
}

export default WorkSpaceEditor
